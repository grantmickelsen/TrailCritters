<script lang="ts">
  import { root } from './data'
  import { dateLabel } from './model'
  import type { Meta } from './model'
  import { secondaryLayers } from './features'

  // Release coverage, sources, credits and downloads.
  export let meta: Meta
</script>

<div class="block about">
  <h1 tabindex="-1">About the data</h1>
  {#if meta.sample}<p>
      <strong>Sample release</strong> · The guide uses mapped trails and simulated wildlife
      sightings. Emerald Bay shows the Rubicon Trail around the bay, and Lost Coast shows
      the Punta Gorda section. Some trails include branches or gaps in the source data.
    </p>{/if}
  <p>
    Updated {dateLabel(meta.cutoff)} · {meta.coverage.trails.toLocaleString()} trails · {meta.coverage.species.toLocaleString()}
    species
  </p>
  <p>
    Badges describe how often visitors recorded a species on comparable visits. {secondaryLayers
      ? 'Season, local solar time and available weather affect the order.'
      : 'Season and local solar time affect the order.'} Selective reporting and camera use can
    skew results.
  </p>
  <h3>Wildlife records</h3>
    <a href="https://github.com/grantmickelsen/TrailCritters/releases">California wildlife reports and trail comparisons</a>
    {#if meta.statewideRankings}
      <a download href={root(meta) + meta.statewideRankings}>Download statewide species rankings by observer visits</a>
    {/if}
  <p>{meta.ebird}</p>
  {#if meta.baseline && meta.coverage.rasterTiles}
    <p>
      Terrain coverage is partial. {meta.coverage.withHabitats.toLocaleString()} trails have mapped
      habitats and {meta.coverage.withElevation.toLocaleString()} have ascent estimates. Branches
      and missing readings can prevent an estimate.
    </p>
  {/if}
  {#each meta.dois as doi}<a href={'https://doi.org/' + doi}>GBIF download · {doi}</a>{/each}
  <p>
    <a href="https://doi.org/10.15468/ab3s5x">iNaturalist Research-grade Observations</a> · CC
    BY-NC 4.0. <a href="https://doi.org/10.15468/aomfnb">Cornell Lab eBird</a> · CC BY 4.0.
  </p>
  {#if meta.sources['iNaturalist Taxonomy']}
    <p>English animal and mushroom names from the <a href="https://www.inaturalist.org/pages/developers#datasets">iNaturalist taxonomy archive</a> ·
      {meta.sources['iNaturalist Taxonomy']}.</p>
  {/if}
  <h3>{secondaryLayers ? 'Map and conditions' : 'Map and terrain'}</h3>
  <p>City and ZIP search uses California places and ZIP Code Tabulation Areas from the
    <a href="https://www.census.gov/geographies/reference-files/time-series/geo/gazetteer-files.2026.html">2026 U.S. Census Gazetteer</a>.
    Distances are approximate straight-line distances from the area’s representative point to each trail’s mapped reference point.</p>
  {#if secondaryLayers}<p>
    Where available, <a href="https://landfire.gov/vegetation">LANDFIRE 2025</a> guides
    plant type, cover and height. NASA EOSDIS <a href="https://www.earthdata.nasa.gov/gibs">GIBS</a>
    provides NOAA-20 VIIRS eight-day greenness and daily snow imagery. Clouds and gaps can
    limit coverage. Seasonal colors and modeled weather fill gaps. Individual plants, rock,
    wind and snow patches are illustrations. Check local trail reports before heading out.
  </p>{:else}<p>
    Plants, rock and seasonal snow on the terrain model are illustrations based on mapped land
    cover. Check local trail reports before heading out.
  </p>{/if}
  <p>
    Map © OpenStreetMap contributors, OpenMapTiles and OpenFreeMap. Overview relief from <a
      href="https://registry.opendata.aws/terrain-tiles/"
    >
      Terrain Tiles
    </a>.{#if secondaryLayers} Weather by <a href="https://open-meteo.com/">Open-Meteo</a> · CC BY 4.0.{/if}
  </p>
  <p>
    Terrain model derived from USGS 3DEP and
    <a href="https://doi.org/10.5281/zenodo.7254221">Zanaga et al. (2022)</a> · © ESA
    WorldCover project 2021. Contains modified Copernicus Sentinel data (2021) processed by
    ESA WorldCover consortium.
    <a href="https://creativecommons.org/licenses/by/4.0/">CC BY 4.0</a>. Relief is stylized
    and routes are projected onto a sampled surface.
  </p>
  <p>
    Trail geometry from USGS National Digital Trails and © OpenStreetMap contributors
    under <a href="https://opendatacommons.org/licenses/odbl/1-0/">ODbL 1.0</a>.
    {#if !meta.sample}Boundaries from the U.S. Census and EPA Level III ecoregions.{/if}
  </p>
  {#if meta.sources['Overture Maps']}
    <p>Section geometry from <a href="https://www.overturemaps.org/">Overture Maps Foundation</a> ·
      {meta.sources['Overture Maps']} · <a href="https://opendatacommons.org/licenses/odbl/1-0/">ODbL 1.0</a>.
      <a download href={root(meta) + meta.manifest}>Download the section data index</a>.</p>
  {/if}
  {#if meta.trailContext}
    <p>Protected-area names, trailhead parking, toilets and water, and gateway towns from
      <a href="https://www.overturemaps.org/">Overture Maps Foundation</a> base and divisions data,
      derived from © OpenStreetMap contributors under
      <a href="https://opendatacommons.org/licenses/odbl/1-0/">ODbL 1.0</a>. A missing icon means
      nothing is mapped, not that nothing is there.</p>
  {/if}
  <details>
    <summary>Download trail database · {meta.database.length} files</summary>
    {#each meta.database as path, i}<a download href={root(meta) + path}>
        Download trail geometry · {i + 1}
      </a>{/each}
  </details>
  <p>{meta.release} · Scoring v1</p>
  {#each Object.entries(meta.sources) as [key, value]}<small>{key} · {value}</small>{/each}
  <p>
    <a href={root(meta) + 'meta.json'}>Build metadata</a> ·
    <a href="/YoungSerif-LICENSE.txt">Young Serif</a>
    · <a href="/Nunito-LICENSE.txt">Nunito</a>
  </p>
</div>
