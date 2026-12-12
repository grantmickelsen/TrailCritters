import json
import tempfile
import unittest
from datetime import datetime
from pathlib import Path

from shapely.geometry import LineString, Point, box

from pipeline.build import build, prepare
from pipeline.evidence import aggregate, admit, EBIRD, profile, richness
from pipeline.geometry import ascent, catalog, reconcile, TrailIndex, walkable
from pipeline.sample import sample


class Contract(unittest.TestCase):
    def test_release(self):
        with tempfile.TemporaryDirectory() as tmp:
            release=build(Path(tmp))
            self.assertEqual(release,build(Path(tmp)))
            meta=json.loads((release/"meta.json").read_bytes())
            expected={"trails":16,"withRecords":15,"withoutRecords":1,"species":12,"visits":540}
            self.assertEqual({k:meta["coverage"][k] for k in expected},expected)
            self.assertEqual(meta["exclusions"],{"privacy":1,"checklist":1})
            for file in release.glob("*.json"):
                for secret in [b'"observer"',b'"lng"',b'"lat"',b'"occurrence"']:
                    self.assertNotIn(secret,file.read_bytes())
            trails=json.loads((release/"trail-0.json").read_bytes())
            for trail in trails.values():
                self.assertTrue(trail["sources"])
                self.assertTrue(all(key.startswith(("osm-", "usgs-")) for key in trail["sources"]))
            self.assertIn("Emerald Bay Trail", trails["t-10"]["aliases"])
            self.assertEqual(trails["t-10"]["sources"], ["osm-w-252387786"])
            self.assertEqual(len(trails["t-0"]["lines"]), 4)
            for tid in ("t-5","t-6"):
                self.assertEqual(trails[tid]["name"],"Ridge Trail")
                quail=next(r for r in trails[tid]["rows"] if r["species_id"]=="s-1")
                self.assertEqual((quail["k"],quail["n"]),(30,36))
            self.assertEqual(trails["t-15"]["rows"],[])

    def test_boundary_tie_and_nearest(self):
        a=LineString([(0,0),(100,0)])
        b=LineString([(0,200),(100,200)])
        idx=TrailIndex([dict(id="b",geom=b),dict(id="a",geom=a)])
        self.assertEqual(idx.nearest(Point(50,100))["id"],"a")
        self.assertEqual(idx.nearest(Point(50,101))["id"],"b")
        self.assertEqual(idx.nearest(Point(50,-99))["id"],"a")
        self.assertIsNone(idx.nearest(Point(50,-101)))

    def test_groups_and_checklists(self):
        trails,taxa,raw=sample()
        prepare(trails)
        cutoff=datetime.fromisoformat("2026-12-01T00:00:00Z")
        obs=dict(raw[0],species="s-1",date="2021-12-01")
        self.assertIsNone(admit(obs,cutoff,taxa))
        for update in [dict(accuracy=None),dict(accuracy=101),dict(public=None),dict(license="CC BY-SA"),
                       dict(date="2026-12-01"),dict(date="2021-11-30"),dict(wild=False),dict(withheld=True)]:
            self.assertIsNotNone(admit(dict(obs,**update),cutoff,taxa))
        bird=dict(obs,dataset=EBIRD,stationary=True,checklist="1",shared="group")
        records=[obs,dict(obs,occurrence="photo"),dict(obs,occurrence="plant",species="s-4",observer="other"),
                 bird,dict(bird,occurrence="shared",checklist="2")]
        coverage,_,_=aggregate(trails,taxa,records,cutoff)
        self.assertEqual(coverage["visits"],3)
        row=trails[0]["rows"][0]
        self.assertEqual((row["k"],row["n"]),(2,2))

    def test_components_registry_and_ratings(self):
        self.assertTrue(walkable(dict(foot="yes",access="private")))
        self.assertFalse(walkable(dict(foot="no",access="yes")))
        lines=[LineString([(0,0),(10,0)]),LineString([(10,0),(40,0)]),LineString([(80,80),(90,90)])]
        ways={f"osm-w-{i}":("Ridge Trail",g,[]) for i,g in enumerate(lines)}
        rows=catalog(ways,[],[("usgs-1","Other",lines[0])],box(-1,-1,100,100))
        self.assertEqual(len(rows),2)
        self.assertEqual(rows[0]["aliases"],["Other"])
        self.assertEqual(ascent(rows[0]["geom"],[100,105,109]),(9,"Easy"))
        registry=reconcile(rows,{})
        split=[dict(id=f"osm-w-{i}",name="Ridge",members={f"osm-w-{i}":l.length}) for i,l in enumerate(lines)]
        next_registry=reconcile(split,registry)
        self.assertEqual(split[1]["id"],"osm-w-0")
        merged=reconcile(catalog(ways,[],[],box(-1,-1,100,100)),next_registry)
        self.assertEqual(merged["redirects"][split[0]["id"]],"osm-w-0")

    def test_supported_bins(self):
        self.assertIsNone(profile([1]*4,[5]*4))
        result=profile([5,5,0,5],[10,10,0,10],True)
        self.assertEqual(result["best"],3)
        self.assertEqual(result["factors"][2],1)
        self.assertFalse(result["support"][2])
        self.assertEqual(richness(10,[1,5,10]),3)
