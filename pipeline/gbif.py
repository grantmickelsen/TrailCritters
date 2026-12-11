"""Request or resume a DOI-backed GBIF download. Never include credentials in the release."""
import argparse
from datetime import date, datetime, timezone
import json
import os
from pathlib import Path
import time

import requests
from .evidence import INAT
from .build import digest

API="https://api.gbif.org/v1/occurrence/download/"


def request(root,cutoff):
    state=root/f"gbif-{cutoff}.json"
    start=cutoff.replace(year=cutoff.year-5)
    if state.exists():
        job=json.loads(state.read_bytes())
    else:
        user=os.environ["GBIF_USER"]
        predicate={"type":"and","predicates":[
            {"type":"equals","key":"DATASET_KEY","value":INAT},
            {"type":"equals","key":"COUNTRY","value":"US"},
            {"type":"equals","key":"STATE_PROVINCE","value":"California"},
            {"type":"greaterThanOrEquals","key":"EVENT_DATE","value":str(start)},
            {"type":"lessThan","key":"EVENT_DATE","value":str(cutoff)},
            {"type":"equals","key":"HAS_COORDINATE","value":"true"}]}
        response=requests.post(API+"request",auth=(user,os.environ["GBIF_PASSWORD"]),timeout=60,
                               json=dict(creator=user,sendNotification=False,format="DWCA",predicate=predicate))
        response.raise_for_status()
        job=dict(key=response.text.strip(),query=predicate)
        state.write_text(json.dumps(job,indent=2))
    for _ in range(120):
        r=requests.get(API+job["key"],timeout=60)
        r.raise_for_status()
        info=r.json()
        status=info["status"]
        if status=="SUCCEEDED":
            break
        if status not in ("PREPARING","RUNNING","SUSPENDED"):
            raise RuntimeError(status)
        time.sleep(30)
    else:
        raise TimeoutError("Resume with the saved GBIF job")
    path=root/(job["key"]+".zip")
    if not path.exists():
        temp=path.with_suffix(".part")
        offset=temp.stat().st_size if temp.exists() else 0
        with requests.get(info["downloadLink"],stream=True,headers={"Range":f"bytes={offset}-"},timeout=90) as response:
            response.raise_for_status()
            with temp.open("ab" if response.status_code==206 else "wb") as dest:
                for block in response.iter_content(1024*1024):
                    dest.write(block)
        if temp.stat().st_size!=info["size"]:
            raise ValueError("Incomplete GBIF download")
        temp.replace(path)
    job.update(doi=info["doi"],sha256=digest(path),created=info["created"])
    state.write_text(json.dumps(job,indent=2))


if __name__=="__main__":
    parser=argparse.ArgumentParser()
    parser.add_argument("--root",type=Path,default=Path(".inputs"))
    parser.add_argument("--month",type=date.fromisoformat,default=datetime.now(timezone.utc).date().replace(day=1))
    args=parser.parse_args()
    args.root.mkdir(exist_ok=True,parents=True)
    if args.month.day!=1:
        raise ValueError("Expected the first of the build month")
    request(args.root,args.month)
