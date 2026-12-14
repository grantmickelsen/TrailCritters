# Trail section wildlife evidence in California

## Decision

**Go for optional section highlights where the evidence qualifies. Keep the whole-trail guide as the default statewide.** In Overture `2026-11-18.0`, 50,956 of 51,065 candidate trails had an ID match and 50,768 cleared 90% length coverage in the geometry study. The completed December wildlife snapshot produced at least one eligible section for **688 of 69,723 trails (0.99%)** across all guide groups, including **187 trails (0.27%)** for animals. The main uncertainty is how often hikers choose the trails and species with eligible sections. We have measured the catalog and the observations, and have yet to measure that demand.

## Statewide field guide integration

The December build used the GBIF DOI below and a verified bulk iNaturalist privacy join. It kept 827,205 eligible visits in whole-trail guides for 35,307 trails. That includes 26,815 trails with animal records. Section highlights qualified for 1,118 of the 315,386 animal trail/species pairs in those guides (0.35%). The build used the same 51,065 OSM candidates as the geometry study and included 18,658 USGS entries, 15 more than the geometry study catalog. USGS-only trails can use the whole-trail guide. [GBIF download](https://doi.org/10.15468/dl.3tj2zd)

On the Mist Trail, the statewide build returned 59 California ground squirrel detection visits on the shared approach and 51 on the Mist branch. The John Muir Trail shows the same 59 shared visits and has no qualifying squirrel highlight on its own branch. Western fence lizard has 22 whole-trail detection visits on the Mist Trail and uses the whole-trail guide. Larger location uncertainty and competing sections can disqualify a visit even when its whole-trail assignment is eligible. The counts below describe the earlier twelve-trail calibration subset.

## Statewide geometry results

| Measure | OSM candidate scope | Across the whole catalog |
|---|---:|---:|
| Trails with any ID match | 50,956 / 51,065 (99.79%) | 50,956 / 69,708 (73.10%) |
| Covered catalog length | 104,998.83 / 105,222.72 km (99.79%) | 104,998.83 / 123,022.43 km (85.35%) |
| Trails at or above 90% length coverage | 50,768 / 51,065 (99.42%) | 50,768 / 69,708 (72.83%) |

Of the 50,956 ID matches, 50,953 had positive geometry-checked length. Median candidate coverage was 100%, and 50,708 of 51,065 candidates cleared a stricter 95% screen. Length is summed within each catalog entry, so a physical path on two named routes contributes to each route’s denominator. The reproduction commands below generate the per-trail coverage CSV.

## Coverage method

The active California release is `terrain-f0884f0f76c2`. Its verified trail shards contain 69,708 entries, including 49,907 OSM way-derived entries, 1,158 OSM relations and 18,643 USGS entries. The 51,065 OSM entries are 73.26% of the catalog. Their source lists expand relations and grouped ways into 80,663 unique OSM ways. The prototype checked the relation members against the release’s December 10 Geofabrik PBF and let the active catalog determine California membership. [Trail catalog methodology](../../../pipeline/geometry.py)

Overture `2026-11-18.0` predates that PBF. The join strips only the `@version` suffix from each OSM way record ID and retains the original for diagnostics. Each `between` fraction is cut in WGS84 geodetic distance along its GERS segment. A null range covers the full segment. Each span is checked against the same member way in California Albers using an 8 m buffer with flat ends. The length metric merges duplicate and overlapping coverage on the catalog geometry. The 90% screen allows small mapping and release-date gaps while keeping most of the named trail represented. A section still needs its own geometry and evidence checks. [Overture release](https://docs.overturemaps.org/blog/2026/11/18/release-notes/) · [Bridge schema](https://docs.overturemaps.org/gers/bridge-files/) · [Linear referencing](https://docs.overturemaps.org/guides/transportation/linear-referencing/)

The statewide scan uses the inline `sources` records from which Overture generates its bridge. It joined 82,666 source rows across 67,040 segment IDs, including 28,458 partial ranges and 1,687 rows with an OSM version different from the catalog PBF. The four-file official bridge join gave 3,485 candidate rows, all identical to the regional extract on GERS ID, full versioned OSM ID and range. The audit covered 3,475 OSM ways and 3,441 GERS IDs, including 1,202 partial ranges. The statewide result is an inline-source measurement with a four-file bridge audit. The full 96-file official bridge join is available in the scripts and remains unrun.

## What a hiker gets

All eleven eligible review trails cleared the statewide geometry screen. Section evidence qualified for seven animal trail/species pairs on four trails. Those include four of the 55 leading animal pairs in the original comparison. Six of eleven trails qualified for at least one section across all seven guide groups. The twelve sites were selected for calibration, so these results do not estimate a statewide wildlife coverage rate.

| December review trail | Verified focal records | Animal species with a section | Species with a section across all groups |
|---|---:|---:|---:|
| Fern Canyon Trail | 562 | 0 | 0 |
| Lassen Peak Trail | 867 | 1 | 14 |
| Bear Valley Trail | 1,469 | 1 | 14 |
| Lands End Trail | 63 | 0 | 0 |
| Mist Trail | 808 | 2 | 8 |
| Condor Gulch Trail | 1,696 | 3 | 33 |
| Congress Trail | 421 | 0 | 2 |
| Golden Canyon Trail | 113 | 0 | 2 |
| Kelso Dunes Trail | 319 | USGS, outside scope | — |
| Cavern Point Loop Trail | 174 | 0 | 0 |
| Hidden Valley Nature Trail | 1,752 | 0 | 0 |
| Bayside Trail | 2,086 | 0 | 0 |

At Yosemite, the Mist Trail and John Muir Trail share 1.72 km from Happy Isles and diverge above the Vernal Fall footbridge. The visual overlay aligns the three routes at the fork and follows both branches to their rejoin. California ground squirrel qualified on the shared approach (61 of 70 mammal visits) and the Mist Trail branch (51 of 53). Steller’s jay also qualified on both (45 of 58 and 62 of 73 bird visits). A hiker looking for either species can use the shared approach reports before choosing a branch. These visit counts reflect reporting effort. [Fork preview](mist-john-muir.png) · [NPS trail description](https://home.nps.gov/yose/planyourvisit/vernalnevadatrail.htm)

Of 420 eligible Mist Trail animal records in the fork test, 384 cleared the section checks. Nineteen were too close to a competing section given their uncertainty, 15 failed the 100 m corridor check, and two lacked supporting Overture geometry at their closest location. Western fence lizard had 27 distinct detection visits at the whole-trail scale, some reports were ambiguous between sections, and neither section qualified. The whole-trail guide is the appropriate answer for that species.

## Wildlife method

The prototype reproduces the assignment and privacy-batch checksums in the [December review](../trail-calibration.json). It uses the GBIF/iNaturalist five-year window ending December 1, 2026, with 10,330 verified observations tied to the twelve focal trails. The other verified statewide-sample records helped the original comparison estimate scoring priors. The section test uses the larger of the GBIF and iNaturalist uncertainties, plus the distance between the two reported points. It requires the entire uncertainty disk to stay within 100 m of the section and uses a conservative distance margin so no competing section can become nearer within that disk. [December comparison](../summary.md) · [GBIF download](https://doi.org/10.15468/dl.3tj2zd)

Regular trial sections are roughly 1 km along a line part and must span at least 500 m. Each public section/species row requires 10 detection visits, 30 visits in the same taxonomic group and at least five distinct detecting observers. The first two thresholds reuse the project’s existing profile support. The length and observer limits are choices for this prototype. Visits are deduplicated by observer and California local day. The Yosemite shared approach is one section for both named routes. The Yosemite review was scoped to Mist Trail, so the John Muir branch serves as competing geometry in the assignment test. [Scoring rules](../../../scoring.json) · [NPS trail description](https://home.nps.gov/yose/planyourvisit/vernalnevadatrail.htm)

## Local cost

| First statewide build stages | HTTP payload | Wall time | Peak working set |
|---|---:|---:|---:|
| Read and verify catalog ways and relations from the existing PBF | 0 | 2m 19s | 5.78 GB |
| Discover and extract segment provenance and geometry, 5 of 128 STAC objects | 1.097 GB | 12m 18s | 2.34 GB |
| Official bridge audit, first 4 of 96 global objects | 806 MB | 6m 41s | 1.40 GB |
| Replay the December verification from the private cache | 0 | 31s | 0.77 GB |
| Statewide geometry checks, wildlife sections and map | 0 | 72s | 2.39 GB |

Transfer counts use response payload lengths and include 0.43 MB of release metadata in the segment row. The segment extraction and bridge sample overlapped on the same connection. The extracted ways and Parquet shards used 211 MB on disk, and the sampled extraction directory peaked at 216 MB including manifests and HTTP logs. The interrupted Azure attempt used a separate 229 MB. These figures exclude the pre-existing 1.34 GB PBF and 4.74 GB GBIF archive.

The complete OSM bridge partition is 23.59 GB as published. **Extrapolation from four shards at the measured four-worker throughput** suggests roughly 19.4 GB of projected-column reads and 2h 40m for the 96-object scan. The network was shared during the measurement.

**Monthly refresh.** A wildlife-only refresh can reuse the spatial results and has zero Overture transfer. The same-pin replay took 31s for cached wildlife verification and about 1.3s for section analysis and assets after geometry was in memory. Repeating all statewide checks from cached spatial files took 72s. These timings use the December inputs and exclude a new wildlife snapshot. **Planning estimate from one release** for adopting a new Overture pin is about 1.1 GB for the regional extract, plus bridge audit transfer as needed.

**Browser assets.** The four on-demand animal section files total 1,116 bytes raw or 671 bytes gzip. The largest is 517 bytes raw. They reference edges in the existing released trail lines. The standalone fork JSON includes both routes and totals 22,347 bytes raw or 6,034 bytes gzip. The static report preview is 68,066 bytes. These files contain public route geometry or references and aggregate counts.

**Statewide production build.** The existing GBIF download was 4.74 GB. The publisher observation ZIP member used for the iNaturalist join was 23.37 GB compressed. Reading that member and matching public wild observations to GBIF took about 22 minutes on the local Windows machine, excluding recovery and download. From the verified normalized inputs, the wildlife and catalog build took about 82 minutes to seal the original files. That process peaked at 11.4 GiB resident memory and produced 10.6 GB of temporary unbundled assets. Packing took about four more minutes. These are measured stages from the first build, excluding failed attempts and terrain baking. A later wildlife refresh still needs to process the new wildlife inputs. Its full turnaround was not benchmarked.

The statewide browser build stores section results in three on-demand shards totaling 1.44 MB raw or 393 KB gzip. The largest shard is 621 KB raw or 169 KB gzip. The species search uses bounded compressed byte ranges in 380 static archives. The browser reads those ranges from the same site. Attributions in About link to dataset and download DOIs. Individual observer names, links to their observations and the raw rows stay in the private build inputs. [GBIF citation guidelines](https://www.gbif.org/citation-guidelines)

The initial statewide staging build contained 5,808 files totaling 4.27 GB, with a largest asset of 8.29 MiB. The site uses static assets and performs the Overture and wildlife processing off-host. The local preview passed release validation and exact HTTP byte-range checks. The hosted field guide serves the December statewide release. [Live field guide](https://trailcritters.pages.dev/) · [Cloudflare Pages limits](https://developers.cloudflare.com/pages/platform/limits/) · [Static request pricing](https://developers.cloudflare.com/pages/functions/pricing/)

## Smallest worthwhile release

1. Apply the pinned Overture spans as a geometry check against the named California routes. Use the production privacy join and compute section aggregates alongside the whole-trail guide. At Yosemite the two routes use one shared section object for the approach before the fork. Keep observation rows, visit keys and matching diagnostics in private storage.
2. Attach optional section files to the immutable release. A species selection with sufficient evidence offers **Show reports on map** and shades the qualifying stretches by recorded visits. The whole-trail guide remains usable when section evidence, geometry or the section file is unavailable.
3. Keep each release’s GERS-to-way-and-span mapping as private provenance for the catalog sections. Rebuild it for a new pin, compare length and membership, and review significant changes at forks. Use the GERS changelog to flag churn. Reassign from eligible private observations after a split or geometry change so aggregate visit counts stay deduplicated. Retire uncertain section highlights and retain whole-trail access. Publish section files atomically with the matching trail release. Credit Overture and OSM and include derived trail geometry under ODbL when publishing it. [GERS stability](https://docs.overturemaps.org/gers/stability/) · [Attribution](https://docs.overturemaps.org/attribution/)
4. Before expanding, test section answers on a representative set of actual trail/species requests, including lightly visited trails. Compare against the OSM-only control and check whether people can identify the intended section from the map. Track the share of requests with useful section evidence independently of the geometry-match rate.

## Reproduce locally

Run from `C:\Users\micke\TrailCritters` in PowerShell. The commands use the repository’s pinned Python dependencies, the active California catalog and its verified PBF and Census boundary. Wildlife uses the December private GBIF Parquet and the original iNaturalist privacy batches. `evidence` fails if those batches do not reproduce the published review checksum. DuckDB’s `httpfs` extension is needed for remote Parquet.

```powershell
$trailPython = '.\.venv\Scripts\python.exe'
& $trailPython -c "import duckdb; duckdb.connect().execute('INSTALL httpfs')"
& $trailPython -m tools.overture.extract ways
& $trailPython -m tools.overture.extract sources --workers 5
& $trailPython -m tools.overture.extract bridge --workers 4 --parts 00000 00001 00002 00003
& $trailPython -m tools.overture.evidence
& $trailPython -m tools.overture.analyze --mode sources --audit
& $trailPython -m tools.overture.analyze --mode osm-control
```

The local results are in `.work/overture/2026-11-18.0/sources/`. `trail-coverage.csv` gives one row per candidate, `wildlife.json` gives the aggregate support and exclusions, and `analysis-run.json` records the measured coverage and bridge audit. The source and bridge extraction files, HTTP transfer logs and evidence stay in `.work/overture/`.

Replay the cached analysis with `& $trailPython -m tools.overture.analyze --mode sources --audit --out .work/overture/monthly-replay`. The first build and replay produced identical CSV, wildlife summary, section JSON and map bytes.

To build the statewide field guide from the verified private December manifest, use the production commands below. The snapshot must include the Overture span Parquet or supply it with `--overture`. These commands bake terrain from the pinned rasters and serve the staged site locally. A wildlife refresh can reuse the same span file when the trail inputs are unchanged.

```powershell
& $trailPython -m pipeline.build --source .inputs/2026-12/snapshot.json --out .work/production-data
& $trailPython -c "from pathlib import Path; from tools.dioramas import build; build(Path('.work/production-data'), Path('.inputs/2026-12/rasters'), 'current.json', Path('.work/production-terrain'))"
$env:TRAILCRITTERS_DATA_DIR = '.work/production-data'
$env:TRAILCRITTERS_TERRAIN_DIR = '.work/production-terrain'
npm.cmd run build -- --outDir .work/production-site
& $trailPython tools/stage.py --dir .work/production-site
npm.cmd run preview -- --host 127.0.0.1 --port 4174 --strictPort --outDir .work/production-site
```

With the preview running, validate its response bytes in another PowerShell using `.\.venv\Scripts\python.exe tools/stage.py --dir .work/production-site --preview http://127.0.0.1:4174`.

To perform the full official-bridge join, reuse the completed shard cache and run the commands below. The benchmark extrapolation is for planning this longer scan.

```powershell
& $trailPython -m tools.overture.extract segments --workers 5
& $trailPython -m tools.overture.extract bridge --workers 4
& $trailPython -m tools.overture.analyze --mode bridge
```
