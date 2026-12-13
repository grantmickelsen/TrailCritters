import csv
import io
from datetime import datetime, timezone
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
import zipfile
import duckdb
import requests

from pipeline.evidence import admit, INAT
from pipeline.identity import convert, FIELDS
from pipeline.normalize import normalize
from pipeline.publisher import companion, DownloadPacing, GIB, MAX_RATE, MIN_RATE, retry_after
from pipeline.publisher_prefix import recover
from pipeline.review import candidates
from pipeline.sources import observations


class Ingestion(unittest.TestCase):
    def test_recover_complete_publisher_observations_before_partial_media(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            original = root / "source.zip"
            records = b"id,occurrenceID,informationWithheld\n1,https://example.org/1,\n"
            with zipfile.ZipFile(original, "w", zipfile.ZIP_DEFLATED) as archive:
                archive.writestr("eml.xml", "<eml/>")
                archive.writestr("meta.xml", "<archive/>")
                archive.writestr("observations.csv", records)
                archive.writestr("media.csv", b"x" * 1000)
                media_offset = archive.getinfo("media.csv").header_offset
            partial = root / "inat-cafe-1.part"
            partial.write_bytes(original.read_bytes()[:media_offset + 5])
            output = recover(partial, datetime(2026, 12, 5, tzinfo=timezone.utc))
            with zipfile.ZipFile(output) as archive:
                self.assertEqual(archive.read("observations.csv"), records)
                self.assertIsNone(archive.testzip())

    def test_publisher_cooldown_survives_restart(self):
        with tempfile.TemporaryDirectory() as directory:
            state = Path(directory) / "retry.json"
            response = requests.Response()
            response.status_code = 403
            response.headers["Retry-After"] = "3600"
            with patch("pipeline.publisher.time.time", return_value=100), \
                 patch("pipeline.publisher.uniform", return_value=0):
                DownloadPacing(state).failure(requests.HTTPError(response=response))
            recovered = DownloadPacing(state)
            self.assertEqual(recovered.state["retryAt"], 3700)
            self.assertEqual(recovered.state["bytesPerSecond"], MIN_RATE)
            with patch("pipeline.publisher.time.time", side_effect=[3690, 3701]), \
                 patch("pipeline.publisher.time.sleep") as sleep:
                recovered.wait()
            sleep.assert_called_once_with(10)
            recovered.received(GIB)
            self.assertEqual(recovered.state["retryAt"], 0)
            self.assertGreater(recovered.state["bytesPerSecond"], MIN_RATE)
            self.assertLess(recovered.state["bytesPerSecond"], MAX_RATE)
        self.assertEqual(retry_after({"Retry-After": "Thu, 01 Jan 1970 00:03:20 GMT"}, 100), 100)

    def test_publisher_archive_filters_withheld_and_captive_records(self):
        with tempfile.TemporaryDirectory() as directory, duckdb.connect() as db:
            root = Path(directory)
            archive = root/"publisher.zip"
            fields = ("occurrenceID inaturalistLogin rightsHolder eventDate informationWithheld captive "
                      "license decimalLatitude decimalLongitude coordinateUncertaintyInMeters taxonID").split()
            records = io.StringIO()
            writer = csv.writer(records)
            writer.writerow(fields)
            for oid, withheld, captive in [(1, "", "wild"), (2, "Coordinates hidden", "wild"),
                                          (3, "", "cultivated"), (4, "", "wild"), (5, "", "wild")]:
                writer.writerow([f"https://www.inaturalist.org/observations/{oid}", "Example", "Example, Inc.",
                                 "2025-06-01T12:00:00-07:00", withheld, captive,
                                 "https://creativecommons.org/licenses/by/4.0/", 37, -120, 25, 15])
            with zipfile.ZipFile(archive, "w") as zipped:
                zipped.writestr("observations.csv", records.getvalue())
            gbif = root/"gbif.parquet"
            db.sql("""SELECT 'https://www.inaturalist.org/observations/' || n AS occurrence,
                             NULL::VARCHAR AS withheld, NULL::VARCHAR AS generalized,
                             TRUE AS present, 25 AS accuracy, 'CC BY' AS license, 'SPECIES' AS rank,
                             '1' AS species, 37.0 AS lat, -120.0 AS lng
                      FROM range(1,4) AS r(n)
                      UNION ALL SELECT 'https://www.inaturalist.org/observations/4',
                             'Coordinate uncertainty increased', NULL, TRUE, 25, 'CC BY', 'SPECIES', '1', 37.0, -120.0
                   """).write_parquet(str(gbif))
            out = root/"identity.parquet"
            self.assertEqual(companion(archive, gbif, out), 1)
            result = db.read_parquet(str(out)).fetchone()
            self.assertTrue(result[0].endswith("/1"))
            self.assertEqual(result[1:4], ("example", "Example, Inc.", "2025-06-01T12:00:00-07:00"))

    def test_shared_route_geometry_keeps_one_guide_assignment(self):
        segment = [[-120.0, 37.0], [-120.0, 37.01]]
        trails = [
            dict(id="a-long-route", region="1", lines=[list(reversed(segment))]),
            dict(id="b-focal", region="1", lines=[segment, list(reversed(segment))]),
            dict(id="c-nearby", region="1", lines=[[[-119.9995, 37.0], [-119.9995, 37.01]]]),
        ]
        with patch("pipeline.review.trail_rows", return_value=trails), \
             patch("pipeline.review.TRAILS", {"b-focal", "c-nearby"}), duckdb.connect() as db:
            db.sql("""CREATE TABLE eligible AS SELECT
                'https://www.inaturalist.org/observations/1' AS occurrence,
                '5' AS species, 'Example bird' AS scientific, 'Birds' AS bio_group,
                '3' AS inat_taxon, 'CC0' AS license, -120.0::DOUBLE AS lng, 37.005::DOUBLE AS lat""")
            rows, _ = candidates(db, Path("."))
        self.assertEqual(rows[1]["trail"], "a-long-route")
        self.assertEqual(rows[1]["sites"], ["b-focal"])

    def test_public_csv_and_gbif_enum_licenses(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            base = dict(id="1", user_id="7", user_login="test", user_name="", observed_on="2025-06-01",
                        time_observed_at="", geoprivacy="", taxon_geoprivacy="open",
                        coordinates_obscured="false", captive_cultivated="false", license="cc-by",
                        latitude="37", longitude="-120", positional_accuracy="20", taxon_id="3")
            with (root/"export.csv").open("w", newline="") as f:
                writer = csv.DictWriter(f, fieldnames=sorted(FIELDS))
                writer.writeheader()
                for i, change in enumerate([{}, {"coordinates_obscured":"true"},
                    {"taxon_geoprivacy":"obscured"}, {"coordinates_obscured":""}, {"longitude":"-121"},
                    {"captive_cultivated":"true"}, {"license":"cc0"}], 1):
                    writer.writerow(dict(base, **(change | {"id":str(i)})))
            convert(root, root/"identity.parquet")
            raw = dict(datasetKey=INAT, occurrenceID="", speciesKey="5", species="Test species",
                       taxonID="3", taxonRank="SPECIES", kingdom="Animalia", rightsHolder="Tester",
                       decimalLongitude="-120", decimalLatitude="37", coordinateUncertaintyInMeters="20",
                       informationWithheld="", dataGeneralizations="", occurrenceStatus="DETECTED",
                       license="CC_BY_4_0", **{"class":"Aves","order":"Example"})
            body = io.StringIO()
            writer = csv.DictWriter(body, fieldnames=raw, delimiter="\t", lineterminator="\n")
            writer.writeheader()
            for i in range(1,9):
                writer.writerow(dict(raw, occurrenceID="https://www.inaturalist.org/observations/"+str(i)))
            with zipfile.ZipFile(root/"gbif.zip", "w") as z:
                z.writestr("occurrence.txt", body.getvalue())
            normalize(root/"gbif.zip",root)
            cutoff = datetime(2026,12,1,tzinfo=timezone.utc)
            accepted = [row for row in observations(root) if not admit(row,cutoff,{"5":{"group":"Birds"}})]
            self.assertEqual(len(accepted),1)
            self.assertTrue(accepted[0]["occurrence"].endswith("/1"))
            self.assertEqual(accepted[0]["license"],"CC BY")

    def test_missing_privacy_column(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            (root/"export.csv").write_text(",".join(sorted(FIELDS - {"taxon_geoprivacy"})))
            with self.assertRaisesRegex(ValueError,"columns"):
                convert(root,root/"identity.parquet")
