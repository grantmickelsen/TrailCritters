# TrailCritters

TrailCritters helps California hikers choose a trail, see what wildlife people have reported along it, and keep a personal life list.

[Open the live field guide](https://trailcritters.pages.dev/), then choose **See squirrel reports on Mist Trail**. The numbered stretches on the 3D terrain match the shared approach and the Mist Trail branch in the guide. Select a section row to focus its stretch, or choose **Map** for the 2D view. You can also search for a trail, species, city, or ZIP code.

## Why I built it

A park checklist tells me what lives in Yosemite. I wanted to know where to look on the hike I was actually taking. The Mist Trail and John Muir Trail share an approach, so grouping observations by named trail alone can hide where the reports came from.

## How it uses Overture

TrailCritters extracts Overture transportation segments and uses their source way IDs and geometry to check which stretches of a named trail can support section-level wildlife reports. The app publishes aggregate GBIF and iNaturalist visit counts on qualifying stretches. [Extraction and export scripts](tools/overture/) · [Methods and reproduction](reports/2026-12/overture/findings.md)

## Trade-offs

- Section highlights qualify on **688 of 69,723 trails**. The whole-trail guide is the default. Historical visit counts reflect reporting effort.
- The site ships static map and guide files, including compact trail bundles. Sightings stay in the browser, and opened guides can be used offline. The initial scope is California.

Run `npm ci` and `npm run dev` with Node 22.13+ to open the included sample locally. [Development and production builds](DEVELOPMENT.md) · [Data sources and licenses](sources.md)
