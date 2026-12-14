import gzip
import json
import tempfile
import unittest
from datetime import date, datetime, time, timedelta, timezone
from pathlib import Path
from zipfile import ZipFile

from shapely.geometry import LineString, Point, box

from pipeline.build import build, encode, posting_index, prepare, species_terms
from pipeline.common_names import add_common_names
from pipeline.evidence import aggregate, admit, EBIRD, LA, profile, richness, RULES, sun
from pipeline.geometry import ascent, catalog, project, reconcile, TrailIndex, walkable
from pipeline.posting_packs import pack_postings
from pipeline.sample import sample
from tools.bundle_postings import bundle


class Contract(unittest.TestCase):
    def test_sunrise_and_sunset_match_suncalc(self):
        from suncalc import get_times

        for day in (date(2026, 3, 8), date(2026, 6, 21), date(2026, 11, 1), date(2026, 12, 21)):
            noon = datetime.combine(day, time.min, tzinfo=LA) + timedelta(hours=12)
            for anchor in ((-124.0, 41.4), (-119.7, 36.7), (-114.8, 33.3)):
                events = get_times(noon.astimezone(timezone.utc).replace(tzinfo=None), *anchor,
                                   times=((-0.833, "sunrise", "sunset"),))
                expected = [events[key].to_pydatetime(warn=False).replace(tzinfo=timezone.utc)
                            for key in ("sunrise", "sunset")]
                self.assertEqual(sun(day, anchor), expected)

    def test_common_animal_names_keep_scientific_search_and_curated_preferences(self):
        squirrel = dict(group='Mammals', name='Otospermophilus beecheyi', scientific='Otospermophilus beecheyi', aliases=[])
        jay = dict(group='Birds', name='My curated jay', scientific='Cyanocitta stelleri', aliases=['Mountain jay'])
        alias = dict(group='Mammals', name='Spermophilus beecheyi', scientific='Spermophilus beecheyi', aliases=[])
        with tempfile.TemporaryDirectory() as tmp:
            taxonomy = Path(tmp) / 'names.zip'
            with ZipFile(taxonomy, 'w') as archive:
                archive.writestr('eml.xml', '<eml><dataset><pubDate>2026-12-01</pubDate></dataset></eml>')
                archive.writestr('taxa.csv', 'id,scientificName,taxonRank,kingdom,class\n'
                                 '1,Otospermophilus beecheyi,species,Animalia,Mammalia\n'
                                 '2,Cyanocitta stelleri,species,Animalia,Aves\n'
                                 '3,Spermophilus beecheyi,genus,Animalia,Mammalia\n')
                archive.writestr('VernacularNames-english.csv',
                                 'id,vernacularName,language,countryCode,source,created\n'
                                 '1,Other local name,en,AU,Checklist,2021\n'
                                 '1,California Ground Squirrel,en,US,Checklist,2023\n'
                                 '1,California ground squirrel,en,,Checklist,2021\n'
                                 '1,Graydigger,en,,,2021\n'
                                 '2,Steller’s Jay,en,,Checklist,2021\n'
                                 '3,Squirrel,en,,Checklist,2021\n')
            self.assertEqual(add_common_names({'1': squirrel, '2': jay, '3': alias}, taxonomy), '2026-12-01')
        self.assertEqual(squirrel['name'], 'California Ground Squirrel')
        self.assertEqual(squirrel['aliases'], ['Graydigger'])
        self.assertEqual(species_terms(squirrel), ['california ground squirrel', 'graydigger', 'otospermophilus beecheyi'])
        self.assertEqual(jay['name'], 'My curated jay')
        self.assertEqual(jay['aliases'], ['Mountain jay', 'Steller’s Jay'])
        self.assertEqual(alias['aliases'], [])

    def test_archive_preserves_exact_species_posting_bytes(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            before = build(root / "original")
            after = bundle(before, root / "bundled")
            old = json.loads((before / "index.json").read_bytes())["postings"]["s-1"][0]
            new = json.loads((after / "index.json").read_bytes())["postings"]["s-1"][0]
            start, size = new["range"]
            self.assertEqual(new["bounds"], old["bounds"])
            self.assertEqual(gzip.decompress((after / new["path"]).read_bytes()[start:start + size]),
                             (before / old["path"]).read_bytes())

    def test_archive_removes_individual_links_from_legacy_postings(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            report = dict(reference='https://example.org/observation/1?q="test"', recent='2026-11')
            (root / 'posts-0.json').write_bytes(encode({'1': [report]}))
            postings = {'1': [{'path': 'posts-0.json'}]}
            pack_postings(root, root, postings)
            piece = postings['1'][0]
            self.assertEqual(json.loads(gzip.decompress((root / piece['path']).read_bytes())),
                             {'1': [dict(reference=None, recent='2026-11')]})

    def test_small_species_share_bounded_postings_with_independent_bounds(self):
        files = {}

        def put(name, rows):
            files[name] = encode(rows)
            return name

        west = dict(species_id="1", anchor=[-124, 41], bounds=[-124, 41, -123, 42])
        east = dict(species_id="2", anchor=[-115, 33], bounds=[-115, 33, -114, 34])
        many = [dict(west, species_id="3")] * 9
        index = posting_index({"1":[west], "2":[east], "3":many}, put, compact=True)
        name = index["1"][0]["path"]
        self.assertEqual(index["2"], [{"path":name,"bounds":east["bounds"]}])
        self.assertEqual(index["1"][0]["bounds"], west["bounds"])
        self.assertEqual(json.loads(files[name]), {"1":[west], "2":[east]})
        self.assertLessEqual(len(files[name]),16 * 1024)
        self.assertEqual(json.loads(files[index["3"][0]["path"]]), many)

    def test_release(self):
        with tempfile.TemporaryDirectory() as tmp:
            release=build(Path(tmp))
            self.assertEqual(release,build(Path(tmp)))
            meta=json.loads((release/"meta.json").read_bytes())
            expected={"trails":16,"withRecords":15,"withoutRecords":1,"species":12,"visits":540}
            self.assertEqual({k:meta["coverage"][k] for k in expected},expected)
            self.assertEqual(meta["exclusions"],{"privacy":1,"checklist":1,"distance":27})
            for file in release.glob("*.json"):
                for secret in [b'"observer"',b'"lng"',b'"lat"',b'"occurrence"']:
                    self.assertNotIn(secret,file.read_bytes())
            trails=json.loads((release/"trail-0.json").read_bytes())
            index = json.loads((release/"index.json").read_bytes())
            self.assertEqual(index["credits"], {})
            for trail in trails.values():
                self.assertTrue(trail["sources"])
                self.assertTrue(all(key.startswith(("osm-", "usgs-")) for key in trail["sources"]))
                self.assertTrue(all(row["reference"] is None for row in trail["rows"]))
            self.assertIn("Emerald Bay Trail", trails["t-10"]["aliases"])
            self.assertEqual(trails["t-10"]["sources"], ["osm-w-252387786"])
            self.assertEqual(len(trails["t-0"]["lines"]), 4)
            for tid in ("t-5","t-6"):
                self.assertEqual(trails[tid]["name"],"Ridge Trail")
                quail=next(r for r in trails[tid]["rows"] if r["species_id"]=="s-1")
                self.assertEqual((quail["k"],quail["n"]),(30,36))
            self.assertEqual(trails["t-15"]["rows"],[])
            area = ','.join(str(int((coordinate * 20 + .5) // 1)) for coordinate in trails["t-15"]["anchor"])
            nearby = json.loads((release/index["nearby"][area]).read_bytes())[area]
            self.assertEqual([(row["species_id"], row["k"], row["n"]) for row in nearby],
                             [("s-0", 26, 27), ("s-10", 1, 27)])
            self.assertGreaterEqual(nearby[0]["base"], RULES["thresholds"][0])
            self.assertLess(nearby[1]["base"], RULES["thresholds"][0])

    def test_nearby_deduplicates_visits_across_cells_and_excludes_hidden_locations(self):
        _, taxa, observations = sample()
        trail = dict(id="test", region="test", anchor=[-120, 37],
                     geom=LineString([project(-120.002, 37), project(-119.998, 37)]))
        first = dict(observations[0], species="s-0", lng=-120.001, lat=37.02)
        records = [first, dict(first, occurrence="second-photo", lng=-119.999),
                   dict(first, occurrence="hidden", species="s-10", generalized=True),
                   dict(first, occurrence="on-route", species="s-10", lng=-120, lat=37)]
        nearby = {}
        aggregate([trail], taxa, records, datetime.fromisoformat("2026-12-01T00:00:00Z"), nearby=nearby)
        rows = nearby["-2400,740"]
        self.assertEqual([(row["species_id"], row["k"], row["n"]) for row in rows], [("s-0", 1, 1)])
        self.assertEqual([row["species_id"] for row in trail["rows"]], ["s-10"])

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
        coverage,_=aggregate(trails,taxa,records,cutoff)
        self.assertEqual(coverage["visits"],3)
        row=trails[0]["rows"][0]
        self.assertEqual((row["k"],row["n"]),(2,2))

    def test_components_registry_and_ratings(self):
        self.assertTrue(walkable(dict(foot="yes",access="private")))
        self.assertFalse(walkable(dict(foot="no",access="yes")))
        lines=[LineString([(0,0),(10,0)]),LineString([(10,0),(40,0)]),LineString([(80,80),(90,90)])]
        ways={f"osm-w-{i}":("Ridge Trail",g,["Other"] if i == 0 else []) for i,g in enumerate(lines)}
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
