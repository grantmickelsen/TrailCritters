"""Name each release species after the iNaturalist taxon its observers identified.

The wildlife release keys species to the GBIF backbone. Where GBIF lumps or
renames a taxon, the backbone's name can be wrong for California hikers: tule
and Roosevelt elk are filed under Cervus elaphus, "Red Deer"; Brandt's
Cormorant carries "Townsend's Cormorant"; most "Gray Wolf" records are dogs.
Every iNaturalist occurrence still carries the taxon the observer chose, so
this tool compares the two and writes an overlay of corrected names:

    python tools/species_names.py <release dir> <gbif.parquet> <iNaturalist taxonomy DwC-A> \
        --overrides taxonomy/overrides.csv --output taxonomy/<release>.json

The release itself is immutable and hash-verified. The build applies the
overlay to trail guides, search and the featured sighting card, and the app
applies it to species records it reads from the release.

The release files every fungus under one group. The overlay also moves the
mushrooms into a group of their own, apart from lichens, rusts and mildews, and
gives them their English names.
"""
import argparse
import csv
import io
import json
from collections import Counter, defaultdict
from pathlib import Path
from zipfile import ZipFile
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from pipeline.common_names import name_key  # noqa: E402

# A release species takes the iNaturalist species when at least this share of its identifications agree.
AGREEMENT = 0.9
# Subspecies with at least this share lend their English names to search, such as "Tule Elk".
ALIAS_SHARE = 0.05
NAMELESS = {'Plants', 'Fungi'}  # The guide shows scientific names for these groups, mushrooms aside.
# Fungi whose fruiting bodies a hiker would notice: gilled mushrooms, boletes, polypores, corals, puffballs,
# jelly fungi, cups and morels, plus the club-shaped and stromatic kinds of otherwise microscopic classes.
MUSHROOM_CLASSES = {'Agaricomycetes', 'Dacrymycetes', 'Pezizomycetes'}
MUSHROOM_ORDERS = {'Tremellales'}
MUSHROOM_FAMILIES = {'Xylariaceae', 'Hypoxylaceae', 'Geoglossaceae', 'Leotiaceae', 'Cudoniaceae', 'Chlorociboriaceae',
                     'Gelatinodiscaceae', 'Mitrulaceae', 'Ophiocordycipitaceae'}
MUSHROOM_GENERA = {'Bulgaria', 'Hypomyces', 'Cordyceps'}
# These live inside lichens or are lichens, though their relatives are mushrooms.
NOT_MUSHROOMS = {'Tremella parmeliarum', 'Tremella parmohypotropi'}
MUSHROOM_NAMES = 4  # English names kept for each mushroom: the one shown, then search aliases.
INFRASPECIFIC = {'subspecies', 'variety', 'form', 'hybrid', 'infrahybrid'}


def fold(text):
    return ' '.join(text.casefold().split())


def is_mushroom(row):
    return (row['kingdom'] == 'Fungi' and row['scientificName'] not in NOT_MUSHROOMS
            and (row['class'] in MUSHROOM_CLASSES or row['order'] in MUSHROOM_ORDERS
                 or row['family'] in MUSHROOM_FAMILIES or row['genus'] in MUSHROOM_GENERA))


def load_taxonomy(archive):
    """Taxa by id, their English names in order, and the mushroom species' ids by folded scientific name."""
    taxa, names, mushrooms = {}, defaultdict(list), {}
    with ZipFile(archive) as snapshot:
        with snapshot.open('taxa.csv') as entry:
            for row in csv.DictReader(io.TextIOWrapper(entry, encoding='utf-8-sig', newline='')):
                taxa[row['id']] = (row['scientificName'], row['taxonRank'], row['parentNameUsageID'].rsplit('/', 1)[-1])
                if row['taxonRank'] == 'species' and is_mushroom(row):
                    mushrooms[fold(row['scientificName'])] = row['id']
        with snapshot.open('VernacularNames-english.csv') as entry:
            for order, row in enumerate(csv.DictReader(io.TextIOWrapper(entry, encoding='utf-8-sig', newline=''))):
                key = name_key(row, order)
                if key:
                    names[row['id']].append(key)
    return taxa, {taxon: [key[-1] for key in sorted(keys)] for taxon, keys in names.items()}, mushrooms


def species_level(taxa, taxon):
    for _ in range(6):
        if taxon not in taxa:
            return None
        _, rank, parent = taxa[taxon]
        if rank == 'species':
            return taxon
        if rank not in INFRASPECIFIC:
            return None
        taxon = parent
    return None


