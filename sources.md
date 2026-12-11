# Trailcritters source audit

On December 10, 2026 (California), the public GBIF API returned the following results for the first 40 occurrences per dataset with `stateProvince=California&country=US&year=2025`. Recheck with `python tools/audit_sources.py` using Python 3.12. The script reads live metadata, observations and a small archive header in memory. Its output contains field names and aggregate counts only. These samples can change and do not establish statewide counts. Record the DOI of each actual GBIF download alongside its query, cutoff and SHA-256.

## Wildlife

- [iNaturalist Research-grade Observations](https://www.gbif.org/dataset/50c9509d-22c7-4a22-a47d-8c48425ef4a7), [dataset DOI](https://doi.org/10.15468/ab3s5x), GBIF publication date 2026-11-30. The sample included CC0, CC BY and CC BY-NC records. The raw `captive_cultivated` field read `wild`, and the interpreted status read `DETECTED`. Verbatim timestamps carried offsets. None of the 40 interpreted rows supplied a nonempty `recordedByIDs` array.
- Joining the numeric suffix of `occurrenceID` to the [public iNaturalist API](https://api.inaturalist.org/v1/docs/) yielded a numeric `user.id` for all 40 rows. For 35, `obscured` was false, `geoprivacy` was null and `taxon_geoprivacy` was null or open. Five were obscured and all five had `informationWithheld` in GBIF. Eight lacked reported uncertainty. Only 22 had both clear status and positive uncertainty up to 100 m. Apply the remaining eligibility tests separately. Require a verified, versioned identity and privacy join for bulk ingestion. Keep its source fields private. Reject missing or ambiguous privacy evidence. Check photo rights independently.
- [Cornell Lab of Ornithology, EOD – eBird Observation Dataset](https://www.gbif.org/dataset/4fa7b334-ce0d-4e88-aaae-2e0c138d049e), [dataset DOI](https://doi.org/10.15468/aomfnb), CC BY 4.0, GBIF publication date 2026-10-01. All 40 records had an event ID. No sampled row included a sampling protocol or point uncertainty. In the [2025 Darwin Core archive](https://hosted-datasets.gbif.org/ebird/ebird2025.zip), the XML schema links occurrences and Humboldt extensions to events. Events carry coordinates, and the Humboldt extension has a protocol names field. **Exclude this release for missing point accuracy.** None of its three tables declares `coordinateUncertaintyInMeters`. Publish this exclusion in metadata and About. Recheck all three schemas on each release.

## Spatial inputs

Record each dated file and digest, including individual raster tiles. Review the source versions at least annually.

| Input | Provenance and release treatment |
| --- | --- |
| OpenStreetMap | [Geofabrik California](https://download.geofabrik.de/north-america/us/california.html). Credit [OpenStreetMap contributors](https://www.openstreetmap.org/copyright). Include the downloadable derived trail database and [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/) notice. |
| National Digital Trails | [USGS National Transportation Database](https://www.usgs.gov/national-geospatial-technical-operations-center/how-access-or-view-usgs-trails-dataset), public domain. Use the California transportation extract and retain permanent identifiers. |
| Boundaries | [U.S. Census Bureau cartographic boundaries](https://www.census.gov/geographies/mapping-files/time-series/geo/cartographic-boundary.2025.html), 1:500,000 states and counties. Preserve every part of STATEFP 06. |
| Ecoregions | [U.S. EPA continental Level III shapefile and metadata](https://www.epa.gov/eco-research/level-iii-and-iv-ecoregions-continental-united-states). Cite the selected file's revision. |
| Elevation | [USGS 3DEP seamless DEM](https://data.usgs.gov/datacatalog/data/USGS%3A3a81321b-c153-416f-98b7-cc8e5f0e17c3), public domain. Historical GeoTIFF names include production dates. Credit USGS for elevation and derived relief. |
| Habitat | [Zanaga et al. (2022), ESA WorldCover 10 m 2021 v200](https://doi.org/10.5281/zenodo.7254221), [CC BY 4.0 and citation instructions](https://esa-worldcover.org/en/data-access). © ESA WorldCover project 2021 / Contains modified Copernicus Sentinel data (2021) processed by ESA WorldCover consortium. |
