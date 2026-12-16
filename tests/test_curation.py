import unittest
from types import SimpleNamespace

from shapely.geometry import LineString, box

from pipeline.curation import (
    BRIDGE, MIN_LENGTH, NETWORK_MIN_LENGTH, Network, join, meaningful, motor_road, name_words, route_is_road,
    similar, trail_way, trim, usgs_trail,
)
from pipeline.geometry import catalog, project, read_osm, unproject


def row(identity, name, *points, **extra):
    line = LineString(points)
    return dict(id=identity, name=name, members={identity: line.length}, geom=line, aliases=[], **extra)


def feature(name, *points, trailtype="Terra Trail", hikerpedes="Y"):
    return SimpleNamespace(name=name, geometry=LineString(points), trailtype=trailtype, hikerpedes=hikerpedes)


class RoadTagsTest(unittest.TestCase):
    def test_roads_open_to_vehicles_are_roads_and_gated_fire_roads_are_not(self):
        self.assertTrue(motor_road({"highway": "residential"}))
        self.assertTrue(motor_road({"highway": "service", "service": "driveway", "access": "private"}))
        self.assertTrue(motor_road({"highway": "unclassified", "name": "Isthmus Road", "motor_vehicle": "yes"}))
        self.assertTrue(motor_road({"highway": "track", "motor_vehicle": "designated", "ohv": "yes"}))
        # Sycamore Canyon Fire Road, Point Mugu: paved, gated, open to hikers.
        self.assertFalse(motor_road({"highway": "unclassified", "motor_vehicle": "private", "foot": "yes"}))
        self.assertFalse(motor_road({"highway": "track", "motor_vehicle": "official", "foot": "yes"}))
        self.assertFalse(motor_road({"highway": "track"}))
        self.assertFalse(motor_road({"highway": "path", "motorcycle": "yes"}))

    def test_sidewalks_and_open_tracks_cannot_stand_alone(self):
        self.assertTrue(trail_way({"highway": "path"}))
        self.assertTrue(trail_way({"highway": "footway"}))
        self.assertTrue(trail_way({"highway": "track", "foot": "designated", "motor_vehicle": "no"}))
        self.assertFalse(trail_way({"highway": "footway", "footway": "sidewalk"}))
        self.assertFalse(trail_way({"highway": "footway", "footway": "crossing"}))
        self.assertFalse(trail_way({"highway": "footway", "area": "yes"}))
        self.assertFalse(trail_way({"highway": "track", "foot": "designated", "motor_vehicle": "yes"}))
        self.assertFalse(trail_way({"highway": "residential"}))

    def test_placeholder_and_code_names_are_not_trail_names(self):
        for name in ("Mist Trail", "Old Railroad Grade", "Rocky Ridge Fire Road", "PCT", "Bridalveil Fall Trail",
                     "John Wayne National Forest Loop", "Nature Trail", "16049 Temblor Ridge"):
            self.assertTrue(meaningful(name), name)
        for name in ("Bike Path", "4479D", "Unnamed Street", "Unnamed San Onofre Sb Trail", "Standby Queue",
                     "C St.", "6th St.", "Lh4011b", "Fire Road", "Residence 13 Driveway", "Sidewalk", "", None):
            self.assertFalse(meaningful(name), name)


