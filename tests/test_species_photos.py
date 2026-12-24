from hashlib import sha256
from pathlib import Path
from tempfile import TemporaryDirectory
import json
import unittest
from unittest.mock import patch

from PIL import Image

from tools import species_photos
from tools.stage import check_photos, search_bucket


class SpeciesPhotoTests(unittest.TestCase):
    pick = dict(photo=5, ext="jpg", creator="Photographer", license="CC BY 4.0", scientific="Lynx rufus",
                crop=[0.5, 0, 0.5])

    def test_crop_stays_square_and_inside_the_photo(self):
        image = Image.new("RGB", (400, 200))
        self.assertEqual(species_photos.square(image, [0.5, 0, 0.5]), (200, 0, 400, 200))
        self.assertEqual(species_photos.square(image, [0.9, 0.9, 0.9]), (200, 0, 400, 200))

    def test_picks_are_rendered_credited_and_removable(self):
        image = Image.new("RGB", (400, 200), "red")
        image.paste("blue", (200, 0, 400, 200))
        with TemporaryDirectory() as temp, patch.object(species_photos, "fetch", return_value=image):
            folder = Path(temp)
            self.assertFalse(species_photos.apply({"100": self.pick}, folder))
            entry = json.loads((folder / "photos.json").read_bytes())["100"]
            data = (folder / "photo-100.webp").read_bytes()
            self.assertEqual(entry["hash"], sha256(data).hexdigest())
            with Image.open(folder / "photo-100.webp") as picture:
                self.assertEqual(picture.size, (192, 192))
                red, _, blue = picture.convert("RGB").getpixel((96, 96))
                self.assertGreater(blue, red)
            species_photos.apply({"100": None}, folder)
            self.assertEqual(json.loads((folder / "photos.json").read_bytes()), {})
            self.assertFalse((folder / "photo-100.webp").exists())

    def test_staging_rejects_a_photo_without_a_credit(self):
        credit = {k: v for k, v in species_photos.entry(self.pick, b"x").items()
                  if k not in ("scientific", "crop", "hash")}
        with TemporaryDirectory() as temp:
            folder = Path(temp)
            for i in range(64):
                (folder / f"{i}.json").write_text(json.dumps({"100": credit} if search_bucket("100") == i else {}))
            (folder / "photo-100.webp").write_bytes(b"x")
            manifest = {"species": {"100": "species-0.json"}}
            self.assertEqual(check_photos(folder, manifest), {"100"})
            (folder / "photo-200.webp").write_bytes(b"x")
            with self.assertRaisesRegex(ValueError, "do not match"):
                check_photos(folder, manifest)


if __name__ == "__main__":
    unittest.main()
