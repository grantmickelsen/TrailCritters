"""Compare the five highest baseline wildlife scores with independent NPS park checklists."""
import argparse
import json
from pathlib import Path

import requests

from .build import digest


# Fixed before reading the wildlife results. Stable IDs distinguish similarly named trails.
TRAILS = {
    "osm-w-10254069": ("Fern Canyon Trail", "REDW"),
    "osm-w-27030041": ("Lassen Peak Trail", "LAVO"),
    "osm-r-16675729": ("Bear Valley Trail", "PORE"),
    "osm-w-250220741": ("Lands End Trail", "GOGA"),
    "osm-r-6451906": ("Mist Trail", "YOSE"),
    "osm-r-7139331": ("Condor Gulch Trail", "PINN"),
    "osm-r-16865193": ("Congress Trail", "SEKI"),
    "osm-w-10377504": ("Golden Canyon Trail", "DEVA"),
    "usgs-{34583B3B-6A29-4D3B-BF83-95C1B0B37F9D}": ("Kelso Dunes Trail", "MOJA"),
    "osm-w-267313884": ("Cavern Point Loop Trail", "CHIS"),
    "osm-r-19001647": ("Hidden Valley Nature Trail", "JOTR"),
    "osm-w-5960411": ("Bayside Trail", "CABR"),
}
ANIMALS = {"Mammals", "Birds", "Reptiles", "Amphibians", "Insects"}
# The original 281 m Lands End branch can have no assigned animal visits where
# paths overlap. Select the longest named Coastal Trail segment in Lands End
# from trail geometry alone, before counting wildlife on the alternative.
LANDS_END = "osm-w-250220741"
COASTAL_TRAIL = "osm-w-23866672"
SITE_IDS = {*TRAILS, COASTAL_TRAIL}


def checklists(folder):
    folder.mkdir(parents=True, exist_ok=True)
    result = {}
    for _, park in TRAILS.values():
        path = folder / (park + ".json")
        url = f"https://irmaservices.nps.gov/v3/rest/npspecies/checklist/{park}?format=json"
        if not path.exists():
            response = requests.get(url, timeout=60)
            response.raise_for_status()
            rows = response.json()
            if not rows or any(row["UnitCode"] != park for row in rows):
                raise ValueError("Wrong checklist for " + park)
            temp = path.with_suffix(".part")
            temp.write_bytes(response.content)
            temp.replace(path)
        names = {}
        for row in json.loads(path.read_bytes()):
            if row["UnitCode"] != park:
                raise ValueError("Wrong park checklist")
            state = row["Occurrence"].casefold()
            if state not in ("present", "probably present"):
                continue
            for entry in [row, *row.get("Synonyms", [])]:
                tokens = entry["ScientificName"].casefold().split()
                if len(tokens) >= 2:
                    name = " ".join(tokens[:2])
                    if name not in names or state == "present":
                        names[name] = state
        result[park] = (names, {"url": url, "sha256": digest(path),
                                "presentNames": sum(s == "present" for s in names.values())})
    return result


def compare(scores, lists):
    results = []
    for tid, (name, park) in TRAILS.items():
        reference, source = lists[park]
        selection = {}
        if tid == LANDS_END and not any(r["group"] in ANIMALS for r in scores.get(tid, [])):
            selection = dict(originalTrail=name, originalTrailId=tid, originalAnimalSpecies=0,
                reason="The 281 m branch has no eligible animal species. The substitute is the longest mapped Coastal Trail segment in Lands End (885 m).",
                source="https://www.nps.gov/goga/planyourvisit/landsend.htm")
            tid, name = COASTAL_TRAIL, "Coastal Trail at Lands End"
        rows = sorted((s for s in scores.get(tid, []) if s["group"] in ANIMALS),
                      key=lambda s: (-s["base"], -s["k"], s["species_id"]))[:5]
        top = [dict(row, checklist=reference.get(row["scientific"].casefold(), "unmatched")) for row in rows]
        results.append(dict(trail=name, trailId=tid, park=park, source=source, top=top,
                            matched=sum(r["checklist"] == "present" for r in top)))
        if selection:
            results[-1]["selection"] = selection
    return results


def release_scores(folder):
    meta = json.loads((folder / "meta.json").read_bytes())
    if meta["sample"] or meta.get("baseline") or not meta["dois"]:
        raise ValueError("Calibration requires actual observation scores")
    idx = json.loads((folder / meta["manifest"]).read_bytes())
    scores = {}
    taxa = {}
    for tid in SITE_IDS:
        trail = json.loads((folder / idx["trail"][tid]).read_bytes())[tid]
        rows = []
        for row in trail["rows"]:
            sid = row["species_id"]
            if sid not in taxa:
                taxa.update(json.loads((folder / idx["species"][sid]).read_bytes()))
            rows.append(dict(row, scientific=taxa[sid]["scientific"], group=taxa[sid]["group"]))
        scores[tid] = rows
    return meta, scores


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--lists", type=Path, required=True, help="Private dated NPS snapshot folder")
    parser.add_argument("--release", type=Path)
    parser.add_argument("--out", type=Path)
    args = parser.parse_args()
    if args.release and not args.out:
        parser.error("--release requires --out")
    sources = checklists(args.lists)
    if args.release:
        meta, scores = release_scores(args.release)
        report = dict(release=meta["release"], dois=meta["dois"], trails=compare(scores, sources))
        args.out.write_text(json.dumps(report, indent=2), encoding="utf8")
    print("Checked", len(sources), "published park inventories")
