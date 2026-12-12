"""Prepare the private monthly input directory from a checksum-pinned HTTPS manifest."""
from datetime import datetime, timezone
import json
import os
from pathlib import Path
import shutil

import requests

from .build import build, digest
from .gbif import request
from .normalize import normalize
from .publisher import download


def main():
    root=Path(".inputs")
    root.mkdir(exist_ok=True)
    month=datetime.now(timezone.utc).date().replace(day=1)
    url=os.environ["SNAPSHOT_MANIFEST"].replace("{month}",str(month)[:7])
    if not url.startswith("https://"):
        raise ValueError("Expected HTTPS snapshot manifest")
    response=requests.get(url,timeout=60)
    response.raise_for_status()
    config=response.json()
    if config["cutoff"]!=str(month)+"T00:00:00Z":
        raise ValueError("Input snapshot is for a different month")
    downloads = config.pop("downloads")
    if not config.pop("firstRelease", False) and "registry.json" not in config["inputs"]:
        raise ValueError("Pin the previously promoted trail registry or declare firstRelease")
    for name,link in downloads.items():
        if Path(name).name!=name or name in ("","..",".") or not link.startswith("https://"):
            raise ValueError("Invalid source file")
        dest=root/name
        if dest.exists() and digest(dest)==config["inputs"][name]:
            continue
        temp=root/(name+".part")
        with requests.get(link,stream=True,timeout=120) as r, temp.open("wb") as out:
            r.raise_for_status()
            shutil.copyfileobj(r.raw,out)
        if digest(temp)!=config["inputs"][name]:
            raise ValueError("Source mismatch "+name)
        temp.replace(dest)
    for name, expected in config["inputs"].items():
        if Path(name).name != name or not (root/name).is_file() or digest(root/name) != expected:
            raise ValueError("Missing or unverified source " + name)
    request(root,month)
    job=json.loads((root/f"gbif-{month}.json").read_bytes())
    archive=job["key"]+".zip"
    if digest(root/archive)!=job["sha256"]:
        raise ValueError("GBIF download mismatch")
    config["inputs"][archive]=job["sha256"]
    if "taxa.json" not in config["inputs"] and (root/"taxa.json").exists():
        raise ValueError("Existing taxonomy needs a pinned checksum")
    publisher = None
    if "identity.parquet" not in config["inputs"]:
        publisher, source_info = download(root,month)
        config["sources"]["iNaturalist"] = "iNaturalist Darwin Core archive, " + source_info["modified"]
        config["companion"] = source_info
        config["inputs"][publisher.name] = source_info["sha256"]
    normalize(root/archive,root,publisher)
    config["inputs"]["identity.parquet"]=digest(root/"identity.parquet")
    config["inputs"]["taxa.json"]=digest(root/"taxa.json")
    config["inputs"]["occurrences.parquet"]=digest(root/"occurrences.parquet")
    config.update(dois=[job["doi"]],query=job["query"])
    config["sources"]["GBIF"]=job["created"]
    source=root/"snapshot.json"
    source.write_text(json.dumps(config))
    build(Path("public/data"),source)


if __name__=="__main__":
    main()
