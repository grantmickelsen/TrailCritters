import unittest

from tools.overture.context import (
    approved_links, choose, osm_ids, public, resolve, road_surface, spaces, surface, toilet,
)


def area(name, kind, size, share=1, aka=()):
    return dict(name=name, aka=list(aka), **{'class': kind}, area=size, share=share)


class OvertureContextTest(unittest.TestCase):
    def test_current_osm_name_wins_and_every_other_name_stays_searchable(self):
        tags = {'name': 'John Wayne National Forest', 'official_name': 'John Wayne National Forest',
                'old_name': 'San Bernardino National Forest'}
        self.assertEqual(resolve('San Bernardino National Forest', tags),
                         ('John Wayne National Forest', ['San Bernardino National Forest']))
        # A reviewed override keeps the current name as an alias.
        self.assertEqual(resolve('San Bernardino National Forest', tags, 'Forest X')[1],
                         ['John Wayne National Forest', 'San Bernardino National Forest'])
        self.assertEqual(resolve('Point Reyes National Seashore', {}), ('Point Reyes National Seashore', []))
        self.assertEqual(resolve('A', {'name': 'B', 'alt_name': 'C;D;b'})[1], ['A', 'C', 'D'])

    def test_area_choice_prefers_the_land_manager_and_keeps_named_release_labels(self):
        park = area('Yosemite National Park', 'national_park', 3e9)
        wild = area('Yosemite Wilderness', 'wilderness_area', 2.8e9)
        forest = area('Stanislaus National Forest', 'forest', 4e9, share=0.6)
        self.assertEqual(choose('Mariposa County', [forest, wild, park]), park)
        self.assertEqual(choose('', [forest, wild]), wild)
        self.assertIsNone(choose('', [area('Tiny Park', 'park', 1, share=0.2)]))
        renamed = area('John Wayne National Forest', 'forest', 3e9, aka=['San Bernardino National Forest'])
        self.assertEqual(choose('San Bernardino National Forest', [renamed]), renamed)
        # A release label that names a park this trail is not in shows no area.
        self.assertIsNone(choose('Griffith Park', [renamed]))

    def test_lot_surface_comes_from_its_own_tag_or_one_agreeing_road(self):
        self.assertEqual(surface('asphalt'), 'paved')
        self.assertEqual(surface(' Compacted '), 'gravel')
        self.assertEqual(surface('dirt'), 'dirt')
        self.assertIsNone(surface('yes'))
        self.assertIsNone(surface(None))
        self.assertEqual(road_surface(['paved', 'asphalt']), 'paved')
        # A road that changes surface along its length decides nothing.
        self.assertIsNone(road_surface(['paved', 'gravel']))
        self.assertIsNone(road_surface([]))

    def test_spaces_and_toilets(self):
        self.assertEqual(spaces('24', 900), [24, 24])
        self.assertEqual(spaces('lots', 900), [20, 41])
        self.assertEqual(spaces(None, 990), [22, 45])
        self.assertIsNone(spaces(None, 30))
        self.assertIsNone(spaces('0', None))
        self.assertEqual(toilet('pitlatrine', None, 40), 'outhouse')
        self.assertEqual(toilet('flush', None, 4), 'restroom')
        self.assertEqual(toilet(None, 'yes', None), 'portable')
        self.assertEqual(toilet(None, None, 35), 'restroom')
        self.assertEqual(toilet(None, None, float('nan')), 'outhouse')

    def test_access_and_osm_ids(self):
        self.assertTrue(public(None))
        self.assertTrue(public('yes'))
        self.assertFalse(public('Private'))
        self.assertFalse(public('customers'))
        self.assertEqual(osm_ids(['r2788312@64', 'w1@2', 'n5@1', None]), [('relation', 2788312), ('way', 1)])
        self.assertEqual(osm_ids(None), [])

    def test_only_reviewed_https_links_reach_the_app(self):
        rows = [dict(area='A', candidate_url='https://www.nps.gov/yose/', approved='yes'),
                dict(area='B', candidate_url='https://www.nps.gov/seki', approved='https://www.fs.usda.gov/sequoia'),
                dict(area='C', candidate_url='https://zoo.example/', approved=''),
                dict(area='D', candidate_url='https://zoo.example/', approved='no'),
                dict(area='E', candidate_url='www.nps.gov/lavo/', approved='yes'),
                dict(area='F', candidate_url='http://insecure.example/', approved='http://insecure.example/')]
        self.assertEqual(approved_links(rows), {'A': 'https://www.nps.gov/yose/',
                                                'B': 'https://www.fs.usda.gov/sequoia',
                                                'E': 'https://www.nps.gov/lavo/'})


if __name__ == '__main__':
    unittest.main()
