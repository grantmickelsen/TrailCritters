"""Request or resume a DOI-backed GBIF download. Never include credentials in the release."""
import argparse
from datetime import date, datetime, timezone
import json
import os
import re
from pathlib import Path
import subprocess
import time

import requests
from .evidence import INAT
from .build import digest

API="https://api.gbif.org/v1/occurrence/download/"
WINDOWS_CREDENTIAL = "protocol=https\nhost=api.gbif.org\npath=trailcritters/occurrence-download\n\n"


def download_credentials():
    user = os.environ.get("GBIF_USER")
    password = os.environ.get("GBIF_PASSWORD")
    if user and password:
        return user, password
    if user or password:
        raise RuntimeError("Set both GBIF_USER and GBIF_PASSWORD")
    if os.name == "nt":
        try:
            result = subprocess.run(
                ["git", "credential-wincred", "get"],
                input=WINDOWS_CREDENTIAL.encode("ascii"),
                capture_output=True,
                timeout=15,
                check=True,
                creationflags=subprocess.CREATE_NO_WINDOW,
            )
        except (OSError, subprocess.SubprocessError):
            raise RuntimeError("Could not read the GBIF credential from Windows Credential Manager") from None
        fields = dict(
            line.split("=", 1)
            for line in result.stdout.decode("utf-8").splitlines()
            if "=" in line
        )
        if fields.get("username") and fields.get("password"):
            return fields["username"], fields["password"]
    raise RuntimeError("Set GBIF_USER and GBIF_PASSWORD or configure the local Windows credential")


def save_state(path, job):
    temp = path.with_suffix(".tmp")
    temp.write_text(json.dumps(job, indent=2), encoding="utf8")
    temp.replace(path)


def request(root,cutoff, *, metadata_only=False, key=None):
    state=root/f"gbif-{cutoff}.json"
    start=cutoff.replace(year=cutoff.year-5)
    predicate={"type":"and","predicates":[
            {"type":"equals","key":"DATASET_KEY","value":INAT},
            {"type":"equals","key":"COUNTRY","value":"US"},
            {"type":"equals","key":"STATE_PROVINCE","value":"California"},
            {"type":"greaterThanOrEquals","key":"EVENT_DATE","value":str(start)},
            {"type":"lessThan","key":"EVENT_DATE","value":str(cutoff)},
            {"type":"equals","key":"HAS_COORDINATE","value":"true"}]}
    if key:
        job = dict(key=key, query=predicate)
    elif state.exists():
        job=json.loads(state.read_bytes())
    else:
        user,password=download_credentials()
        response=requests.post(API+"request",auth=(user,password),timeout=60,allow_redirects=False,
                               json=dict(creator=user,sendNotification=False,format="DWCA",predicate=predicate))
        response.raise_for_status()
        job=dict(key=response.text.strip(),query=predicate)
        save_state(state,job)
    if not re.fullmatch(r"[0-9]+-[0-9]+", job["key"]) or job["query"] != predicate:
        raise ValueError("Saved GBIF job does not match this build month")
    for _ in range(120):
        r=requests.get(API+job["key"],timeout=60)
        r.raise_for_status()
        info=r.json()
        if info["request"]["predicate"] != predicate or info["request"]["format"] != "DWCA":
            raise ValueError("GBIF returned a different query or format")
        status=info["status"]
        if status=="SUCCEEDED":
            break
        if status not in ("PREPARING","RUNNING","SUSPENDED"):
            raise RuntimeError(status)
        time.sleep(30)
    else:
        raise TimeoutError("Resume with the saved GBIF job")
    job.update(doi=info["doi"],created=info["created"],size=info["size"],totalRecords=info["totalRecords"])
    save_state(state,job)
    if metadata_only:
        print(job["doi"], job["totalRecords"], "GBIF records")
        return
    path=root/(job["key"]+".zip")
    if not path.exists():
        temp=path.with_suffix(".part")
        offset=temp.stat().st_size if temp.exists() else 0
        if offset != info["size"]:
            with requests.get(info["downloadLink"],stream=True,headers={"Range":f"bytes={offset}-"},timeout=90) as response:
                response.raise_for_status()
                if response.status_code==206 and response.headers.get("Content-Range") != f"bytes {offset}-{info['size']-1}/{info['size']}":
                    raise ValueError("Unexpected GBIF resume range")
                with temp.open("ab" if response.status_code==206 else "wb") as dest:
                    for block in response.iter_content(1024*1024):
                        dest.write(block)
        if temp.stat().st_size!=info["size"]:
            raise ValueError("Incomplete GBIF download")
        temp.replace(path)
    checksum = digest(path)
    if path.stat().st_size != job["size"] or job.get("sha256",checksum) != checksum:
        raise ValueError("Local GBIF archive changed")
    job["sha256"] = checksum
    save_state(state,job)


if __name__=="__main__":
    parser=argparse.ArgumentParser()
    parser.add_argument("--root",type=Path,default=Path(".inputs"))
    parser.add_argument("--key",help="Resume an existing GBIF request with the identical query")
    parser.add_argument("--metadata-only",action="store_true")
    parser.add_argument("--month",type=date.fromisoformat,default=datetime.now(timezone.utc).date().replace(day=1))
    args=parser.parse_args()
    args.root.mkdir(exist_ok=True,parents=True)
    if args.month.day!=1:
        raise ValueError("Expected the first of the build month")
    request(args.root,args.month, key=args.key, metadata_only=args.metadata_only)