def corrections(release, identifications, taxa, names, overrides=(), mushrooms=None):
    """Overlay entries for species whose name or scientific name should change.

    release: {id: {name, scientific, group}}; identifications: {id: Counter of iNaturalist taxon ids}.
    """
    plans = {}
    for sid, counts in identifications.items():
        species = release.get(sid)
        if not species or not counts:
            continue
        levels = Counter()
        for taxon, n in counts.items():
            level = species_level(taxa, taxon)
            if level:
                levels[level] += n
        if not levels:
            continue
        top, agreeing = levels.most_common(1)[0]
        total = sum(counts.values())
        dominant, dominant_n = counts.most_common(1)[0]
        plans[sid] = dict(top=top if agreeing / sum(levels.values()) >= AGREEMENT else None,
                          share=agreeing / sum(levels.values()), dominant=dominant,
                          dominant_share=dominant_n / total, counts=counts, total=total)
    # Two release species must not collapse into one name: a GBIF split that iNaturalist
    # treats as subspecies keeps its GBIF name and takes the subspecies' English name.
    gbif = {fold(s['scientific']) for s in release.values()}
    targets = Counter(plan['top'] for plan in plans.values() if plan['top'])
    out = {}
    for sid, plan in plans.items():
        species = release[sid]
        old_name, old_scientific = species['name'], species['scientific']
        scientific, name_taxon = old_scientific, plan['top']
        if plan['top']:
            target = taxa[plan['top']][0]
            if fold(target) != fold(old_scientific):
                if fold(target) in gbif or targets[plan['top']] > 1:
                    name_taxon = plan['dominant'] if plan['dominant_share'] >= 0.5 and plan['dominant'] != plan['top'] else None
                else:
                    scientific = target
        name = old_name
        if fold(old_name) == fold(old_scientific):
            name = scientific
        if species['group'] not in NAMELESS and name_taxon and names.get(name_taxon):
            name = names[name_taxon][0]
        aliases = []
        for taxon, n in plan['counts'].most_common():
            if n / plan['total'] >= ALIAS_SHARE and taxa.get(taxon, ('', ''))[1] in INFRASPECIFIC and names.get(taxon):
                aliases.append(names[taxon][0])
        mushroom = (mushrooms or {}).get(fold(scientific)) if species['group'] == 'Fungi' else None
        if mushroom:
            listed = names.get(mushroom, [])[:MUSHROOM_NAMES]
            name = listed[0] if listed else name
            aliases = listed[1:] + aliases
        if name != old_name or scientific != old_scientific or mushroom:
            out[sid] = dict(name=name, scientific=scientific, was=old_name, wasScientific=old_scientific,
                            aliases=aliases, share=round(plan['share'], 3), observations=plan['total'])
            if mushroom:
                out[sid]['group'] = 'Mushrooms'
    for row in overrides:
        sid = row['id']
        species = release[sid]
        entry = out.setdefault(sid, dict(name=species['name'], scientific=species['scientific'], was=species['name'],
                                         wasScientific=species['scientific'], aliases=[], share=None,
                                         observations=plans.get(sid, {}).get('total')))
        if row['name'] and entry.get('group'):
            # A mushroom's other English names stay searchable.
            entry['aliases'] = [entry['name'], *entry['aliases']]
        entry['name'] = row['name'] or entry['name']
        entry['scientific'] = row['scientific'] or entry['scientific']
        entry['note'] = row['note']
    for entry in out.values():
        seen = {fold(entry['name']), fold(entry['scientific'])}
        merged = []
        for alias in [entry['was'], entry['wasScientific'], *entry['aliases']]:
            if fold(alias) not in seen:
                merged.append(alias)
                seen.add(fold(alias))
        entry['aliases'] = merged
    return {sid: out[sid] for sid in sorted(out, key=int)}


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('release', type=Path)
    parser.add_argument('gbif', type=Path)
    parser.add_argument('taxonomy', type=Path)
    parser.add_argument('--overrides', type=Path)
    parser.add_argument('--output', type=Path, required=True)
    args = parser.parse_args()
    import duckdb
    meta = json.loads((args.release / 'meta.json').read_bytes())
    index = json.loads((args.release / meta['manifest']).read_bytes())
    release = {}
    for path in set(index['species'].values()):
        release.update(json.loads((args.release / path).read_bytes()))
    identifications = defaultdict(Counter)
    for sid, taxon, n in duckdb.sql(f"""
        SELECT species, inat_taxon, count(*) FROM '{args.gbif.as_posix()}'
        WHERE inat_taxon IS NOT NULL AND species IS NOT NULL GROUP BY 1, 2""").fetchall():
        if str(sid) in release:
            identifications[str(sid)][str(taxon)] += n
    taxa, names, mushrooms = load_taxonomy(args.taxonomy)
    overrides = []
    if args.overrides:
        with args.overrides.open(encoding='utf8', newline='') as stream:
            overrides = [row for row in csv.DictReader(stream) if row['id'].strip()]
    fixes = corrections(release, identifications, taxa, names, overrides, mushrooms)
    document = dict(release=meta['release'], taxonomy=args.taxonomy.name, agreement=AGREEMENT, species=fixes)
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps(document, ensure_ascii=False, indent=1) + '\n', encoding='utf8', newline='\n')
    groups = Counter(release[sid]['group'] for sid in fixes)
    groups['Mushrooms'] = sum(fix.get('group') == 'Mushrooms' for fix in fixes.values())
    print(f'{len(fixes)} species corrected of {len(release)}:', dict(groups))


if __name__ == '__main__':
    main()
