from collections import Counter
import unittest

from pipeline.common_names import name_key
from tools.species_names import corrections

TAXA = {
    '1': ('Cervus canadensis', 'species', '9'),
    '2': ('Cervus canadensis nannodes', 'subspecies', '1'),
    '3': ('Cervus elaphus', 'species', '9'),
    '10': ('Setophaga coronata', 'species', '9'),
    '11': ('Setophaga coronata auduboni', 'subspecies', '10'),
    '20': ('Mutarda nigra', 'species', '9'),
    '30': ('Canis familiaris', 'species', '9'),
    '31': ('Canis lupus', 'species', '9'),
}
NAMES = {'1': ['Elk'], '2': ['Tule Elk'], '11': ["Yellow-rumped Warbler (Audubon's)"], '20': ['Black Mustard'],
         '30': ['Domestic Dog'], '31': ['Gray Wolf']}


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

    def test_overrides_win(self):
        release = {'100': dict(name='Gray Wolf', scientific='Canis lupus', group='Mammals')}
        override = dict(id='100', name='Dog or Gray Wolf', scientific='', note='Mostly dogs.')
        out = corrections(release, {'100': Counter({'30': 6, '31': 4})}, TAXA, NAMES, [override])
        self.assertEqual(out['100']['name'], 'Dog or Gray Wolf')
        self.assertEqual(out['100']['scientific'], 'Canis lupus')
        self.assertEqual(out['100']['aliases'], ['Gray Wolf'])


if __name__ == '__main__':
    unittest.main()