class NetworkTest(unittest.TestCase):
    def setUp(self):
        roads = [LineString([(0, 0), (1000, 0)]), LineString([(0, 500), (1000, 500)])]
        paths = [LineString([(200, 495), (400, 495)]), LineString([(0, 1000), (300, 1000)])]
        self.network = Network(roads, ["Main Street", "Canyon Road"], paths)

    def test_features_on_roads_are_roads(self):
        self.assertTrue(self.network.road(LineString([(100, 3), (900, 3)])))
        self.assertFalse(self.network.road(LineString([(100, 60), (900, 60)])))
        # Crossing a road is not running along it.
        self.assertFalse(self.network.road(LineString([(500, -300), (500, 300)])))
        # A mapped path beside the road keeps the trail.
        self.assertFalse(self.network.road(LineString([(200, 496), (400, 496)])))

    def test_paths_named_for_the_street_beside_them_are_sidewalks(self):
        sidewalk = LineString([(100, 8), (900, 8)])
        self.assertTrue(self.network.street("Main St", sidewalk))
        self.assertFalse(self.network.street("Main Street", LineString([(100, 200), (900, 200)])))
        self.assertFalse(self.network.street("Ridge Trail", sidewalk))
        roads = Network([LineString([(0, 0), (1000, 0)])], ["Pioneer Trail"], [LineString([(0, 900), (1, 900)])])
        self.assertFalse(roads.street("Pioneer Trail", sidewalk))

    def test_usgs_features_need_land_trails_for_hikers_with_names(self):
        self.assertTrue(usgs_trail(feature("Ridge Trail", (100, 200), (900, 200)), self.network))
        self.assertTrue(usgs_trail(feature("Ridge Trail", (100, 200), (900, 200), hikerpedes="Yes")))
        self.assertTrue(usgs_trail(feature("Ridge Trail", (100, 200), (900, 200), hikerpedes=float("nan"))))
        self.assertFalse(usgs_trail(feature("Ridge Trail", (100, 200), (900, 200), hikerpedes="N")))
        self.assertFalse(usgs_trail(feature("Echo Lakes Ski Trail", (100, 200), (900, 200), trailtype="Snow Trail")))
        self.assertFalse(usgs_trail(feature("Coronado Ferry", (100, 200), (900, 200), trailtype="Water Trail")))
        self.assertFalse(usgs_trail(feature("Canyon Road", (100, 502), (900, 502)), self.network))
        self.assertFalse(usgs_trail(feature("Main Street", (100, 12), (900, 12)), self.network))
        self.assertFalse(usgs_trail(feature("4479D", (100, 200), (900, 200)), self.network))

    def test_signed_routes_along_roads_are_road_walks(self):
        lengths = {"a": 600, "b": 400}
        self.assertTrue(route_is_road(lengths, {"a": True}))
        self.assertFalse(route_is_road(lengths, {"b": True}))
        self.assertFalse(route_is_road({}, {}))


