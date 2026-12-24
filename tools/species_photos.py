"""Render reviewed iNaturalist photo picks into photos/, the wildlife photos the site shows.

Picks are JSON: {species id: {"photo": 123, "ext": "jpg", "creator": "Name", "license": "CC BY 4.0",
"scientific": "name in the release", "crop": [left, top, side]}}, or null to remove a photo. The crop is
a square in fractions of the photo's width (left, side) and height (top). Look at every pick first:
license, votes and "alive" annotations do not rule out a photo of tracks, a shed skin or a distant speck.
"""
import argparse
from concurrent.futures import ThreadPoolExecutor
from hashlib import sha256
from io import BytesIO
import json
from pathlib import Path

from PIL import Image, ImageOps
import requests

from pipeline.thumbnails import PHOTO_BYTES, RIGHTS, valid_media

SIZE = 192
BUCKET = "https://inaturalist-open-data.s3.amazonaws.com/photos"
MAX_SOURCE = 30 * 1024**2


def square(image, crop):
    left, top, side = crop
    width, height = image.size
    pixels = min(side * width, width, height)
    x = min(max(left * width, 0), width - pixels)
    y = min(max(top * height, 0), height - pixels)
    return x, y, x + pixels, y + pixels


def render(image, crop):
    picture = image.convert("RGB").resize((SIZE, SIZE), Image.Resampling.LANCZOS, box=square(image, crop))
    for quality in (82, 72, 60, 45):
        output = BytesIO()
        picture.save(output, "WEBP", quality=quality, method=6)
        if output.tell() <= PHOTO_BYTES:
            return output.getvalue()
    raise ValueError("Photo exceeds the thumbnail byte budget")


def fetch(pick, session):
    """The smallest copy of the photo that still fills the thumbnail after cropping."""
    for size in ("medium", "large", "original"):
        response = session.get(f"{BUCKET}/{pick['photo']}/{size}.{pick['ext']}", timeout=(10, 60))
        response.raise_for_status()
        if len(response.content) > MAX_SOURCE:
            raise ValueError("Source image is too large")
        image = ImageOps.exif_transpose(Image.open(BytesIO(response.content)))
        x0, _, x1, _ = square(image, pick["crop"])
        if x1 - x0 >= SIZE:
            break
    return image


def entry(pick, data):
    record = dict(source=f"{BUCKET}/{pick['photo']}/medium.{pick['ext']}", creator=pick["creator"],
                  license=pick["license"], licenseUrl=RIGHTS[pick["license"]], modification="Cropped and resized")
    if not valid_media(record):
        raise ValueError(f"Invalid credit for photo {pick['photo']}")
    return dict(record, scientific=pick["scientific"], crop=pick["crop"], hash=sha256(data).hexdigest())


def apply(picks, folder):
    folder.mkdir(exist_ok=True)
    path = folder / "photos.json"
    photos = json.loads(path.read_bytes()) if path.exists() else {}
    failed = []

    def one(item):
        sid, pick = item
        file = folder / f"photo-{sid}.webp"
        if pick is None:
            file.unlink(missing_ok=True)
            return sid, None
        current = photos.get(sid)
        if (current and file.exists() and current["crop"] == pick["crop"]
                and current["source"] == f"{BUCKET}/{pick['photo']}/medium.{pick['ext']}"):
            return sid, entry(pick, file.read_bytes())
        try:
            with requests.Session() as session:
                data = render(fetch(pick, session), pick["crop"])
            record = entry(pick, data)
        except (requests.RequestException, OSError, ValueError) as error:
            failed.append((sid, str(error)))
            return sid, current
        file.write_bytes(data)
        return sid, record

    with ThreadPoolExecutor(max_workers=8) as executor:
        for sid, record in executor.map(one, picks.items()):
            if record:
                photos[sid] = record
            else:
                photos.pop(sid, None)
    rows = (f"{json.dumps(sid)}: {json.dumps(photos[sid], ensure_ascii=False, sort_keys=True)}"
            for sid in sorted(photos, key=int))
    path.write_text("{\n" + ",\n".join(rows) + "\n}\n", encoding="utf8", newline="\n")
    print(f"{len(photos):,} reviewed photos")
    for sid, error in failed:
        print(f"Failed {sid}: {error}")
    return failed


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("picks", type=Path)
    parser.add_argument("--out", type=Path, default=Path("photos"))
    args = parser.parse_args()
    raise SystemExit(bool(apply(json.loads(args.picks.read_bytes()), args.out)))
