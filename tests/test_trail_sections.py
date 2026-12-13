from datetime import date
import unittest

from shapely.geometry import LineString, Point

from pipeline.trail_sections import JMT, MIST, SectionEvidence


class TrailSectionsTest(unittest.TestCase):
    def test_shared_visits_count_once_and_uncertain_fork_is_suppressed(self):
        shared = LineString([(0, 0), (1200, 0)])
        mist = LineString([(1200, 0), (2400, 0)])
        jmt = LineString([(1200, 0), (1800, -600), (2400, 0), (3000, 0)])
        trails = [
            dict(id=MIST, geom=LineString([*shared.coords, mist.coords[-1]]), members={'osm-w-1': 1200, 'osm-w-2': 1200}),
            dict(id=JMT, geom=LineString([*shared.coords, *jmt.coords[1:]]), members={'osm-w-1': 1200, 'osm-w-3': 2200}),
        ]
        totals = SectionEvidence(trails, {1: shared, 2: mist, 3: jmt})
        for i in range(30):
            visit = i, date(2026, 2, 1)
            sid = '100' if i < 10 else '200' if i < 19 else str(1000+i)
            for tid in (MIST, JMT):
                totals.record(tid, sid, 'Mammals', visit, Point(600, 1), 10)
            totals.record(MIST, '200', 'Mammals', visit, Point(1190, 0), 25)
        output = totals.output()
        self.assertEqual(output[MIST], output[JMT])
        section, = output[MIST]
        self.assertEqual(section['label'], 'Shared approach')
        self.assertEqual(section['reports'], {'100': [10, 30]})
        self.assertEqual(set(section), {'label', 'lines', 'reports'})

    def test_uncovered_and_uncertain_intervals_cannot_gain_reports(self):
        trail = dict(id='osm-w-1', geom=LineString([(0, 0), (2000, 0)]), members={'osm-w-1': 2000})
        totals = SectionEvidence([trail], {1: LineString([(0, 0), (1840, 0)])})
        for i in range(30):
            visit = i, date(2026, 2, 1)
            totals.record(trail['id'], '100', 'Mammals', visit, Point(1850, 0), 10)
            totals.record(trail['id'], '100', 'Mammals', visit, Point(999, 0), 10)
        self.assertEqual(totals.output(), {})
