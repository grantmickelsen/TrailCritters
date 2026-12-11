"""Convert the GBIF DWCA occurrence table using the audited iNaturalist companion snapshot."""
import argparse
from pathlib import Path
import shutil
import tempfile
import zipfile

import duckdb
from .evidence import INAT


def normalize(archive, root):
    # The companion retains raw local timestamps and explicit wild and privacy evidence.
    # File names are fixed. Never extract arbitrary archive member paths.
    with tempfile.TemporaryDirectory(dir=root) as folder:
        work=Path(folder)
        with zipfile.ZipFile(archive) as z, z.open("occurrence.txt") as src, (work/"rows.tsv").open("wb") as out:
            shutil.copyfileobj(src,out)
        db=duckdb.connect()
        db.execute("SET threads=2")
        db.execute("SET preserve_insertion_order=false")
        db.read_csv(str(work/"rows.tsv"),delimiter="\t",header=True,quotechar="",all_varchar=True).create_view("gbif")
        db.read_parquet(str(root/"identity.parquet")).create_view("identity")
        if db.execute("select count(*)-count(distinct occurrence) from identity").fetchone()[0]:
            raise ValueError("Companion occurrence IDs must be unique")
        db.execute("""
            CREATE VIEW accepted AS
            SELECT o.datasetKey as dataset, o.occurrenceID as occurrence,
                   o.speciesKey as species, i.local_event as date,
                   try_cast(o.decimalLongitude AS DOUBLE) AS lng,
                   try_cast(o.decimalLatitude AS DOUBLE) AS lat,
                   try_cast(o.coordinateUncertaintyInMeters AS DOUBLE) AS accuracy,
                   o.informationWithheld as withheld,o.dataGeneralizations as generalized,
                   o.occurrenceStatus IN ('PRESENT','DETECTED') AS present,
                   i.wild, i.creator, o.occurrenceID AS url,
                   CASE WHEN regexp_matches(o.license,'^https?://creativecommons.org/publicdomain/zero/1.0/?$') THEN 'CC0'
                        WHEN regexp_matches(o.license,'^https?://creativecommons.org/licenses/by/4.0/?$') THEN 'CC BY'
                        WHEN regexp_matches(o.license,'^https?://creativecommons.org/licenses/by-nc/4.0/?$') THEN 'CC BY-NC'
                   END AS license
            FROM gbif o LEFT JOIN identity i ON o.occurrenceID=i.occurrence
            WHERE o.taxonRank IN ('SPECIES','SUBSPECIES')
        """)
        if not db.execute("SELECT count(*) FROM accepted WHERE dataset=? AND date IS NOT NULL",[INAT]).fetchone()[0]:
            raise ValueError("No matching iNaturalist identity rows")
        db.table("accepted").write_parquet(str(work/"occurrences.parquet"))
        db.close()
        (work/"occurrences.parquet").replace(root/"occurrences.parquet")


if __name__=="__main__":
    parser=argparse.ArgumentParser()
    parser.add_argument("archive",type=Path)
    parser.add_argument("--root",type=Path,default=Path(".inputs"))
    args=parser.parse_args()
    normalize(args.archive,args.root)