class JoinTest(unittest.TestCase):
    def test_touching_pieces_with_one_name_join_and_redirect(self):
        rows = [row("usgs-a", "Huckleberry Trail", (0, 0), (300, 0)),
                row("usgs-b", "Huckleberry Trail", (300, 0), (300, 400)),
                row("usgs-c", "Ridge Trail", (300, 400), (700, 400)),
                row("usgs-d", "Huckleberry Trail", (2000, 0), (2600, 0))]
        joined = {r["id"]: r for r in join(rows)}
        self.assertEqual(set(joined), {"usgs-b", "usgs-c", "usgs-d"})
        self.assertEqual(joined["usgs-b"]["geom"].length, 700)
        self.assertEqual(joined["usgs-b"]["geom"].geom_type, "LineString")
        self.assertEqual(set(joined["usgs-b"]["members"]), {"usgs-a", "usgs-b"})
        self.assertEqual(joined["usgs-b"]["fragments"], {"usgs-a", "usgs-b"})
        self.assertNotIn("fragments", joined["usgs-d"])

    def test_a_gap_joins_only_where_a_mapped_way_bridges_it(self):
        rows = [row("osm-w-1", "Canyon Trail", (0, 0), (300, 0)),
                row("osm-w-2", "Canyon Trail", (330, 0), (700, 0)),
                row("osm-w-3", "Lake Trail", (0, 100), (300, 100)),
                row("osm-w-4", "Lake Trail", (330, 100), (700, 100))]
        crossing = Network([LineString([(290, 0), (340, 0)])], ["Canyon Road"], [LineString([(0, 900), (1, 900)])])
        names = sorted((r["name"], round(r["geom"].length)) for r in join(rows, crossing))
        self.assertEqual(names, [("Canyon Trail", 670), ("Lake Trail", 300), ("Lake Trail", 370)])
        far = [row("osm-w-1", "Canyon Trail", (0, 0), (300, 0)),
               row("osm-w-2", "Canyon Trail", (300 + BRIDGE + 10, 0), (700, 0))]
        wide = Network([LineString([(0, 0), (1000, 0)])], [""], [LineString([(0, 900), (1, 900)])])
        self.assertEqual(len(join(far, wide)), 2)

    def test_parallel_duplicates_add_sources_but_not_a_second_line(self):
        rows = [row("osm-w-1", "Bay Trail", (0, 0), (1000, 0)),
                row("usgs-x", "Bay Trail", (100, 12), (600, 12)),
                row("usgs-y", "Bay Trail", (-50, -15), (1400, -15))]
        joined, = join(rows)
        self.assertEqual(set(joined["members"]), {"osm-w-1", "usgs-x", "usgs-y"})
        self.assertEqual(joined["id"], "usgs-y")
        self.assertEqual(joined["geom"].length, 1450)

    def test_signed_routes_and_reviewed_assemblies_keep_their_geometry(self):
        rows = [row("osm-r-6451906", "Mist Trail", (0, 0), (2000, 0)),
                row("osm-w-1", "Mist Trail", (2000, 0), (2100, 0)),
                row("usgs-0022", "Tulare Basin Explorer Trail", (0, 50), (500, 50), reviewed=True),
                row("usgs-1", "Tulare Basin Explorer Trail", (500, 50), (900, 50))]
        joined = {r["id"]: r for r in join(rows)}
        self.assertEqual(set(joined), {"osm-r-6451906", "osm-w-1", "usgs-0022", "usgs-1"})
        self.assertEqual(joined["osm-r-6451906"]["geom"].length, 2000)

    def test_a_copy_along_a_signed_route_folds_into_it(self):
        rows = [row("osm-r-6451906", "Mist Trail", (0, 0), (2000, 0)),
                row("usgs-mist", "MIST TRAIL", (400, 12), (1400, 12)),
                row("usgs-spur", "Mist Trail", (2000, 300), (2600, 300)),
                row("usgs-other", "Ridge Trail", (400, 5), (1400, 5))]
        joined = {r["id"]: r for r in join(rows)}
        self.assertEqual(set(joined), {"osm-r-6451906", "usgs-spur", "usgs-other"})
        self.assertEqual(set(joined["osm-r-6451906"]["members"]), {"osm-r-6451906", "usgs-mist"})
        self.assertEqual(joined["osm-r-6451906"]["geom"].length, 2000)
        self.assertNotIn("fragments", joined["osm-r-6451906"])

    def test_a_park_network_under_one_name_splits_into_end_to_end_runs(self):
        rows = [row("usgs-e", "Mission Trails", (0, 0), (800, 0)),
                row("usgs-w", "Mission Trails", (0, 0), (-800, 0)),
                row("usgs-n", "Mission Trails", (0, 0), (0, 800)),
                row("usgs-s1", "Mission Trails", (0, 0), (0, -800)),
                row("usgs-s2", "Mission Trails", (0, -800), (0, -1600)),
                row("usgs-spur", "Mission Trails", (0, 0), (300, 300)),
                row("osm-w-copy", "Mission Trails", (0, -805), (0, -1590))]
        kept = sorted((round(r["geom"].length), sorted(r["members"])) for r in trim(join(rows)))
        self.assertEqual(kept, [(800, ["usgs-e"]), (800, ["usgs-n"]), (800, ["usgs-w"]),
                                (1600, ["osm-w-copy", "usgs-s1", "usgs-s2"])])
        self.assertLess(NETWORK_MIN_LENGTH, 800)

    def test_a_trail_with_a_spur_stays_one_entry(self):
        rows = [row("osm-w-1", "Lake Trail", (0, 0), (800, 0)),
                row("osm-w-2", "Lake Trail", (800, 0), (1600, 0)),
                row("osm-w-3", "Lake Trail", (800, 0), (800, 400))]
        joined, = trim(join(rows))
        self.assertEqual(round(joined["geom"].length), 2000)

    def test_similar_names_compare_their_distinctive_words(self):
        self.assertEqual(name_words("NST - Pacific Crest"), {"pacific", "crest"})
        self.assertEqual(name_words("PCT - California Section B"), {"pacific", "crest", "california", "b"})
        self.assertTrue(similar(name_words("Bay Trail"), name_words("San Francisco Bay Trail")))
        self.assertFalse(similar(name_words("John Muir Trail"), name_words("Pacific Crest Trail")))
        self.assertFalse(similar(name_words("Skyline Trail"), name_words("Bay Area Ridge Trail")))
        self.assertFalse(similar(name_words("16049"), name_words("16049: Temblor Ridge")))

    def test_similarly_named_copies_fold_into_the_route_or_longer_entry_they_follow(self):
        rows = [row("osm-r-1246901", "PCT - California Section B", (0, 0), (20000, 0)),
                row("usgs-nst", "NST - Pacific Crest", (100, 60), (15000, 60)),
                row("osm-r-1244828", "John Muir Trail", (0, 5), (9000, 5)),
                row("usgs-jmt", "John Muir Trail", (9000, 5), (12000, 5), reviewed=True),
                row("osm-w-sf", "San Francisco Bay Trail", (0, 5000), (5000, 5000)),
                row("usgs-bay", "Bay Trail", (1000, 5010), (3000, 5010)),
                row("osm-w-ridge", "Bay Area Ridge Trail", (0, 9000), (5000, 9000)),
                row("usgs-skyline", "Skyline Trail", (1000, 9010), (3000, 9010)),
                row("usgs-far", "Bay Trail", (1000, 5300), (3000, 5300))]
        joined = {r["id"]: r for r in join(rows)}
        self.assertEqual(set(joined), {"osm-r-1246901", "osm-r-1244828", "usgs-jmt", "osm-w-sf", "osm-w-ridge",
                                       "usgs-skyline", "usgs-far"})
        self.assertIn("usgs-nst", joined["osm-r-1246901"]["members"])
        self.assertEqual(joined["osm-r-1246901"]["aliases"], ["NST - Pacific Crest"])
        self.assertEqual(joined["osm-r-1246901"]["geom"].length, 20000)
        self.assertIn("usgs-bay", joined["osm-w-sf"]["members"])
        self.assertEqual(joined["osm-w-sf"]["aliases"], ["Bay Trail"])

    def test_stubs_that_join_nothing_are_dropped(self):
        rows = [row("osm-r-6451906", "Mist Trail", (0, 0), (2000, 0)),
                row("usgs-a", "Vista Spur", (0, 10), (MIN_LENGTH - 20, 10)),
                row("usgs-b", "Bluff Trail", (0, 100), (60, 100)), row("usgs-c", "Bluff Trail", (60, 100), (160, 100)),
                row("usgs-0022", "Reviewed", (0, 200), (10, 200), reviewed=True)]
        kept = sorted(r["name"] for r in trim(join(rows)))
        self.assertEqual(kept, ["Bluff Trail", "Mist Trail", "Reviewed"])


