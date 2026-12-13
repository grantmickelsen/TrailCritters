"""Synthetic wildlife records on mapped California trails."""
from datetime import datetime, timedelta
import json
from pathlib import Path

import shapely
from shapely.geometry import MultiLineString
from .geometry import project, unproject
from .evidence import INAT, EBIRD, LA

ROUTES = Path(__file__).with_name("sample_routes.json")
PLACES = [
    ("Mist Trail", "Yosemite National Park", "Sierra", ["Vernal Fall"]),
    ("Fern Canyon Trail", "Prairie Creek Redwoods State Park", "Coast", ["Fern Canyon Loop Trail"]),
    ("Hidden Valley Nature Trail", "Joshua Tree National Park", "Desert", ["Hidden Valley Trail"]),
    ("Bear Valley Trail", "Point Reyes National Seashore", "Coast", []),
    ("Lassen Peak Trail", "Lassen Volcanic National Park", "Sierra", []),
    ("Ridge Trail", "Marin County", "Coast", []),
    ("Ridge Trail", "Santa Clara County", "Coast", []),
    ("Congress Trail", "Sequoia National Park", "Sierra", []),
    ("Torrey Pines Beach Trail", "Torrey Pines State Natural Reserve", "Coast", ["Beach Trail"]),
    ("Eaton Canyon Trail", "Los Angeles County", "Coast", []),
    ("Rubicon Trail at Emerald Bay", "Emerald Bay State Park", "Sierra", ["Emerald Bay Trail", "Rubicon Trail"]),
    ("Valley Oak Trail", "Coyote Lake - Harvey Bear Ranch County Park", "Coast", []),
    ("McWay Falls Trail", "Julia Pfeiffer Burns State Park", "Coast", ["McWay Falls Overlook Trail"]),
    ("Lost Coast Trail at Punta Gorda", "Humboldt County", "Coast", ["Lost Coast Trail"]),
    ("Bumpass Hell Trail", "Lassen Volcanic National Park", "Sierra", []),
    ("Golden Canyon Trail", "Death Valley National Park", "Desert", []),
]
SPECIES = [
    ("Mule Deer","Odocoileus hemionus","Mammals","Black-tailed deer","Large ears and a white rump frame a black-tipped tail."),
    ("California Quail","Callipepla californica","Birds","Valley quail","A curved black plume nods above a boldly patterned face."),
    ("Western Fence Lizard","Sceloporus occidentalis","Reptiles","Blue belly","Rough scales and bright blue belly patches distinguish this basking lizard."),
    ("Monarch","Danaus plexippus","Insects","Monarch butterfly","Look for orange wings edged in black with tiny white dots."),
    ("California Poppy","Eschscholzia californica","Plants","Golden poppy","Four silky orange petals open in sunshine."),
    ("Fly Agaric","Amanita muscaria","Fungi","Fly amanita","Pale warts dot a bright red or orange cap."),
    ("Pacific Tree Frog","Pseudacris regilla","Amphibians","Pacific chorus frog","A dark stripe runs from the nose through each eye."),
    ("Gray Fox","Urocyon cinereoargenteus","Mammals","Grey fox","A black stripe runs down the top of its long, full tail."),
    ("Steller’s Jay","Cyanocitta stelleri","Birds","Steller jay","A shaggy dark crest contrasts with a deep blue body."),
    ("Acorn Woodpecker","Melanerpes formicivorus","Birds","","A red crown and white eyes stand out on a black and white face."),
    ("Bobcat","Lynx rufus","Mammals","","Look for tufted ears and a very short, dark-tipped tail."),
    ("Great Horned Owl","Bubo virginianus","Birds","Tiger owl","Two feather tufts rise above large yellow eyes.")
]


def sample():
    trails, records = [], []
    taxa = {f"s-{i}":dict(id=f"s-{i}", name=name, scientific=latin, group=group,
                         aliases=[alias] if alias else [], description=description,
                         order="Strigiformes" if i == 11 else None, media=None, taxon=None)
            for i, (name,latin,group,alias,description) in enumerate(SPECIES)}
    routes = {r["id"]: r for r in json.loads(ROUTES.read_bytes())["routes"]}
    for i, (name, area, region, aliases) in enumerate(PLACES):
        route = routes[f"t-{i}"]
        # Keep separate branches separate. A straight join can cross open water.
        geom = shapely.transform(MultiLineString(route["lines"]), project, interleaved=False)
        trails.append(dict(id=route["id"], name=name, area=area, region=region, geom=geom,
                           gain_m=route["gain_m"], difficulty=route["difficulty"],
                           habitats=route["habitats"], members=dict.fromkeys(route["sources"]),
                           aliases=aliases))
        x, y = route["lines"][0][0]
        if i == len(PLACES)-1:
            continue
        for j in range(36):
            when = datetime(2026,11,29, tzinfo=LA) - timedelta(days=10*j)
            when = when.replace(hour=[6,10,16,21][(j+i)%4])
            for s, frequency in enumerate([29,30,22,18,26,9,11,13,20,8,1,4]):
                if s in [5,6,8] and region == "Desert" or s == 10 and (j or i != 0):
                    continue
                if s != 10 and (j*7+i*3+s)%36 >= frequency:
                    continue
                records.append(dict(occurrence=str(len(records)), dataset=INAT, species=f"s-{s}",
                                    observer=f"demo-{j}", date=when.isoformat(), accuracy=10, lng=x, lat=y,
                                    wild=True, public=True, present=True, license="CC0",
                                    creator="Synthetic fixture", url="https://creativecommons.org/publicdomain/zero/1.0/"))
    records.extend([dict(records[0], occurrence="photo-two"), dict(records[0],occurrence="hidden",public=False),
                    dict(records[1], occurrence="travel", dataset=EBIRD, stationary=False)])
    # Golden Canyon has no on-trail records. These simulated visits are in its surrounding area.
    route = max(trails[-1]["geom"].geoms, key=lambda line: line.length)
    middle = route.interpolate(.5, normalized=True)
    lng, lat = unproject(middle.x, middle.y - 1200)
    for i in range(27):
        records.append(dict(records[0], occurrence=f"nearby-{i}", observer=f"nearby-{i}",
                            species="s-10" if i == 26 else "s-0", lng=lng, lat=lat))
    return trails, taxa, records
