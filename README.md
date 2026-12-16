# TrailCritters

A wildlife and trail guide for California hikers: live conditions, reported animal sightings and trailhead details, all on an interactive 3D model of each trail.

**Live:** [trailcritters.pages.dev](https://trailcritters.pages.dev/), no account needed. Try [Edgewood Trail](https://trailcritters.pages.dev/trail/osm-w-235394508), or search for a bobcat, a park or a ZIP code.

![Edgewood Trail: the guide on the left, a 3D model of the trail with its parking lots and toilet on the right](docs/images/trail-3d.jpg)

## Why I built it

Data has never been more abundant, and map data is a good example: it's everything we can connect to a physical place. To me the product is in what you filter out and what you amplify.

I've used AllTrails, iNaturalist and the rest, and I was always let down by how little they connect. One app is about trails, the way we move through the outdoors. The other is about the animals we share it with. TrailCritters puts the two together. You can search and browse trails by what's been seen on them, see where along a hike an animal tends to show up and in which months, and check the trailhead before you drive there. The 3D view adds live weather, foliage drawn from vegetation data, and sun and wind that match the actual time and forecast.

<p>
  <img src="docs/images/search-area.jpg" width="66%" alt="Search this area: Yosemite Valley trails ranked by species reported">
  <img src="docs/images/phone-home.jpg" width="31%" alt="Phone home screen with a featured sighting card">
</p>

## Trade-offs

**One trail at a time, and fewer trails.** Park checklists already exist. I wanted the answer for the hike you're actually taking, so everything hangs off a single trail, and on 476 trails off a single stretch of it. The cost is that per-trail data is thin, so I cut the catalog hard rather than pad it. The first statewide build had 53,600 "trails". After dropping roads, sidewalks, placeholder names and short stubs, and joining pieces of the same trail, 21,540 are left. Some real trails went with them, but search and the map stopped returning junk. The numbers are reporting visits (people who reported a species there), which says more about how busy a trail is than how many animals live on it.

**Overture is the planning layer, not the wildlife source.** Overture doesn't have animals; those come from iNaturalist through GBIF. So I used Overture (release `2026-11-18.0`) for the things a hiker checks before leaving:

- the protected area each trail is in (16,193 of 21,540 trails), with old names kept, so John Wayne National Forest still matches "San Bernardino"
- parking, toilets and drinking water at each trail end, with lot size and surface on the 3D model
- 3,159 small towns and gateways, like Tuolumne Meadows, for place search

![Hovering the parking chip lists each lot with its estimated spaces and surface](docs/images/amenities.jpg)

A lot of the work went into not overstating the data. Lot surface comes from the lot's own tag, or else from an access road within 30 m. I tried using any nearby road first, and it called 40% of dirt lots paved, because the highway next to the lot is paved. A missing toilet icon means nobody mapped one, not that there isn't one. Overture also suggests an official website for each park, but a link only ships after I've checked it.

**No server.** It's a static site on Cloudflare Pages plus one small function that serves byte ranges from the big tile and species files. It's cheap and fast, guides you've opened work offline, and your life list never leaves the browser. The cost is that everything except the weather is a snapshot, rebuilt per release, and a full statewide build is a few gigabytes of processing.

**Scope.** AI makes building fast enough that I overshot what a take-home needs: 3D terrain with foliage, sun and wind, a life list, offline guides, a walking critter. With that much output, the real skill is pulling it back into one product that feels coherent, and I spent a lot of the time doing exactly that. Things I cut along the way:

- eBird, because its GBIF copy has no location accuracy, so a sighting can't be tied to a trail
- a photo-thumbnail experiment
- about 32,000 catalog entries that were roads, stubs or pieces of another trail
- section miles on trails whose pieces don't join into one path

Not built yet: driving directions to the lot, closures and conditions, and states other than California.

## What's in the repo

- [`tools/overture/`](tools/overture/): Overture extraction and export (land use, infrastructure, road surfaces, divisions)
- [`pipeline/`](pipeline/): the GBIF and iNaturalist pipeline, trail curation ([`curation.py`](pipeline/curation.py)), terrain and the release build
- [`src/`](src/): the Svelte app
- [DEVELOPMENT.md](DEVELOPMENT.md) explains the methods and production builds, [sources.md](sources.md) lists data sources and licenses, and [docs/research.md](docs/research.md) explains how the counts work.

To run it locally with the included sample data, use Node 22.13 or later: `npm ci`, then `npm run dev`.
