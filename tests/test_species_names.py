from collections import Counter
import unittest

from pipeline.common_names import name_key
from tools.species_names import corrections, is_mushroom

TAXA = {
    '1': ('Cervus canadensis', 'species', '9'),
    '2': ('Cervus canadensis nannodes', 'subspecies', '1'),
    '3': ('Cervus elaphus', 'species', '9'),
    '10': ('Setophaga coronata', 'species', '9'),
    '11': ('Setophaga coronata auduboni', 'subspecies', '10'),
    '20': ('Mutarda nigra', 'species', '9'),
    '30': ('Canis familiaris', 'species', '9'),
    '31': ('Canis lupus', 'species', '9'),
    '40': ('Trametes versicolor', 'species', '9'),
    '41': ('Usnea intermedia', 'species', '9'),
    '42': ('Gliophorus minutulus', 'species', '9'),
}
NAMES = {'1': ['Elk'], '2': ['Tule Elk'], '11': ["Yellow-rumped Warbler (Audubon's)"], '20': ['Black Mustard'],
         '30': ['Domestic Dog'], '31': ['Gray Wolf'], '40': ['Turkeytail', 'Many-zoned Polypore'], '41': ['Western Bushy Beard']}


def row(name, country='', source='', created='2020-01-01', language='en'):
    return dict(vernacularName=name, countryCode=country, source=source, created=created, language=language)


class SpeciesNamesTest(unittest.TestCase):
    def test_names_ranks_us_and_checklist_names_first(self):
        user = 'https://www.inaturalist.org/taxon_names/5'
        rows = [row('Wapiti', '', 'Some checklist'), row('Elk', 'US,CA', user), row('Red Deer', 'GB'),
                row('Elk (checklist)', 'US', 'AOS', '2024-01-01'), row('Ciervo', 'US', language='es')]
        keys = sorted(k for k in (name_key(r, i) for i, r in enumerate(rows)) if k)
        self.assertEqual([k[-1] for k in keys], ['Elk (checklist)', 'Elk', 'Wapiti'])

    def test_follows_the_taxon_observers_chose(self):
        release = {'100': dict(name='Red Deer', scientific='Cervus elaphus', group='Mammals')}
        out = corrections(release, {'100': Counter({'2': 6, '1': 4})}, TAXA, NAMES)
        self.assertEqual(out['100']['name'], 'Elk')
        self.assertEqual(out['100']['scientific'], 'Cervus canadensis')
        self.assertEqual(out['100']['aliases'], ['Red Deer', 'Cervus elaphus', 'Tule Elk'])

    def test_keeps_release_names_without_agreement(self):
        release = {'100': dict(name='Gray Wolf', scientific='Canis lupus', group='Mammals')}
        self.assertEqual(corrections(release, {'100': Counter({'30': 6, '31': 4})}, TAXA, NAMES), {})

    def test_split_species_keep_their_scientific_name(self):
        release = {'200': dict(name='Yellow-rumped Warbler', scientific='Setophaga coronata', group='Birds'),
                   '201': dict(name='Setophaga auduboni', scientific='Setophaga auduboni', group='Birds')}
        out = corrections(release, {'200': Counter({'10': 5}), '201': Counter({'11': 9, '10': 1})}, TAXA, NAMES)
        self.assertEqual(list(out), ['201'])
        self.assertEqual(out['201']['scientific'], 'Setophaga auduboni')
        self.assertEqual(out['201']['name'], "Yellow-rumped Warbler (Audubon's)")

    def test_plants_take_only_the_scientific_name(self):
        release = {'300': dict(name='Brassica nigra', scientific='Brassica nigra', group='Plants')}
        out = corrections(release, {'300': Counter({'20': 3})}, TAXA, NAMES)
        self.assertEqual((out['300']['name'], out['300']['scientific']), ('Mutarda nigra', 'Mutarda nigra'))

    def test_mushrooms_get_a_group_and_english_names(self):
        release = {sid: dict(name=name, scientific=name, group='Fungi') for sid, name in
                   [('400', 'Trametes versicolor'), ('401', 'Usnea intermedia'), ('402', 'Gliophorus minutulus')]}
        seen = {'400': Counter({'40': 5}), '401': Counter({'41': 5}), '402': Counter({'42': 5})}
        mushrooms = {'trametes versicolor': '40', 'gliophorus minutulus': '42'}
        override = dict(id='400', name='Turkey Tail', scientific='', note='Usual spelling.')
        out = corrections(release, seen, TAXA, NAMES, [override], mushrooms)
        self.assertEqual(list(out), ['400', '402'])
        self.assertEqual((out['400']['name'], out['400']['group']), ('Turkey Tail', 'Mushrooms'))
        self.assertEqual(out['400']['aliases'], ['Trametes versicolor', 'Turkeytail', 'Many-zoned Polypore'][1:])
        self.assertEqual((out['402']['name'], out['402']['group']), ('Gliophorus minutulus', 'Mushrooms'))

    def test_lichens_rusts_and_mildews_are_not_mushrooms(self):
        def taxon(name, class_, order='', family='', genus='', kingdom='Fungi'):
            return {'kingdom': kingdom, 'class': class_, 'order': order, 'family': family, 'genus': genus,
                    'scientificName': name}
        self.assertTrue(is_mushroom(taxon('Boletus edulis', 'Agaricomycetes')))
        self.assertTrue(is_mushroom(taxon('Morchella snyderi', 'Pezizomycetes')))
        self.assertTrue(is_mushroom(taxon('Xylaria hypoxylon', 'Sordariomycetes', family='Xylariaceae')))
        self.assertFalse(is_mushroom(taxon('Usnea intermedia', 'Lecanoromycetes')))
        self.assertFalse(is_mushroom(taxon('Puccinia evadens', 'Pucciniomycetes')))
        self.assertFalse(is_mushroom(taxon('Erysiphe platani', 'Leotiomycetes', family='Erysiphaceae')))
        self.assertFalse(is_mushroom(taxon('Tremella parmeliarum', 'Tremellomycetes', 'Tremellales')))

    def test_overrides_win(self):
        release = {'100': dict(name='Gray Wolf', scientific='Canis lupus', group='Mammals')}
        override = dict(id='100', name='Dog or Gray Wolf', scientific='', note='Mostly dogs.')
        out = corrections(release, {'100': Counter({'30': 6, '31': 4})}, TAXA, NAMES, [override])
        self.assertEqual(out['100']['name'], 'Dog or Gray Wolf')
        self.assertEqual(out['100']['scientific'], 'Canis lupus')
        self.assertEqual(out['100']['aliases'], ['Gray Wolf'])


if __name__ == '__main__':
    unittest.main()
