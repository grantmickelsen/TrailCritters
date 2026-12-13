"""Verify and attach a checksum-pinned wildlife photo bundle to a release."""
from hashlib import sha256
from io import BytesIO
import json
from pathlib import Path
import re
from zipfile import ZipFile

from PIL import Image


INPUT = "wildlife-media.zip"
GROUPS = {"Amphibians", "Birds", "Insects", "Mammals", "Reptiles"}
PHOTO_BYTES = 24 * 1024
PHOTO_NAME = re.compile(r"photo-\d+[.]webp")
SOURCE = re.compile(r"https://inaturalist-open-data[.]s3[.]amazonaws[.]com/photos/\d+/medium[.](jpe?g|png)", re.I)
RIGHTS = {
    "CC0 1.0": "https://creativecommons.org/publicdomain/zero/1.0/",
    "CC BY 4.0": "https://creativecommons.org/licenses/by/4.0/",
}
FIELDS = {"source", "creator", "license", "licenseUrl", "modification"}


def valid_media(photo):
    return (isinstance(photo, dict) and all(isinstance(photo.get(key), str) for key in FIELDS)
            and SOURCE.fullmatch(photo["source"]) and 0 < len(photo["creator"]) <= 250
            and not any(c in photo["creator"] for c in "<>")
            and RIGHTS.get(photo["license"]) == photo["licenseUrl"]
            and photo["modification"] == "Cropped and resized")


def local_photo(release, sid):
    return f"/data/{release}/photo-{sid}.webp"


def attach(archive, folder, release, taxa):
    with ZipFile(archive) as source:
        if source.getinfo("photos.json").file_size > 5 * 1024**2:
            raise ValueError("Wildlife media manifest exceeds its size limit")
        photos = json.loads(source.read("photos.json"))
        if not isinstance(photos, dict) or not photos or any(re.fullmatch(r"\d+", sid) is None for sid in photos):
            raise ValueError("Invalid wildlife media manifest")
        names = ["photos.json", *(f"photo-{sid}.webp" for sid in photos)]
        if sorted(source.namelist()) != sorted(names):
            raise ValueError("Wildlife media bundle contains an unexpected or missing file")
        attached = {}
        for sid, photo in photos.items():
            taxon = taxa.get(sid)
            if not valid_media(photo) or set(photo) != FIELDS | {"scientific", "hash"}:
                raise ValueError(f"Invalid photo credit for {sid}")
            if not taxon or taxon["group"] not in GROUPS or taxon["scientific"] != photo["scientific"]:
                continue
            file = f"photo-{sid}.webp"
            if not 0 < source.getinfo(file).file_size <= PHOTO_BYTES:
                raise ValueError(f"Invalid thumbnail size for {sid}")
            data = source.read(file)
            if sha256(data).hexdigest() != photo["hash"]:
                raise ValueError(f"Thumbnail checksum mismatch for {sid}")
            with Image.open(BytesIO(data)) as image:
                if image.format != "WEBP" or image.size != (192, 192) or image.getexif() or image.n_frames != 1:
                    raise ValueError(f"Invalid thumbnail image for {sid}")
                image.load()
            media = {key: photo[key] for key in FIELDS}
            media["url"] = local_photo(release, sid)
            taxon["media"] = media
            (folder / file).write_bytes(data)
            attached[sid] = file
        return attached


def search_thumbnail(species):
    photo = species.get("media") or {}
    url = photo.get("url", "")
    if url.startswith("/data/") and PHOTO_NAME.fullmatch(Path(url).name):
        return Path(url).name
