# TrailCritters development and production builds

The Svelte app reads immutable static files. Search and viewport ranking run in a worker. Sightings and recently opened guides stay in this browser. See the [live release and product overview](README.md).

## Open the local preview

With Node 22.13 or later, run `npm ci`, `npm run build` and `npm run preview`. The preview listens only on localhost, at [localhost:4173](http://localhost:4173/).

- [Sample field guide](http://localhost:4173/) uses mapped California trails and simulated wildlife reports. Try **Ridge Trail**, **Callipepla**, **Bobcat** and **Golden Canyon Trail**. Choose a trail from the species results to record a sighting. Try **Life list** to remove, undo, import or export sightings.
- [California map](http://localhost:4173/?catalog=california) uses the earlier geometry-only trail catalog. The [statewide field guide](http://127.0.0.1:4174/) runs separately after staging the December production build and uses real wildlife records. Search for **Mist Trail** in Yosemite National Park. Open **About the data** for coverage, release metadata, credits and downloadable geometry. The statewide data is generated locally and excluded from Git.

The field guide opens with the animals reported on the trail, most reported first. Each row shows its number of reports, the separate visits (an observer's day or a checklist) that recorded the species. **Bugs**, **Mushrooms**, **Plants & Lichens** and **All** show the rest. With a route chosen, the counts come from that route's sections. **Reported nearby** below the trail list ranks eligible off-trail observations from an area about six miles across around the trail midpoint the same way. Report counts describe reporting effort. The species page keeps the seasonal sighting badge and the scientific name. A sighting you save also appears on that trail with your date.

A release build registers the offline service worker. After opening a trail online, reload offline to see saved guides and the life list. Browser storage is specific to the origin, including port. Export the list before clearing site data.

Choose an animal in search to see its cutout head to a matching trail. Trail searches pick a random animal. Reduced motion skips the transition. Selecting a trail opens a rotatable relief model. Drag horizontally or use the arrow buttons, press the compass to reset, and choose **Map** to return to the surrounding area. On phones, collapse the guide for a larger model.

The model uses a sampled USGS 3DEP surface and ESA WorldCover 2021 land cover. Contour intervals are in feet. Vertical scale varies by trail for readability. The cutaway layers are illustrative. The display limits vertical exaggeration where a high rim would hide the route. Missing terrain shows a flat route outline.

The model plants its surface from ESA WorldCover land cover with seasonal colors. Open **Scene data** to see its inputs or pause the terrain animation. Plant placement, rock material and seasonal snow are artistic estimates.

The sun follows the current time at the trail, updating each minute. The gold dot on the compass shows its bearing. Hover over the model for bearing and elevation. Slopes and ridge shadows use measured elevations within the cutout. The sky is compressed to fit the view, and direct light disappears below the horizon. The day and campfire themes change the palette independently of the sun.

Try **Mist Trail** for the Merced River, **Rubicon Trail at Emerald Bay** for lake reflections and **Torrey Pines Beach Trail** for the ocean. Currents follow OpenStreetMap river and stream directions. The model skips channels tagged as intermittent, seasonal or underground. Shorelines use a finer WorldCover water mask where the elevation grid would blur the land-water boundary. Water motion is illustrative and does not report current discharge, tides or trail safety. Reduced motion keeps the water still.

The 16 sample routes come from the California OpenStreetMap and USGS trail snapshot in `pipeline/sample_routes.json`. Search for **Emerald Bay Trail** to see the [Rubicon Trail](https://www.parks.ca.gov/?page_id=506) section from Eagle Point around the bay to the north shore. Lost Coast shows the Punta Gorda section. The 2D highlight, 3D model and distances use the same source lines, preserving branches and gaps. Ascent and difficulty may be unavailable for branched paths. Maps and terrain are approximate.

### Secondary layers

Live weather, satellite greenness and snow, and LANDFIRE vegetation are secondary layers. They animate and colour the 3D terrain, add the trail page's weather line and the species page's weather rule, and make the seasonal badge weather-aware. They never change the order of the trail species list, which ranks by reports alone. One switch, `secondaryLayers` in `src/features.ts`, controls them all, and it is on. With it off, the app sends nothing to Open-Meteo or NASA GIBS and loads no vegetation tiles. The trail page has no weather line, the species page has no weather rule, and the 2D map draws no basemap wood, grass or scrub fill. The terrain uses WorldCover land cover and seasonal colors only, and the seasonal badge uses only the season and local solar time. Species-page trail rankings then say **Ranked by season and time**.

Set the switch to `true` and rebuild to restore the layers described below. Their code, data, build tools and unit tests stay in place. The browser tests for live weather run only with the switch on, and one browser test checks that nothing is requested with it off.

LANDFIRE 2025 vegetation type, cover, and height guide the planted areas. With the switch on, try Fern Canyon for redwoods or Hidden Valley for desert scrub. The sample terrain pack includes all three layers. After regenerating its terrain with `tools/dioramas.py`, run `python tools/vegetation.py` before building the site. Statewide trails load vegetation tiles from the site at approximately 85–110 m spacing. Rebuild those tiles with `python tools/vegetation.py --california` using the existing California boundary input. The browser caches recently used tiles locally.

With the switch on, **Scene data** also lists these inputs. NOAA-20 VIIRS imagery from NASA GIBS supplies eight-day greenness and a daily snow index where pixels are usable. Open-Meteo supplies modeled wind, gusts, precipitation, soil moisture, snow depth and cloud cover near the selected trail. Plants and water respond to the geographic wind direction as the camera rotates. Reduced motion freezes the scene. Seasonal colors and mapped cover keep the view available offline. Plant placement, rock material and snow distribution are artistic estimates.

## Development

Use Node 22.13 or later (tested with Node 24), npm and Python 3.12. From the project root, run the following in PowerShell. The first line selects the bundled Node runtime on this machine.

```powershell
$env:Path = "$env:USERPROFILE\.cache\codex-runtimes\codex-primary-runtime\dependencies\node\bin;$env:Path"
npm.cmd ci
npm.cmd run dev
```

The sample files ship with the code. To rebuild the sample and run the checks, use the following commands. The local Playwright configuration uses installed Chrome. CI uses Playwright Chromium.

```powershell
py -3.12 -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.lock
.\.venv\Scripts\python.exe -m pipeline.build
.\.venv\Scripts\python.exe -m unittest discover -s tests
npm.cmd test
npm.cmd run build
npm.cmd run test:e2e
npm.cmd run preview -- --port 4173
```

On other platforms, use the virtual environment's Python and the same npm scripts. The browser tests start a preview if needed. Run `node tools/lab.mjs` against a running preview for the 20-run Chrome lab. Reload an online tab to test the latest build.

### Browser tests on real data

`tests/live-data.spec.ts` checks the key paths against the real statewide release, `ca-2026-12-19e5eea98fe4`. It covers the following:

- Featured trails, led by Edgewood Trail, and the featured sighting card. With a saved location near Yosemite, the card shows California Ground Squirrel on Mist Trail, and its stretch counts match the species page.
- One Yosemite result for "Mist Trail".
- Edgewood Park and Nature Preserve, with its Parking, Toilet and Water chips.
- Trail lists that open on Animals, with counts in descending order.
- Mist Trail sections under a Whole trail row. Each route's counts must not exceed the whole-trail counts.

The sample run skips this spec. To run it, build the release into `dist-live` with the data and terrain directories that hold it. The build only reads from them. Then set `TRAILCRITTERS_LIVE_E2E=1`. With the variable set, Playwright runs only this spec, in Chrome, against a preview of `dist-live` on port 4177, which it starts itself.

```powershell
$env:TRAILCRITTERS_DATA_DIR = "<snapshot>\site\data"
$env:TRAILCRITTERS_TERRAIN_DIR = "<snapshot>\site\terrain"
npx.cmd vite build --outDir dist-live
Remove-Item Env:TRAILCRITTERS_DATA_DIR, Env:TRAILCRITTERS_TERRAIN_DIR
$env:TRAILCRITTERS_LIVE_E2E = "1"
npm.cmd run test:e2e
Remove-Item Env:TRAILCRITTERS_LIVE_E2E
```

The build copies about 1.6 GB, so delete `dist-live` when you are done. The expected names come from the December release; update them when the release changes. Run `node tools/lab.mjs` against a running preview for the 20-run Chrome lab. Reload an online tab to test the latest build.

## Discovery map

The home page leads with day hikes, each shown by the animal it is known for. The same choices drive the map's badges, its bold trails and the list beside it.

| File | What it does |
| --- | --- |
| `tools/discover.ts` | Runs during `npm run build`. Picks named hikes of 1 to 12 miles, keeps the animals and mushrooms that can lead each month, and writes `/discover-v1/<release>/<hash>/`: an index, the hikes that stand for the whole state, and one file per 1° square. |
| `src/discover.ts` | Reads those files, ranks the hikes in view and places the badges. |
| `DiscoverFilters.svelte`, `DiscoverList.svelte`, `HikeCard.svelte` | The month and animal filters, the list, and the preview. On phones the preview opens in the sheet. |
| `tools/topo.py`, `src/topo.ts` | The topographic base: elevation tiles that MapLibre tints and shades on the device, and contour lines. |

An animal can lead a hike when all of these hold:

- At least 5 reporting visits on the hike recorded it, or 3 if nothing there reaches 5.
- Visits to the hike record it at least 1.2 times as often as visits to other trails do. Small hikes are pulled toward the statewide rate first.
- The month has at least a third of its peak month's reports, adjusted for effort, both in the region and statewide. Regional patterns alone can rest on a few reports.
- It isn't one of the introduced species listed in `tools/discover.ts`.

Mushrooms follow the same rules but show only under the **Mushrooms** filter, so they never take an animal's place. Each hike keeps its mushrooms and animals to separate report minimums. When a trail is split into pieces, one with animals shows before one known only for mushrooms.

The sample release records every animal equally on every trail, so nothing stands out. It has no discovery map, and the home page keeps its featured trails. `tests/discover.spec.ts` supplies its own small one.

The topographic base is optional. Without it, the map keeps the painted relief image. To build it once from the 3DEP rasters and `state.zip` in `.inputs`:

```text
python tools/topo.py --inputs .inputs --out public/topo
```

It needs `contourpy` besides `requirements.lock`, and writes about 350 MB in archives of at most 4 MiB, the size the byte-range function reads quickly. It depends on elevation only, so a new wildlife release doesn't need a new one. `public/topo` is not committed, so the scheduled workflow publishes without it. The staged deploy (`deploy/pages-*`) downloads it as `topo-<version>.tar` from the draft release named in `.github/staged-pages.json`, checks the SHA-256 recorded there, and stops if it is missing. The terrain adds 93 files and the discovery map 50, which with the mushroom photos brings the December site to 17,946 of the 18,000 that `tools/stage.py` allows. To build the site with a copy kept elsewhere, set `TRAILCRITTERS_TOPO_DIR`.

## On Trail mode

**Start hike** on a trail page opens On Trail mode, a full-screen view for walking the trail. The code is in `src/on-trail/` and loads apart from the field guide. Finished hikes and downloaded trails are listed at `/hikes`.

| File | What it does |
| --- | --- |
| `route.ts`, `plan.ts` | Turns a trail's lines, or a chosen route option, into one walk, and matches a position to it. A trail that branches follows its longest way through, and the screen says so. |
| `drive.ts`, `DriveThere.svelte` | The time before the hike: where to drive, the hike waiting in the bar when the hiker comes back from their maps app, and where they parked. |
| `tracker.ts` | The recording rules: distance, moving time, climb, pauses, off-trail warnings and the latest turnaround. It uses no browser APIs, so `tests/on-trail.test.ts` covers it. |
| `cues.ts` | Finds forks by comparing the trail with the paths in OpenFreeMap's zoom 14 tiles. If less than 80% of the trail follows mapped ways, it gives no directions, and the screen says so. |
| `recorder.ts` | The hike in progress: GPS, compass, alerts, wake lock and saving every 10 seconds. It lives outside the screens, so recording continues while the hiker browses the field guide. |
| `offline-map.ts` | Downloads a trail's guide, terrain and basemap tiles, and serves the saved tiles to MapLibre through the `trailmap://` protocol. |
| `hike-store.ts` | The `trailcritters-hikes` IndexedDB database: hikes, photos and downloaded trails. |

Know these limits before changing it:

- Browsers stop sending positions while the phone is locked, so there are no alerts then. Pocket mode keeps the page running behind a dark screen. After a locked stretch, the gap is filled in along the trail and marked on the hike.
- Geolocation needs HTTPS or localhost, and `public/_headers` must allow it with `geolocation=(self)`.
- The app asks for the most precise position, but the device decides. With precise location off, or on a computer, it can be a mile or more out. Past 200 m (`roughAccuracy` in `tracker.ts`) the map shows a circle instead of a dot, the start screen says how rough the position is and how to fix it, and the position doesn't choose where the walk begins or where a mark goes.
- A website can't notice arrival while it is closed. The next-hike bar checks when the page is open and location is already allowed, and never asks for permission itself. A planned drive is forgotten after three days and a parking spot after two weeks.
- **Drive there** goes to the mapped lot within 800 m of the walk's start, or else of the trail. In the December release 9,277 of 21,540 trails have one. For the rest it goes to the start of the walk and says that no parking is mapped.
- Opening a maps app can suspend the page and cut a download short. `OnTrailMode.svelte` finishes it the next time the page is open with a connection, unless the hiker cancelled it.
- Climb counts changes of 1 m on terrain data and 8 m on GPS altitude, which is noisier. On the sample trails the terrain figure is within about 20% of the catalog's ascent.

`tests/on-trail.spec.ts` walks Golden Canyon with a stand-in for the GPS and a clock the test moves. It blocks the map host, so check fork directions by hand against a preview with network access.

## Data contract

- [Release schema](public/schemas/release.json), [life list schema](public/schemas/life-list.json), [scoring rules](scoring.json) and [source audit](sources.md).
- The December fixture produces 16 trails, 15 with records, 12 species, 540 distinct visits and 15 sparse pairs. Both Ridge Trails have 30 quail detections in 36 bird visits. Repeated photos do not change that count. One protected record and one ineligible checklist are excluded. Golden Canyon has 27 nearby visits.
- Each immutable release contains metadata, alias and lookup indexes, search shards, trail cards, species profiles, ranked-list inputs, credits, downloadable geometry, relief and bounded PMTiles. Small species posting lists can share a file of up to 16 KiB. When the staged file count would exceed the site budget, the build groups the posting files into static archives of up to 8 MiB. Browsers fetch the compressed byte ranges they need. Cloudflare Pages sends static files whole, so trail archives and posting packs are also served under `/r/` by a Pages Function (`functions/r/[[path]].ts`, logic in `src/byte-range.ts`) that answers with just the requested bytes. The browser falls back to the plain path, whole file, if `/r/` fails, and `vite dev` and `vite preview` serve `/r/` from the plain files. Builds verify hashes, versions, required references, asset limits and count consistency before switching the pointer. The sample test builds twice and compares release hashes.
- `npm run build` writes three small, content-addressed lookups beside the release (`tools/release-index.ts`), so a first visit doesn't wait on the release's large files: `clientMeta`, `meta.json` without its 480 KB publication hash list; `manifestParts`, the manifest's id lookups in 16 buckets per kind; and `searchIndex`, one compact index of every trail and species name (about 1 MB compressed) that the search worker downloads once and searches locally. Trail rows carry length and record counts, so trails under a quarter mile or without records rank below real hikes, and duplicate USGS pieces point at their trail. Renamed ids (`aliases.json`, 4 MB) load only when an id is not found or a life list is imported. `npm run build` also writes two pointer fields. `featuredSightings` feeds the home page card (`tools/featured-sightings.ts`). For each 1–12 mile trail with sections whose name reads as a hike (not a piece of a longer route, a road or a signed route), it keeps the animal reported on the most visits across two or more stretches, up to 24 trails. Numbered sections are labeled by their miles along the trail, here and on the species page. Each pick carries its stretch counts, the whole-trail count, the species' monthly reporting pattern and a small pre-projected SVG map. The browser (`src/featured-sighting.ts`) shows the pick nearest a saved ZIP location; otherwise it rotates daily through the half of the pool most reported in the current month. The build fails when a release has sections but no pick, and `tools/stage.py` checks each pick's counts against the section files. `trailFragments` lists USGS trail pieces that lie within 25 m of a longer trail with the same name, in 64 buckets. Search, place search and map clicks show the longer trail instead of the piece. Species and section counts are reporting visits. Section counts include only iNaturalist reports within 100 m of a stretch, so they are not added up into trail or route totals.
- Keep observation rows, individual observation links, observer identities, private joins, downloads, registries and credentials outside the public tree. About credits the source datasets and the GBIF download. See the [GBIF citation guidelines](https://www.gbif.org/citation-guidelines).

## Local California build

See [source audit](sources.md) for provenance and licensing. The private `.inputs` directory here contains one December 10 Geofabrik California PBF, 2024 Census 1:500,000 state and county archives as `state.zip` and `county.zip`, EPA Level III as `epa.zip`, and the USGS California transportation trail shapefile and sidecars as `usgs.zip`. The USGS archive should contain just the Trans_TrailSegment layer. Use a fresh directory for a different snapshot.

```text
python -m pipeline.baseline --cutoff 2026-12-01T00:00:00Z
python -m pipeline.parks
python -m pipeline.attributes --fetch
python tools/dioramas.py --california
```

The first command creates a separate map preview. The next two extract named park boundaries and sample 3DEP and ESA WorldCover at 30 m spacing. The raster job uses several GB. It resumes partial downloads and records SHA-256 digests in `.inputs/rasters/checksums.json`. Run only one fetch at a time. If interrupted, repeat the attributes command. Use `--partial` without `--fetch` to sample only verified tiles and leave missing profiles unavailable. Add `--preview` to refresh an existing local `dist/data/baseline.json` after validation. The previous dataset stays readable.

To refresh the sample geometry from the verified California preview, run `python -m tools.sample_routes`, then `python -m pipeline.build`, `python tools/dioramas.py` and `npm run build`. The extractor selects explicit trail IDs and endpoints. Review them when updating the source snapshot.

The last command in the California build above builds compressed grids and downstream channel paths under `public/terrain/<release>` for the active California preview. Run it again after changing the release, then run `npm run build`. Without `--california`, the tool builds the current sample from the same verified tiles and the pinned December 10 California OSM extract, or the monthly release from its pinned DEM, cover mosaics and OSM extract. The sample pack is checked in. The larger statewide packs stay local. The browser fetches one pack on trail selection and caches recent packs for offline use.

### Which entries count as trails

`pipeline/curation.py` decides what the catalog lists. A trail must be walkable away from traffic, carry a real name and be long enough to hike. The rules use only the pinned OpenStreetMap extract and the USGS archive.

- **Roads.** A road counts as a road when vehicles may use it. Driveways and private roads count. A fire road gated to vehicles and open to walkers, such as Sycamore Canyon Fire Road at Point Mugu, is a trail. So is a track with no access tags. A USGS feature is dropped when at least 75% of it lies within 10 m of a road and more than 4 m from any mapped path. In a hand-checked sample of 30, all 30 were roads or sidewalks. Between 50% and 75% only 22 of 30 were, so those features stay. A signed hiking route is dropped when roads and sidewalks make up half its mapped length, as on the California Mission Trail stages along highways. The Bigfoot Trail, at 30%, stays.
- **Sidewalks.** OpenStreetMap sidewalks, crossings and parking-lot aisles never stand alone. A path is also a sidewalk when 75% of it lies within 25 m of a road with the same name, so "San Pablo Avenue" and "Main St" beside Main Street are not trails. Names ending in Trail are exempt because roads such as Pioneer Trail are named after them. All 30 sampled matches were sidewalks or paths alongside the street, including the path beside West Cliff Drive in Santa Cruz.
- **Not trails.** USGS snow trails, which are groomed roads, and water trails, which are ferry and paddle routes, are dropped. So are tracks open to vehicles, entries with placeholder names such as "Unnamed Street", "Bike Path", "Standby Queue" or "Residence 13 Driveway", and route codes such as "4479D" with no word of three letters. Short entries are covered below.
- **Pieces of one trail.** Entries with the same name join when their lines touch. They also join across a gap of up to 50 m when one mapped road or path passes within 4 m of both sides, as where a trail crosses a road. An entry that lies within 25 m of a longer one along 95% of its length adds its sources but not a second line. Signed routes and the reviewed Tulare assembly keep their own geometry. An entry that runs along a signed route of the same name for 95% of its length folds into the route, as the USGS copies of Mist Trail do. A joined entry reports its mapped length and redirects the IDs of its pieces.
- **Park networks.** Some sources name every path in a park after the park, as USGS does for Mission Trails and Los Peñasquitos. A joined group with 5 or more dead ends, each 60 m from its other lines, is such a network. It splits into runs that join end to end where no third piece of the name meets, and runs under 500 m are dropped. Mission Trails went from one 43 km entry of 199 pieces to 48 runs. A trail with a spur or two stays whole.
- **Copies under other names.** An entry folds into a longer entry or signed route whose name holds all its distinctive words, once they cover 95% of it. Distinctive words leave out codes, numbers and words such as "trail", "NST" and "section", and read "PCT" as Pacific Crest. Coverage is within 25 m, or 100 m beside a signed route, since the USGS Pacific Crest Trail lies up to 100 m off the OpenStreetMap one. The folded name stays searchable and its links follow. The USGS "NST - Pacific Crest" went from 52 entries to 8. Names with no words in common, such as John Muir Trail and Pacific Crest Trail, stay apart.
- **Stubs.** After joining, entries shorter than 100 m are dropped. None of 12 sampled were hikes; most were beach access stubs, foot bridges and paths a few meters long. Entries of 100 to 200 m stay. About 10 of 25 sampled were real short walks, such as Happy Isles Fen Boardwalk and Beetle Rock.

The USGS hiker flag is written as Y, Yes or N. Numbered USGS routes accept both spellings of yes.

## Monthly production inputs

The public repository is [grantmickelsen/TrailCritters](https://github.com/grantmickelsen/TrailCritters). The monthly workflow can register a DOI even while companion inputs are pending. A manual dispatch accepts an existing GBIF key and verifies its complete predicate and format. The December 2026 cutoff uses [GBIF download 10.15468/dl.3tj2zd](https://doi.org/10.15468/dl.3tj2zd).

### Prepare the privacy companion

The production pipeline uses iNaturalist's public Darwin Core archive, the feed iNaturalist supplies to GBIF. The December download is about 30 GB, with the compressed observation table read directly from the ZIP. The ingestion joins on the observation URL and uses the publisher's account login as the observer within that snapshot. It requires a clear withholding field and an explicit wild status in the publisher archive. The GBIF and publisher records must agree on location, licensing and taxon. The archive and joined observation records stay in `.inputs/`. [iNaturalist download options](https://www.inaturalist.org/pages/developers) · [Publisher's field definitions](https://github.com/inaturalist/inaturalist/blob/main/lib/darwin_core/occurrence.rb)

Run `python -m pipeline.local --month 2026-12-01` for the local build. The command reuses the DOI-pinned GBIF archive, resumes the publisher download, and writes the private snapshot manifest. If you already have verified files from the iNaturalist export page, `--csv-companion` uses them instead. See `pipeline/identity.py` for its required fields.

The publisher download uses one paced connection capped at 2 MiB/s. An HTTP 403 starts a cooldown of at least 30 minutes. HTTP 429 starts at five minutes. Both reduce the transfer rate, which gradually recovers after successful ranges. The downloader honors longer `Retry-After` values, persists the next retry time across restarts, and keeps partial archives keyed by the publisher's version. These pacing settings belong to TrailCritters.

To reproduce a December ranking and calibration report with the verified California geometry, run:

```text
python -m pipeline.gbif --month 2026-12-01 --key 0015631-261203113834103
python -m pipeline.review --job .inputs/gbif-2026-12-01.json --geometry public/data/terrain-f0884f0f76c2 --lists .inputs/nps-2026-12-11 --out reports/2026-12
```

The statewide frequency table counts distinct GBIF occurrences within each taxonomic group. The separate calibration checks current public iNaturalist evidence for every candidate assigned to the twelve selected trails, identifies visits by observer and local day, and uses a deterministic statewide comparison sample for the scoring prior. The NPS inventories describe the enclosing parks. An unmatched name can reflect checklist coverage or nomenclature. Production releases with the bulk companion also provide statewide observer-visit rankings in **About the data**.

The scheduled workflow pins the public December trail geometry by SHA-256, refreshes the GBIF snapshot and NPS inventories, and publishes the aggregate reports to [GitHub Releases](https://github.com/grantmickelsen/TrailCritters/releases). Raw observations and observer identities stay in the private working directory. A production field-guide deployment additionally uses the private snapshot manifest and Cloudflare credentials.

On this checkout, `python -m pipeline.local --month 2026-12-01 --spatial-only` verifies the existing spatial snapshot and builds two virtual mosaics over the original 79 raster tiles. After the full command writes the manifest, build with `python -m pipeline.build --source .inputs/2026-12/snapshot.json` and `python tools/dioramas.py --input .inputs/2026-12`.

### Common animal names

The statewide field guide indexes scientific names, English common names and alternate names together. Place the [iNaturalist taxonomy archive](https://www.inaturalist.org/pages/developers#datasets) at `.inputs/inaturalist-taxonomy.dwca.zip` before preparing a local snapshot, or checksum-pin that filename in the monthly manifest. Common names are added to exact species matches in the same animal class. Curated display names take precedence. An animal with no matched English name is searchable by its scientific name.

The statewide guide uses 192-pixel WebP thumbnails in search results, species profiles, and trail cards. They come from `photos/`, where each species has a photo that was reviewed by eye: a live, recognizable animal, not tracks, a shed skin, or a distant speck. The 100 mushroom photos were reviewed the same way. Every photo comes from iNaturalist with a CC BY 4.0 or CC0 1.0 license, and the species profile links to its creator credit, source image, and license. A group icon covers species without a photo. The welcome screen’s strip, `src/welcome-wildlife.webp`, joins four of the CC0 photos: Bobcat, Steller’s Jay, Burrowing Owl and California Sea Lion. The home map pins show an animal regularly reported on each trail, or the paw print (`tools/pin-critters.ts`). Transitions use black-and-white tiles chosen from the species taxonomy, with a trail tile for direct trail searches.

To change a photo, write a picks file and run `python -m tools.species_photos picks.json`; its docstring describes the format, and a `null` pick removes a photo. The build (`tools/species-photos.ts`) checks each file against `photos/photos.json`, keeps the photos whose species ID and scientific name match the release, and writes them with their credits to `/species-photos-v1/<hash>/`. The release's own automatic thumbnails stay in the release but are left out of the site.

The release's automatic thumbnails: run `python -m tools.wildlife_media --help` to acquire a refresh from a compiled statewide release and its pinned occurrence, identity, and GBIF archive inputs. `python -m tools.release_thumbnails --help` packages the photos as `wildlife-media.zip` and prepares a new data and terrain release for staging. To carry the photos into a monthly build, add that ZIP and its checksum to the private snapshot manifest. The builder rechecks the bundle and attaches only photos whose species ID and scientific name still match. Source photos and acquisition data stay outside the deployed site.

To add names to an existing local release without rerunning the wildlife build, run `python -m tools.enrich_names PATH_TO_RELEASE --taxonomy .inputs/inaturalist-taxonomy.dwca.zip --out .work/production-data`. Stage the enriched release with its matching terrain directory and regenerate the browser search index with `npm run build`.

### Corrected species names

The release keys species to the GBIF backbone, and some backbone names are wrong for California. GBIF files tule and Roosevelt elk under *Cervus elaphus*, "Red Deer". It gives Brandt's Cormorant the name "Townsend's Cormorant", and most of its "Gray Wolf" records are dogs. Every iNaturalist occurrence still records the taxon the observer chose. `tools/species_names.py` compares the two and writes `taxonomy/<release>.json`:

```
python tools/species_names.py RELEASE_DIR gbif.parquet .inputs/2026-12/inaturalist-taxonomy.dwca.zip --overrides taxonomy/overrides.csv --output taxonomy/RELEASE.json
```

A species takes the iNaturalist species when at least 90% of its identifications agree. Plants, and fungi other than mushrooms, take only the scientific name, because the guide shows scientific names for them. When GBIF splits a species that iNaturalist treats as a subspecies, such as Audubon's Warbler, the species keeps its GBIF scientific name and takes the subspecies' English name. English names rank US names first, then names from published checklists, then the oldest; `pipeline/common_names.py` uses the same ranking. Old names, old scientific names and common subspecies names such as "Tule Elk" stay searchable. `taxonomy/overrides.csv` holds hand-chosen names where the automatic pick is poor, each with a reason.

The release itself stays immutable and hash-checked. `npm run build` applies the corrections to trail guide bundles, the featured sighting card and the search index. It also writes them in 64 buckets under the `speciesNames` pointer field, which `src/data.ts` applies to species records read from the release. A release without a corrections file builds with its own names. `tools/stage.py` checks every correction against the release, search and the featured sightings. Rerun the tool for each new release.

### Mushrooms

The release files every fungus under Fungi, where lichens, rusts and mildews mix with mushrooms. `tools/species_names.py` marks the mushrooms with `"group": "Mushrooms"` in the corrections file, from their class, order, family or genus in the iNaturalist taxonomy, and gives them English names. "Mushroom" here means a fungus with a fruiting body a hiker would notice, so it covers boletes, polypores, puffballs, corals, jelly fungi, cups and morels. The app, search and the discovery map read the group from the corrections, and the release files don't change. In the December release 1,844 of 2,787 fungi are mushrooms, and 899 of those have an English name. The sample has a small corrections file of its own for its Fly Agaric.

`photos/` covers 100 of the most reported mushrooms. The rest show the mushroom icon. Species pages for mushrooms warn against eating one based on the app. Keep that warning, and don't add edibility notes.

### Overture wildlife sections

Standalone OpenStreetMap trail ways join at shared source nodes. A named access track needs pedestrian designation to appear on its own. A track that belongs to a mapped hiking route can still contribute geometry to that route. Connected USGS features with the same source inventory, official number, and title can form one named entry. The reviewed Llagas connector and Tulare refuge network use their pinned source identifiers. Different trail titles remain searchable where the paths overlap.

The Nevada Fall hike offers Mist Trail, John Muir Trail, and loop options. The options reference one set of shared and branch segments. Each original trail keeps its own guide and title. A common terrain grid covers all three options, so switching branches preserves the view. The loop counts repeated walking distance and displays each qualifying report stretch once.

The build uses Overture’s transportation provenance to check named trail geometry and group eligible wildlife reports into coarse sections. A species detail on a trail offers **Show reports on map** where a section has enough independent evidence. The 3D terrain shows numbered stretches that match the visit counts in the guide. Users can focus one stretch at a time and switch to 2D. The section files contain trail geometry and aggregate counts. The whole-trail guide remains available for every trail.

The private `.inputs/overture-trail-spans.parquet` produced by `python -m tools.overture.export` is reusable across wildlife updates. The local snapshot command pins it if present. If the manifest was prepared without it, append `--overture .inputs/overture-trail-spans.parquet` to the release build command. A monthly manifest may instead pin the same filename under `inputs` and supply its location under `downloads`. To refresh the Overture pin, extract the new regional sources, export a fresh span file, and check length coverage and the Yosemite fork using the [investigation commands](reports/2026-12/overture/findings.md#reproduce-locally).

The local review preview uses the December comparison’s verified records. Run from PowerShell with the project Python and Node runtimes.

```powershell
.\.venv\Scripts\python.exe -m tools.overture.export
.\.venv\Scripts\python.exe -m tools.overture.evidence
.\.venv\Scripts\python.exe -m tools.overture.preview_release
$env:TRAILCRITTERS_OVERTURE_PREVIEW = '1'
npm.cmd run build
Remove-Item Env:TRAILCRITTERS_OVERTURE_PREVIEW
```

Open the [local Overture preview](http://localhost:4173/?catalog=overture), select **Mist Trail**, then choose **California ground squirrel** and **Show reports on map**. The preview build uses an opt-in switch and the staging validator rejects the review-only release. Production loads section shards on demand from the same static Pages release. The existing staging check caps the complete site at 18,000 files and 24 MiB per file, below the Cloudflare Pages Free limits. [Pages limits](https://developers.cloudflare.com/pages/platform/limits/)

### Overture hike-planning context

`tools/overture/context.py` adds Overture data to a finished release without changing its hash-verified files. It pins Overture `2026-11-18.0` and the Geofabrik extract at `.inputs/california-261210.osm.pbf`.

- **Area names.** Overture base land use decides which protected area or park a trail is in. At least half the trail must lie inside it. National parks come first, then state parks, conservation landscapes and reserves, wilderness, then forests, and the smaller area breaks ties. A release label that already names a park is kept unless Overture names the same park. Overture can lag OpenStreetMap, so the app shows the current name of the same OSM object, found through Overture's source record ID. The official, alternate and old names, and Overture's own name, appear as **Also known as**. John Wayne National Forest, for example, is still known as San Bernardino National Forest.
- **Trailhead facilities.** The builder keeps public parking, toilets, drinking water and information boards within 400 m of a trail. A list icon means one lies within 400 m of a trail end. A lot's spaces come from its capacity tag, or else its footprint divided by 22–45 m², the interquartile range of 739 tagged trailhead lots. Its surface comes from its own tag, or else from a single-surface service road, track or unclassified road within 30 m. That road rule agreed with 91% of tagged paved lots and 80% of unpaved ones. Through-roads would call 40% of dirt lots paved, so the rule ignores them. Toilets are outhouses unless tagged as flush or portable, or larger than 20 m².
- **Featured trails.** The home page features day hikes of 1 to 12 miles with a full wildlife guide, inside a named protected area, with parking, a toilet and drinking water mapped at a trail end. They are ranked by observer visits, one trail per area. `npm run build` writes the 24 picks to the `featured` field of `current.json`, and `tools/stage.py` checks they exist in the release. With fewer than three qualifying trails, as in the sample, the release's own overview stays.
- **Gateway towns.** The builder adds Overture localities that the Census place list lacks, such as Tuolumne Meadows and Mineral King. They are written to `tools/overture-places.json`. ZIP codes still come from the Census.

```powershell
.\.venv\Scripts\python.exe -m tools.overture.context extract
.\.venv\Scripts\python.exe -m tools.overture.context build --release PATH\TO\RELEASE
.\.venv\Scripts\python.exe -m tools.overture.context places
```

`extract` saves the California slices under `.work/overture/2026-11-18.0/context/`. `build` writes `context/<release>.json.gz`, which is committed with the source. It reads OSM names with the DuckDB spatial extension, because pyosmium does not exit cleanly on Windows. `npm run build` writes one area table and 256 small list buckets to `/trail-context-v2/<release>/`. The guide bundle also carries each trail’s facilities. The guide assigns each amenity to its nearest mapped trail end within 400 m and skips internal junctions. A release without a context file builds as before.

The scene draws lots and parked cars at their true size, with lots at least 12 pixels across. Cars show scale, not how full a lot is. Outhouses, restrooms, portable toilets, kiosks and drinking fountains are small 3D models (`src/props.ts`) built from real dimensions. They are never smaller than life, and on wider cutouts they stand as tall as a 19 m tree. They line up with the cutout's grid, turn with the terrain and take the same sunlight, so the same wall faces the same way from every orbit. The data has no building orientation. Above each parking lot and toilet, a badge on a stem carries the trail page's pictogram. Drinking fountains and information boards get no badge, to keep the scene uncluttered; their models still name them on hover. Badges always face the reader and are drawn over the trail line. Neighbouring facilities of one kind share a badge, with a stem to each, and crowded badges slide aside rather than overlap. A facility outside the cutout gets a dashed badge on the rim, notched towards it. Hovering over or tapping a badge or model names the facility.

Two review lists in `tools/overture/review/` gate what is not certain:

- `area-links.csv` proposes an official website for each area, using Overture places with a matching name. Only rows whose `approved` column holds `yes`, or a replacement `https://` URL, appear as **Before you go**. Check candidates that match by name alone. For example, Sequoia National Forest is managed by fs.usda.gov, not nps.gov/seki. A reviewed area that no trail reaches stays listed with 0 trails.
- `area-names.csv` lists areas whose current OSM name differs from Overture's. An `override` replaces the displayed name and keeps the others as aliases.

After editing either list, rebuild with `--no-review` to apply it without rewriting the lists.

On this Windows checkout, `python -m pipeline.gbif` can read the Trailcritters entry in Windows Credential Manager through Git for Windows. The download command uses `GBIF_USER` and `GBIF_PASSWORD` when both are set, which is how GitHub Actions supplies credentials. An existing download can resume from its saved job key without the password.

The scheduled workflow runs at 06:17 UTC on day one or by manual dispatch. It requires a public GitHub repository and uses only static Cloudflare Pages hosting. No accounts, billing changes or deployment are created by the local build.

1. Set the CI secret `SNAPSHOT_MANIFEST` to an HTTPS JSON URL, optionally containing `{month}` for YYYY-MM. Provide `cutoff` at month start in UTC, `sources` with dated citations, `inputs` mapping filenames to SHA-256, and `downloads` mapping filenames to HTTPS locations. Supply `firstRelease: true` only on the first run. Later builds pin the previously promoted `registry.json` and can restore it from cache or a durable snapshot URL. Preserve `next-registry.json` with the approved build. Optional `taxonRedirects` maps older species IDs to accepted IDs.
2. Include the spatial files above, `parks.gpkg` with a name field, and geographic or projected statewide elevation and cover mosaics. Pin any raster sidecars. The workflow builds the identity companion from the public archive. If using an existing audited `identity.parquet`, pin it in the manifest and keep it private.
3. The pipeline derives a taxonomy from the accepted GBIF species IDs. The optional iNaturalist taxonomy archive supplies English animal names and aliases. An optional `taxa.json` can supply curated display names, descriptions and independently licensed media. Profiles and habitat counts are calculated during the build. The sample species shard illustrates the browser fields. The audited eBird archive is excluded for missing point uncertainty.
4. Configure `GBIF_USER` and `GBIF_PASSWORD` as secrets. Run `python -m pipeline.monthly` with the same environment in a clean workspace. A saved monthly job key enables polling across attempts. For an already pinned snapshot, repeat `python -m pipeline.build --source .inputs/snapshot.json`. Confirm identical hashes and inspect coverage and exclusions before accepting a build. Production staging must contain just the complete release and current pointer.
5. Run `python tools/stage.py` on the staged build. Sample, incomplete, extra and over-budget releases fail closed. Verify runner time, disk and artifact storage, current provider quotas and free-only account settings. Review five leading species on each of 12 trails across the specified regions, record discrepancies and verify field usability on real phones. Leave the last successful deploy in place on any failure.
6. The workflow requires `FREE_ONLY_CONFIRMED=yes`, `REVIEWED_RELEASE` equal to the validated release ID, and `PAGES_PROJECT`. Keep the scoped `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` in CI secrets. It tests a preview shell, release and actual byte ranges before sending the same files to the production branch. Retain the last known-good Pages deployment and rehearse rollback before launch.

## Verification scope

The measured results, including statewide rankings, the twelve-trail comparison, park inventory review, catalog coverage and browser performance labs, are in [Research and methods](docs/research.md#verification-scope).
