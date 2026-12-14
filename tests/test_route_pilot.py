import unittest
from types import SimpleNamespace

import numpy as np
from shapely import union_all
from shapely.geometry import LineString, box

from pipeline.geometry import catalog, project, reconcile
from pipeline.sources import numbered_trails
from pipeline.route_pilot import (
    JMT, LLAGAS, MAYFAIR_CONNECTOR, MIST, MIST_BYPASS, TULARE, TULARE_DATASET, TULARE_NAME,
    refuge_route, reviewed_connector, yosemite,
)


class RoutePilotTest(unittest.TestCase):
    def test_signed_route_keeps_its_link_when_shared_mileage_moves_to_another_record(self):
        relation = "osm-r-1"
        rows = [
            dict(id=relation, name="Signed Trail", members={"osm-w-1": 50}),
            dict(id="usgs-2", name="Another Trail", members={"usgs-2": 100}),
        ]
        prior = {"active": {
            relation: dict(source=relation, members={"osm-w-1": 50, "usgs-2": 100}, name="Signed Trail"),
            "osm-w-1": dict(source="osm-w-1", members={"osm-w-1": 50}, name="Unnumbered track"),
        }}
        versions = reconcile(rows, prior)
        self.assertEqual(rows[0]["id"], relation)
        self.assertEqual(rows[1]["id"], "usgs-2")
        self.assertEqual(versions["redirects"]["osm-w-1"], relation)

    def test_a_named_trail_keeps_its_link_when_a_shared_route_has_more_matching_mileage(self):
        rows = [
            dict(id="osm-w-1", name="Lands End Trail", members={"osm-w-1": 40}),
            dict(id="osm-r-2", name="Crosstown Trail", members={"osm-w-1": 40, "usgs-1": 100}),
        ]
        prior = {"active": {"osm-w-1": dict(source="osm-w-1", name="Lands End Trail",
                                            members={"osm-w-1": 40, "usgs-1": 100})}}
        reconcile(rows, prior)
        self.assertEqual(rows[0]["id"], "osm-w-1")
        self.assertEqual(rows[1]["id"], "osm-r-2")

    def test_shared_coordinates_do_not_join_separate_osm_nodes_or_different_titles(self):
        a = LineString([(0, 0), (30, 0)])
        b = LineString([(30, 0), (60, 0)])
        ways = {"osm-w-1": ("Ridge Trail", a, []), "osm-w-2": ("Ridge Trail", b, [])}
        rows = catalog(ways, [], [("usgs-1", "Valley Trail", a)], box(-1, -1, 61, 1),
                       nodes={"osm-w-1": (1, 2), "osm-w-2": (3, 4)})
        self.assertEqual({r["id"] for r in rows}, {"osm-w-1", "osm-w-2", "usgs-1"})
        self.assertEqual(rows[0]["aliases"], [])

    def test_numbered_source_route_assembles_connected_fragments_only(self):
        features = [SimpleNamespace(permanenti=str(i), name="Ridge Trail", trailnumbe=number,
                                    sourceda_1="Inventory", geometry=LineString(points))
                    for i, (number, points) in enumerate([
                        ("R20", [(0, 0), (10, 0)]), ("R20", [(10, 0), (20, 0)]),
                        ("R20", [(10, 2), (20, 2)]), ("R21", [(20, 0), (30, 0)]),
                    ])]
        raw = [("usgs-"+r.permanenti, r.name, r.geometry) for r in features]
        rows = catalog({}, [], raw, box(-1, -1, 31, 3), numbered_routes=numbered_trails(features))
        trail = next(row for row in rows if row["id"] == "usgs-0")
        self.assertEqual(trail["geom"].length, 20)
        self.assertEqual(set(trail["members"]), {"usgs-0", "usgs-1"})
        self.assertEqual(len(rows), 3)

    def test_loop_uses_only_the_span_between_exact_source_junctions(self):
        loop = LineString([(20, 20), (20, 35), (23, 35), (23, 20)])
        link = LineString([(12, 20), (20, 20), (23, 20), (30, 20)])
        ways = {LLAGAS: ("Llagas Creek Loop Trail", loop, []),
                MAYFAIR_CONNECTOR: ("Mayfair Ranch Trail", link, [])}
        rows = catalog(ways, [], [], box(0, 0, 50, 50), connectors=reviewed_connector(ways))
        trails = {row["id"]: row for row in rows}
        self.assertTrue(trails[LLAGAS]["geom"].is_ring)
        self.assertEqual(trails[LLAGAS]["members"][MAYFAIR_CONNECTOR], 3)
        self.assertEqual(trails[MAYFAIR_CONNECTOR]["geom"].length, link.length)
        ways[MAYFAIR_CONNECTOR] = ("Mayfair Ranch Trail", LineString([(12, 20.2), (30, 20.2)]), [])
        self.assertFalse(reviewed_connector(ways))

    def test_refuge_features_keep_distinct_parallel_geometry_and_redirect_fragments(self):
        a = LineString([(0, 0), (12, 0)])
        b = LineString([(12, 0), (6, 2), (0, 0)])
        c = LineString([(12, 0), (27, 0)])
        other = LineString([(27, 0), (42, 0)])
        features = [SimpleNamespace(permanenti=key, name=TULARE_NAME, sourceda_1=source,
                                    hikerpedes="Y", geometry=geom)
                    for key, source, geom in [(TULARE[5:], TULARE_DATASET, a), ("parallel", TULARE_DATASET, b),
                                              ("extension", TULARE_DATASET, c), ("other", "different", other)]]
        usgs = [("usgs-"+r.permanenti, r.name, r.geometry) for r in features]
        rows = catalog({}, [], usgs, box(-1, -1, 44, 44), source_routes=refuge_route(features))
        registry = reconcile(rows, {})
        self.assertEqual(len(rows), 2)
        self.assertEqual(rows[0]["geom"].length, a.length + b.length + c.length)
        self.assertEqual(registry["redirects"], {"usgs-parallel": TULARE, "usgs-extension": TULARE})
        self.assertEqual(rows[1]["id"], "usgs-other")
        features[1].geometry = LineString([(2, 0.1), (10, 0.1)])
        self.assertFalse(refuge_route(features))

    def test_yosemite_options_share_one_approach_and_count_its_return(self):
        start = project(-119.5577795, 37.7328208)
        fork = project(-119.5486763, 37.7262238)
        past = project(-119.5373154, 37.7264413)
        end = project(-119.5303823, 37.7261368)
        jmt = LineString([start, fork, project(-119.537, 37.723), end, project(-119.51, 37.73)])
        mist = LineString([start, fork, past, end])
        bypass = LineString([past, project(-119.536, 37.7266), end])
        rows = [dict(id=MIST, geom=union_all([mist, bypass]), members={MIST_BYPASS: bypass.length}),
                dict(id=JMT, geom=jmt, members={})]
        yosemite(rows, {MIST_BYPASS: ("", bypass, [])}, SimpleNamespace(read_many=lambda pts: np.zeros(len(pts))))
        hike = rows[0]["hike"]
        self.assertIs(hike, rows[1]["hike"])
        mist_option, muir_option, loop = hike["options"]
        self.assertEqual(loop["steps"], ["shared", "mist", "-muir", "-shared"])
        self.assertAlmostEqual(mist_option["length_m"] + muir_option["length_m"], loop["length_m"], places=0)
        self.assertEqual(len(loop["profile"]), 96)
        self.assertNotEqual(mist_option["length_m"], muir_option["length_m"])
