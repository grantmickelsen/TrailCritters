"""Synthetic evidence around illustrative paths. Never a production release."""
from datetime import datetime, timedelta
from shapely.geometry import LineString
from .geometry import project
from .evidence import INAT, EBIRD, LA

# Trail coordinates are simplified sketches for exercising the map.
PLACES = [
    ("Mist Trail", "Yosemite National Park", -119.559,37.732, -119.534,37.727, 560, "Sierra"),
    ("Fern Canyon Trail", "Prairie Creek Redwoods", -124.067,41.401, -124.056,41.403, 46, "Coast"),
    ("Hidden Valley Nature Trail", "Joshua Tree National Park", -116.168,34.012, -116.16,34.017, 37, "Desert"),
    ("Bear Valley Trail", "Point Reyes National Seashore", -122.799,38.041, -122.838,38.007, 192, "Coast"),
    ("Lassen Peak Trail", "Lassen Volcanic National Park", -121.505,40.474, -121.505,40.489, 598, "Sierra"),
    ("Ridge Trail", "Marin County", -122.556,37.881, -122.571,37.904, 153, "Coast"),
    ("Ridge Trail", "Santa Clara County", -121.831,37.19, -121.837,37.177, 110, "Coast"),
    ("Congress Trail", "Sequoia National Park", -118.751,36.582, -118.746,36.566, 86, "Sierra"),
    ("Torrey Pines Beach Trail", "San Diego County", -117.248,32.918, -117.255,32.909, 94, "Coast"),
    ("Eaton Canyon Trail", "Los Angeles County", -118.096,34.178, -118.102,34.199, 121, "Coast"),
    ("Emerald Bay Trail", "Lake Tahoe", -120.11,38.954, -120.085,38.963, 104, "Sierra"),
    ("Valley Oak Trail", "Sacramento County", -121.645,38.565, -121.630,38.547, 14, "Valley"),
    ("McWay Falls Trail", "Big Sur", -121.67,36.158, -121.674,36.158, 19, "Coast"),
    ("Lost Coast Trail", "Humboldt County", -124.289,40.285, -124.348,40.348, 402, "Coast"),
    ("Bumpass Hell Trail", "Shasta County", -121.505,40.459, -121.488,40.457, None, "Sierra"),
    ("Golden Canyon Trail", "Death Valley National Park", -116.846,36.421, -116.823,36.428, None, "Desert")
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
    for i, (name,area,x,y,u,v,gain,region) in enumerate(PLACES):
        coords = [(x,y)] + [(x+(u-x)*j/12+0.0015*((j*7)%5-2),
                             y+(v-y)*j/12+0.0009*((j*3)%5-2)) for j in range(1,12)] + [(u,v)]
        geom = LineString([project(*p) for p in coords])
        habitats = ["Shrubland","Bare ground"] if region == "Desert" else ["Tree cover","Grassland","Shrubland"]
        trails.append(dict(id=f"t-{i}",name=name,area=area,region=region,geom=geom,
                           gain_m=gain, difficulty=None if gain is None else
                           "Easy" if gain < 152.4 and geom.length < 4828 else
                           "Moderate" if gain < 457.2 and geom.length < 11265 else "Strenuous",
                           habitats=habitats, members={f"sample-{i}":geom.length},
                           aliases=["Vernal Fall"] if i == 0 else []))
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
    return trails, taxa, records
