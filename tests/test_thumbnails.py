from hashlib import sha256
from io import BytesIO
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from zipfile import ZipFile

from PIL import Image

from pipeline.build import encode
from pipeline.thumbnails import attach, local_photo
from tools.wildlife_media import candidates


class ThumbnailTests(unittest.TestCase):
    def test_candidates_keep_exact_species_and_reusable_photo_licenses(self):
        with TemporaryDirectory() as temp:
            archive = Path(temp) / "gbif.zip"
            with ZipFile(archive, "w") as z:
                z.writestr("occurrence.txt", "gbifID\toccurrenceID\tspeciesKey\n1\tfirst\t100\n2\tsecond\t200\n3\tchanged\t999\n")
                rows = [
                    (1, 10, "licenses/by/4.0/"),
                    (1, 11, "licenses/by-nc/4.0/"),
                    (1, 12, "licenses/by/4.0/"),
                    (2, 12, "licenses/by/4.0/"),
                    (3, 13, "licenses/by/4.0/"),
                ]
                source = "https://inaturalist-open-data.s3.amazonaws.com/photos"
                z.writestr("multimedia.txt", "gbifID\ttype\tidentifier\tcreator\trightsHolder\tlicense\n" + "".join(
                    f"{record}\tStillImage\t{source}/{photo}/original.jpg\tPhotographer\t\thttp://creativecommons.org/{license}\n"
                    for record, photo, license in rows))
            matches = candidates(archive, {b"first": ("100", 1), b"second": ("200", 1), b"changed": ("300", 1)})
            self.assertEqual([photo["source"] for photo in matches["100"]], [f"{source}/10/medium.jpg"])
            self.assertEqual(matches["200"], [])
            self.assertNotIn("300", matches)

    def test_attach_requires_matching_taxon_and_content_hash(self):
        with TemporaryDirectory() as temp:
            parent = Path(temp)
            archive = parent / "wildlife-media.zip"
            picture = BytesIO()
            Image.new("RGB", (192, 192), "green").save(picture, "WEBP")
            data = picture.getvalue()
            photo = dict(scientific="Lynx rufus", hash=sha256(data).hexdigest(), creator="Photographer",
                         source="https://inaturalist-open-data.s3.amazonaws.com/photos/123/medium.jpg",
                         license="CC BY 4.0", licenseUrl="https://creativecommons.org/licenses/by/4.0/",
                         modification="Cropped and resized")
            with ZipFile(archive, "w") as z:
                z.writestr("photos.json", encode({"100": photo, "200": photo}))
                z.writestr("photo-100.webp", data)
                z.writestr("photo-200.webp", data)
            taxa = {"100": dict(scientific="Lynx rufus", group="Mammals", media=None),
                    "200": dict(scientific="Lynx canadensis", group="Mammals", media=None)}
            self.assertEqual(attach(archive, parent, "release", taxa), {"100": "photo-100.webp"})
            self.assertEqual(taxa["100"]["media"]["url"], local_photo("release", "100"))
            self.assertIsNone(taxa["200"]["media"])
            with ZipFile(archive, "w") as z:
                z.writestr("photos.json", encode({"100": photo}))
                z.writestr("photo-100.webp", data + b"changed")
            with self.assertRaisesRegex(ValueError, "checksum mismatch"):
                attach(archive, parent, "release", taxa)
