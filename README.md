# TrailCritters

TrailCritters helps California hikers choose a trail, see what wildlife people have reported along it, and keep a personal life list.

[Open the live field guide](https://trailcritters.pages.dev/), then choose **See Steller's Jay reports on Mist Trail**. The numbered stretches on the 3D terrain match the shared approach and the Mist Trail branch in the guide. Select a section row to focus its stretch, or choose **Map** for the 2D view. You can also search for a trail, species, city, or ZIP code.

## Why I built it

A park checklist tells me what lives in Yosemite. I wanted to know where to look on the hike I was actually taking. The Mist Trail and John Muir Trail share an approach, so grouping observations by named trail alone can hide where the reports came from.

## How it uses Overture

Overture provides the hike-planning layer around each trail:

- **Where the trail is.** Base land use names the protected area for 37,586 of 53,600 trails. The app shows the current OpenStreetMap name of that area and lists its other names, so John Wayne National Forest still appears for anyone who knows it as San Bernardino National Forest.
- **What is at the trailhead.** Base infrastructure and road surfaces put parking, toilet and water icons beside 27,749 trails. The featured trails are the well-equipped day hikes with the most wildlife sightings, one per park, led by Edgewood Trail with 541 species. The 3D terrain draws the lots, with estimated spaces and paved or dirt surfaces, alongside outhouses, information boards and water posts where they are mapped.
- **How to get there.** Divisions add 3,159 gateway towns, such as Tuolumne Meadows, to place search.
- **Where the wildlife was.** Transportation segments check which stretches of a named trail can support section-level wildlife reports. The app shows aggregate GBIF and iNaturalist visit counts on qualifying stretches.

[Extraction and export scripts](tools/overture/) · [Hike-planning context](DEVELOPMENT.md#overture-hike-planning-context) · [Section methods](reports/2026-12/overture/findings.md)

## Trade-offs

- Section highlights qualify on **688 of 69,723 trails**. The whole-trail guide is the default. Historical visit counts reflect reporting effort.
- Facility icons show what is mapped, not what exists, so a missing icon is not a promise of no toilet. Official area links appear only after a person has reviewed them.
- The site ships static map and guide files, including compact trail bundles. Sightings stay in the browser, and opened guides can be used offline. The initial scope is California.

Run `npm ci` and `npm run dev` with Node 22.13+ to open the included sample locally. [Development and production builds](DEVELOPMENT.md) · [Data sources and licenses](sources.md)
