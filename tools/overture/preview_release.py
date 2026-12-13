"""Build a local app preview from the verified December comparison cache."""
import argparse
from datetime import datetime
import hashlib
import json
from pathlib import Path
import shutil
import tempfile

from pipeline.build import digest, emit, encode, prepare, validate
from pipeline.calibration import TRAILS
from pipeline.evidence import INAT, aggregate
from pipeline.geometry import project
from pipeline.trail_sections import INPUT, JMT, SectionEvidence, load
from shapely.geometry import Point

from .coverage import trail_line
from .extract import CATALOG, WORK, catalog, save


COMMON = {'8080937': 'California ground squirrel', '2482598': 'Steller’s jay', '2451234': 'Western fence lizard'}


def preview(out, evidence, spans_path):
    out.mkdir(parents=True, exist_ok=True)
    source = catalog(CATALOG)
    trails = [dict(source[tid], geom=trail_line(source[tid]), members=dict.fromkeys(source[tid]['sources'], 0))
              for tid in [*TRAILS, JMT]]
    prepare(trails)
    version, spans = load(spans_path)
    sections = SectionEvidence(trails, spans)
    taxa, observations = {}, []
    for row in json.loads(evidence.read_bytes()):
        sid = row['species']
        taxa.setdefault(sid, dict(id=sid, name=COMMON.get(sid, row['scientific']), scientific=row['scientific'],
                                  group=row['group'], aliases=[], media=None, taxon=None, description=None))
        shift = Point(project(row['lng'], row['lat'])).distance(Point(project(*row['publisher'])))
        observations.append(dict(dataset=INAT, public=True, present=True, wild=True, occurrence=row['url'],
            url=row['url'], creator=row['creator'], license=row['license'], date=row['date'],
            lng=row['lng'], lat=row['lat'], accuracy=row['accuracy'], section_accuracy=row['radius']+shift,
            observer=row['visit'][0], species=sid))
    cutoff = datetime.fromisoformat('2026-12-01T00:00:00+00:00')
    coverage, exclusions = aggregate(trails, taxa, observations, cutoff, sections=sections)
    answers = sections.output()
    coverage['withSections'] = len(answers)
    pins = {INPUT: digest(spans_path), 'calibration': digest(evidence), 'geometry': digest(CATALOG/'meta.json')}
    for module in sorted(Path('pipeline').glob('*.py')):
        pins[module.name] = digest(module)
    pins['preview_release.py'] = digest(Path(__file__))
    release = 'overture-review-' + hashlib.sha256(encode(pins)).hexdigest()[:12]
    meta = dict(schema=1, release=release, cutoff=cutoff.isoformat(), sample=False, localReview=True,
        dois=['10.15468/dl.3tj2zd'], sources={'Overture Maps':version, 'Trails':'OpenStreetMap and USGS'},
        inputs=pins, exclusions=exclusions, coverage=coverage, ebird='Local December iNaturalist comparison.')
    with tempfile.TemporaryDirectory(dir=out) as temp:
        folder = Path(temp)/release
        folder.mkdir()
        shutil.copyfile(CATALOG/'relief.webp', folder/'relief.webp')
        emit(folder, trails, taxa, meta, dict(trail={}, species={}, retired={}), answers)
        if (out/release).exists():
            validate(out/release)
            if digest(folder/'meta.json') != digest(out/release/'meta.json'):
                raise ValueError('Preview content changed for an existing release')
        else:
            folder.rename(out/release)
    save(out/'overture.json', dict(release=release))
    print(release, len(answers), 'trails with sections', flush=True)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--out', type=Path, default=Path('public/data'))
    parser.add_argument('--evidence', type=Path, default=WORK/'eligible-private.json')
    parser.add_argument('--spans', type=Path, default=Path('.inputs')/INPUT)
    args = parser.parse_args()
    preview(args.out, args.evidence, args.spans)
