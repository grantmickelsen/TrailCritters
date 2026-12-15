"""Match English animal names from an iNaturalist taxonomy snapshot."""
import csv
from collections import defaultdict
from datetime import date
import io
import xml.etree.ElementTree as ET
from zipfile import ZipFile

from .geometry import fold


INPUT = 'inaturalist-taxonomy.dwca.zip'
SOURCE = 'iNaturalist Taxonomy'
CLASSES = {
    'Mammals': frozenset(['Mammalia']),
    'Birds': frozenset(['Aves']),
    'Reptiles': frozenset(['Reptilia', 'Squamata', 'Testudines', 'Crocodylia', 'Crocodilia', 'Rhynchocephalia']),
    'Amphibians': frozenset(['Amphibia']),
    'Insects': frozenset(['Insecta']),
}


def name_key(row, order):
    """Rank an English name: US names first, then checklist-sourced ones, then the oldest, else None.

    Country codes can list several countries, such as "US,CA" for Elk, and the
    archive has no preferred-name flag. Names typed by iNaturalist users carry a
    taxon_names source and rank below names from published checklists.
    """
    codes = {code.strip().upper() for code in row['countryCode'].split(',') if code.strip()}
    if row['language'] != 'en' or (codes and 'US' not in codes):
        return None
    name = ' '.join(row['vernacularName'].split())
    if not fold(name):
        return None
    source = row['source']
    checklist = bool(source) and 'inaturalist.org/taxon_names' not in source
    return ('US' not in codes, not checklist, row['created'], order, name)


def add_common_names(taxa, archive):
    """Enrich exact, unambiguous species matches while retaining curated names."""
    animals = {s['scientific'].casefold() for s in taxa.values() if s['group'] in CLASSES}
    matches = defaultdict(list)
    names = defaultdict(list)
    with ZipFile(archive) as snapshot:
        published = date.fromisoformat(ET.fromstring(snapshot.read('eml.xml')).findtext('.//{*}pubDate'))
        with snapshot.open('taxa.csv') as entry:
            for row in csv.DictReader(io.TextIOWrapper(entry, encoding='utf-8-sig', newline='')):
                scientific = row['scientificName'].casefold()
                if row['taxonRank'] == 'species' and row['kingdom'] == 'Animalia' and scientific in animals:
                    matches[scientific].append((row['id'], row['class']))
        ids = {identifier for records in matches.values() for identifier, _ in records}
        with snapshot.open('VernacularNames-english.csv') as entry:
            for order, row in enumerate(csv.DictReader(io.TextIOWrapper(entry, encoding='utf-8-sig', newline=''))):
                key = row['id'] in ids and name_key(row, order)
                if key:
                    names[row['id']].append(key)

    for species in taxa.values():
        scientific, group = species['scientific'], species['group']
        candidates = [identifier for identifier, taxon_class in matches.get(scientific.casefold(), [])
                      if taxon_class in CLASSES.get(group, ())]
        if len(candidates) != 1 or not names[candidates[0]]:
            continue
        listed = [key[-1] for key in sorted(names[candidates[0]])]
        if species['name'] == scientific:
            species['name'] = listed[0]
        seen = {fold(species['name']), fold(scientific)}
        aliases = []
        for name in [*species['aliases'], *listed]:
            term = fold(name)
            if term not in seen:
                aliases.append(name)
                seen.add(term)
        species['aliases'] = aliases
    return published.isoformat()
