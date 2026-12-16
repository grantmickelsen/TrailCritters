# TrailCritters

**[trailcritters.pages.dev](https://trailcritters.pages.dev/)** · California trails · no account needed

A wildlife field guide for California hikers: pick a trail and see what people have reported along it, where on the trail, and what is waiting at the trailhead.

## Why I built it

A park checklist tells me what lives in Yosemite. I wanted to know where to look on the hike I was actually taking, and whether I could park, find a toilet and fill a bottle before I set off. So the guide works at the level of a single trail, and for some trails, a single stretch of it. The [research memo](docs/research.md) explains the choices behind the counts.

## Try it in two minutes

1. Open [trailcritters.pages.dev](https://trailcritters.pages.dev/) and choose **Skip** on the welcome guide.
2. Under **Featured trails**, choose **Edgewood Trail**. Every page has its own link, so you can share it: [/trail/osm-w-235394508](https://trailcritters.pages.dev/trail/osm-w-235394508).
3. Under the trail name, **Edgewood Park and Nature Preserve** comes from Overture. The **East end** lists mapped parking, toilets, and water. The **West end** has no amenities in the map data. **Before you go** opens San Mateo County’s park page.
4. On the 3D terrain, the round badges mark parking lots and toilets. Hover to see a lot's estimated spaces and surface. Drag to rotate. **Map** switches to the 2D map.
5. In the **Field guide**, choose **Mammals**, then a species, to see its seasonal records, and **Spotted it!** to add it to your life list. The browser's Back button returns to the trail.
6. Search for **Bobcat** and the animal comes first. Search **Lands End** and the 3.9-mile hike through that park comes first, though its name doesn't say Lands End, ahead of the short spurs that do. **Tuolumne Meadows** or a ZIP code lists trails nearby.
7. On the home page, the sighting card shows where on one hike an animal is reported, by mile along the trail. **See where** opens those stretches on the trail.

## How it uses Overture

Overture is the hike-planning layer around each trail, from release `2026-11-18.0`:

- **Where the trail is.** Base land use names the protected area for 16,193 of 21,540 trails. The app shows the area's current name and keeps its other names, so John Wayne National Forest is still recognizable to anyone who knows it as San Bernardino National Forest.
- **What is at the trailhead.** Base infrastructure and road surfaces map parking, toilets, or drinking water near trail ends. The guide lists facilities by end. The 3D terrain draws lots with estimated spaces and surfaces, plus outhouses, information boards, and water posts.
- **Which trails to feature.** Featured trails are 1–12 mile day hikes with parking, a toilet, and water mapped near the same end, one per area, ranked by wildlife reports.
- **How to get there.** Divisions add 3,159 gateway towns, such as Tuolumne Meadows, to place search.
- **Where the wildlife was.** Transportation segments check which stretches of a named trail can carry section-level wildlife reports.

[Extraction and export scripts](tools/overture/) · [Hike-planning methods](DEVELOPMENT.md#overture-hike-planning-context) · [Section findings](reports/2026-12/overture/findings.md)

## Cuts and trade-offs

- **Fewer, real trails.** The catalog lists 21,540 trails, down from 53,600 in the first statewide release. Roads, sidewalks, placeholder names and stubs are dropped, and pieces of one trail are joined. [Curation rules](DEVELOPMENT.md#which-entries-count-as-trails).
- **Mapped is not the same as present.** A missing toilet icon is not a promise that there is no toilet.
- **Links appear only after review.** Overture places propose an official website for each area, but a link ships only after a person has reviewed it.
- **The whole-trail guide comes first.** Section-level reports qualify on 476 of 21,540 trails. Counts are reporting visits, which reflect effort, not abundance.
- **Static hosting, plus one small function.** Sightings stay in the browser, and guides you have opened work offline. Large nearby wildlife lists load when requested and are stored with the guide after opening. A Cloudflare Pages Function serves byte ranges of the trail tile and species archives.
- **eBird is left out.** Its GBIF release has no point accuracy, so its sightings can’t be tied to a trail. See [sources](sources.md).
- **California only.** Next: driving directions to the lot, closures and conditions, and more states.

## Run it locally

With Node 22.13 or later, run `npm ci` and then `npm run dev` to open the included sample. For production builds, see [DEVELOPMENT.md](DEVELOPMENT.md). Data sources and licenses are in [sources.md](sources.md).
