"""Convert the GBIF DWCA occurrence table using the audited iNaturalist companion snapshot."""
import argparse
import json
from pathlib import Path
import tempfile

import duckdb
from .dwca import extract, GROUP
from .evidence import INAT


def normalize(archive, root, publisher=None):
    # The companion retains raw local timestamps and explicit wild and privacy evidence.
    # File names are fixed. Never extract arbitrary archive member paths.
    with tempfile.TemporaryDirectory(dir=root) as folder:
        work=Path(folder)
        narrow = work / "gbif.parquet"
        extract(archive, narrow)
        if publisher is not None:
            from .publisher import companion
            total = companion(publisher, narrow, root/"identity.parquet")
            print("Matched", total, "public wild iNaturalist observations to GBIF", flush=True)
        db = duckdb.connect()
        db.read_parquet(str(narrow)).create_view("gbif")
        db.read_parquet(str(root/"identity.parquet")).create_view("identity")
        if db.execute("select count(*)-count(distinct occurrence) from identity").fetchone()[0]:
            raise ValueError("Companion occurrence IDs must be unique")
        # Bulk CSV exports also carry current license, coordinates and taxon.
        # A changed identification or moved observation needs a new GBIF snapshot.
        checks = "true"
        extra = {"source_taxon","source_lat","source_lng","source_accuracy","source_license"}
        columns = set(db.table("identity").columns)
        if columns & extra:
            if not extra <= columns:
                raise ValueError("Incomplete companion source checks")
            checks = """i.source_taxon=o.inat_taxon AND i.source_accuracy > 0
                        AND i.source_accuracy <= 100 AND abs(i.source_lat-o.lat) <= 0.00001
                        AND abs(i.source_lng-o.lng) <= 0.00001
                        AND i.source_license=CASE o.license WHEN 'CC0' THEN 'cc0'
                            WHEN 'CC BY' THEN 'cc-by' WHEN 'CC BY-NC' THEN 'cc-by-nc' END"""
        db.execute(f"""
            CREATE VIEW accepted AS WITH paired AS (
                SELECT o.*, i.local_event, i.wild, i.creator AS identity_creator, ({checks}) AS verified
                FROM gbif o LEFT JOIN identity i ON o.occurrence=i.occurrence
                WHERE o.rank IN ('SPECIES','SUBSPECIES')
            )
            SELECT dataset, occurrence, species, CASE WHEN verified THEN local_event END AS date,
                   lng, lat, accuracy, withheld, generalized, present,
                   CASE WHEN verified THEN wild END AS wild,
                   coalesce(creator, CASE WHEN verified THEN identity_creator END) AS creator,
                   occurrence AS url, license
            FROM paired
        """)
        if not db.execute("SELECT count(*) FROM accepted WHERE dataset=? AND date IS NOT NULL",[INAT]).fetchone()[0]:
            raise ValueError("No matching iNaturalist identity rows")
        db.table("accepted").write_parquet(str(work/"occurrences.parquet"))
        if not (root/"taxa.json").exists():
            # Use accepted GBIF species names when no curated names have been supplied.
            # Subspecies records inherit the species key and never define its taxon link.
            matched = db.sql(f"""
                SELECT DISTINCT g.species, g.scientific, {GROUP} AS bio_group, g."order"
                FROM gbif g JOIN accepted a ON g.occurrence=a.occurrence
                JOIN identity i ON i.occurrence=g.occurrence
                WHERE a.date IS NOT NULL AND i.obscured IS FALSE
                  AND coalesce(i.geoprivacy,'open')='open' AND coalesce(i.taxon_geoprivacy,'open')='open'
                  AND g.withheld IS NULL AND g.generalized IS NULL AND g.present AND a.wild
                  AND g.accuracy > 0 AND g.accuracy <= 100 AND g.license IS NOT NULL
                  AND g.species IS NOT NULL AND g.scientific IS NOT NULL AND ({GROUP}) IS NOT NULL
                ORDER BY g.species, g.scientific, bio_group, g."order"
            """).fetchall()
            taxa = {}
            for sid, name, group, order in matched:
                entry = dict(id=sid, name=name, scientific=name, group=group, order=order,
                             description="", aliases=[], media=None, taxon=None)
                if taxa.setdefault(sid,entry) != entry:
                    raise ValueError("Conflicting GBIF species classifications for " + sid)
            (work/"taxa.json").write_text(json.dumps(taxa,sort_keys=True,ensure_ascii=False),encoding="utf8")
        db.close()
        if (work/"taxa.json").exists():
            (work/"taxa.json").replace(root/"taxa.json")
        (work/"occurrences.parquet").replace(root/"occurrences.parquet")


if __name__=="__main__":
    parser=argparse.ArgumentParser()
    parser.add_argument("archive",type=Path)
    parser.add_argument("--root",type=Path,default=Path(".inputs"))
    args=parser.parse_args()
    normalize(args.archive,args.root)