def element(identity, tags, **fields):
    return SimpleNamespace(id=identity, tags=tags, **fields)


class ReaderTest(unittest.TestCase):
    def test_reader_applies_the_trail_rules(self):
        base = project(-119.55, 37.73)

        def way(identity, start, end, **tags):
            nodes = [SimpleNamespace(ref=identity * 10 + i, location=SimpleNamespace(valid=lambda: True),
                                     **dict(zip(("lon", "lat"), unproject(base[0] + x, base[1] + y))))
                     for i, (x, y) in enumerate((start, end))]
            return element(identity, tags, nodes=nodes)

        ways = [
            way(1, (0, 0), (500, 0), highway="path", name="Mist Trail"),
            way(2, (0, 1000), (2000, 1000), highway="footway", footway="sidewalk", name="Main Street"),
            way(3, (0, 1008), (2000, 1008), highway="residential", name="Main Street"),
            way(4, (0, 1012), (2000, 1012), highway="footway", name="Main St"),
            way(5, (0, 2000), (900, 2000), highway="track", foot="designated", motor_vehicle="no",
                name="Ridge Fire Road"),
            way(6, (0, 3000), (900, 3000), highway="track", foot="designated", motor_vehicle="yes", name="Jeep Road"),
            way(7, (0, 4000), (900, 4000), highway="path", name="Bike Path"),
        ]
        member = lambda ref: SimpleNamespace(type="w", ref=ref)
        relations = [element(1, {"type": "route", "route": "hiking", "name": "Mist Trail"}, members=[member(1)]),
                     element(2, {"type": "route", "route": "hiking", "name": "Town Walk"},
                             members=[member(3), member(1)])]
        ways_, routes, _, network = read_osm(relations, ways)
        named = {key: name for key, (name, _, _) in ways_.items() if name}
        self.assertEqual(named, {"osm-w-1": "Mist Trail", "osm-w-5": "Ridge Fire Road"})
        self.assertEqual([r[0] for r in routes], ["osm-r-1"])
        rows = catalog(ways_, routes, [], box(*base, base[0] + 3000, base[1] + 5000).buffer(10))
        self.assertEqual({r["name"] for r in trim(join(rows, network))}, {"Mist Trail", "Ridge Fire Road"})


if __name__ == "__main__":
    unittest.main()
