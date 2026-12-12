"""Read GBIF's interpreted occurrence table and retain a narrow private snapshot."""
from pathlib import Path
import csv
import tempfile
import zipfile

import duckdb
import pandas as pd

from .evidence import INAT

GROUP = """CASE WHEN class='Mammalia' THEN 'Mammals' WHEN class='Aves' THEN 'Birds'
    WHEN class IN ('Reptilia','Squamata','Testudines','Crocodylia','Crocodilia','Rhynchocephalia')
      THEN 'Reptiles' WHEN class='Amphibia' THEN 'Amphibians'
    WHEN class='Insecta' THEN 'Insects' WHEN kingdom='Plantae' THEN 'Plants'
    WHEN kingdom='Fungi' THEN 'Fungi' END"""


def extract(archive, dest):
    with tempfile.TemporaryDirectory(dir=dest.parent) as folder:
        work = Path(folder)
        columns = ("datasetKey occurrenceID speciesKey species taxonID taxonRank kingdom class order "
                   "rightsHolder decimalLongitude decimalLatitude coordinateUncertaintyInMeters "
                   "informationWithheld dataGeneralizations occurrenceStatus license").split()
        # Stream the 11+ GB table from the ZIP. Only compact typed batches touch disk.
        with zipfile.ZipFile(archive) as z, z.open("occurrence.txt") as src, duckdb.connect() as db:
            db.execute("SET threads=1")
            batches = pd.read_csv(src, sep="\t", quoting=csv.QUOTE_NONE, chunksize=65536,
                                  usecols=columns, dtype="string", keep_default_na=False, na_values=[""])
            for i, frame in enumerate(batches):
                db.register("gbif", frame)
                db.sql("""
                SELECT datasetKey AS dataset, occurrenceID AS occurrence, speciesKey AS species,
                       species AS scientific, taxonID AS inat_taxon, taxonRank AS rank,
                       kingdom, "class", "order", rightsHolder AS creator,
                       try_cast(decimalLongitude AS DOUBLE) AS lng,
                       try_cast(decimalLatitude AS DOUBLE) AS lat,
                       try_cast(coordinateUncertaintyInMeters AS DOUBLE) AS accuracy,
                       informationWithheld AS withheld, dataGeneralizations AS generalized,
                       occurrenceStatus IN ('PRESENT','DETECTED') AS present,
                       CASE
                         WHEN license IN ('CC0_1_0','CC0_1.0') OR
                           regexp_full_match(license,'https?://creativecommons.org/publicdomain/zero/1[.]0/?') THEN 'CC0'
                         WHEN license='CC_BY_4_0' OR
                           regexp_full_match(license,'https?://creativecommons.org/licenses/by/4[.]0/?') THEN 'CC BY'
                         WHEN license='CC_BY_NC_4_0' OR
                           regexp_full_match(license,'https?://creativecommons.org/licenses/by-nc/4[.]0/?') THEN 'CC BY-NC'
                       END AS license
                FROM gbif WHERE datasetKey=$dataset
                """, params={"dataset": INAT}).write_parquet(str(work / f"batch-{i:06}.parquet"))
            db.read_parquet(str(work / "batch-*.parquet")).write_parquet(str(work / "narrow.parquet"))
        (work / "narrow.parquet").replace(dest)
