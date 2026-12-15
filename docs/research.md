# TrailCritters research and methods

This memo holds the research behind the [README](../README.md): why the guide works at trail and section level, how the wildlife sections are qualified, and what has been measured. Build commands live in [DEVELOPMENT.md](../DEVELOPMENT.md). Source provenance and licenses live in [sources.md](../sources.md).

## Why sections, not just named trails

A park checklist tells me what lives in Yosemite. I wanted to know where to look on the hike I was actually taking. The Mist Trail and John Muir Trail share an approach, so grouping observations by named trail alone can hide where the reports came from.

Overture transportation segments check which stretches of a named trail can support section-level wildlife reports. The app shows aggregate GBIF and iNaturalist visit counts on qualifying stretches. In the guide, the numbered stretches on the 3D terrain match the shared approach and the Mist Trail branch. Selecting a section row focuses its stretch, and **Map** switches to the 2D view.

Section highlights qualify on **688 of 69,723 trails**, so the whole-trail guide is the default. Historical visit counts reflect reporting effort. The [Overture section findings](../reports/2026-12/overture/findings.md) give the decision, geometry coverage, the Mist Trail and John Muir Trail counts, and reproduction commands. The build steps are in [Overture wildlife sections](../DEVELOPMENT.md#overture-wildlife-sections).

## Overture hike-planning methods

The area, trailhead facility, featured-trail and gateway-town rules are documented with their build commands in [Overture hike-planning context](../DEVELOPMENT.md#overture-hike-planning-context). That section covers the area precedence order, the 400 m facility radius, the lot-capacity and road-surface estimates and their measured agreement with tagged lots, the featured-trail criteria, and the two human review lists.

## Verification scope

The December [statewide occurrence rankings](../reports/2026-12/statewide-species.csv) use 4,383,210 qualifying occurrences from the 8,475,996-record GBIF download. In the [twelve-trail comparison](../reports/2026-12/summary.md), 14,441 of 14,447 candidates across the focal trails and statewide comparison sample passed independent iNaturalist checks. Four failed the privacy check, one failed the research-grade or wild-status check, and one had a different taxon. The [park inventory review](../reports/2026-12/inventory-review.md) documents the matches and gaps.

The earlier local California catalog has 69,708 named trail entries and nine map archives. The December production catalog has 69,723 entries and 35,307 whole-trail wildlife guides. The [Overture findings](../reports/2026-12/overture/findings.md) give the separately measured geometry and wildlife section coverage, hosting asset checks and local reproduction commands.

The [December browser and performance checks](../reports/2026-12/performance.md) cover mobile touch, cold statewide search and movement timing. The measurements below describe earlier preview builds.

An initial 20-run lab on sample build `sample-2026-12-b7cfba10adb8` used Chrome 158.0.8127.108 on Windows, an empty context settled for 1.6 seconds before each navigation, disabled service workers, 4× CPU slowdown, 9/1.5 Mbps and 150 ms latency. The first visible locally rendered California map and trail overview took 1,033 ms p75 at 1280 × 800 and 1,028 ms at 390 × 844. Warm suggestions took 30 and 33 ms. Warm trail cards took 49 and 52 ms. These measurements exclude browser startup. The overview precedes detailed vector tiles. The phone-size run is desktop emulation. A full-scale performance signoff still needs cold shard measurements, dense urban pan and frame traces, weather latency, mobile Chrome and Safari.

On the final sample release `sample-2026-12-d2259fd157ba`, the application and worker together measured about 59 KB gzip. MapLibre added about 285 KB separately. The local dual-catalog preview contained 945 files totalling 456,616,599 bytes, with a largest file of 3,912,768 bytes. The local server returned HTTP 206 with exactly 127 bytes for a 0–126 request. The [California preview report](../reports/california-preview.json) records source checksums and partial terrain coverage at validation time. The background job writes progress to `.work/terrain.log` and errors to `.work/terrain.err`.

Run `node tools/movement-lab.mjs` with the preview running. The test uses the same throttling, a warm statewide California Quail query, reduced motion, 20 short pans and a five-second pan with simultaneous list scroll. The [desktop trace](../reports/movement-1280.json) and [phone-width trace](../reports/movement-390.json) show move-end to the next ranked list at 44 and 56 ms p75 respectively, with zero forecast requests. The frame-rate target remains open. Chrome with software WebGL delivered 158 and 159 frames in five seconds. Respectively 100% and 99.4% of the sampled intervals exceeded 16.7 ms. Even an empty page in this environment averaged under 50 fps. Repeat on real 60 Hz hardware before release.
