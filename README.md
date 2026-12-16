# TrailCritters

**[trailcritters.pages.dev](https://trailcritters.pages.dev/)** · California trails · no account needed

I built TrailCritters, a wildlife field guide for California hikers. Pick a trail and it shows what people have reported seeing along it, where the trail is, and what is waiting at the trailhead. You can save what you spot to a life list that stays in your browser.

## Why I built it

A park checklist tells me what lives in Yosemite. I wanted to know where to look on the hike I was actually taking, and whether I could park, find a toilet and fill a bottle before I set off. So the guide works at the level of a single trail. The [research memo](docs/research.md) explains why I sometimes go further, to sections of a trail.

## Try it in two minutes

1. Open [trailcritters.pages.dev](https://trailcritters.pages.dev/) and choose **Skip** on the welcome guide.
2. Under **Featured trails**, choose **Edgewood Trail**. **View all** lists all 24 featured trails.
3. Under the trail name, find the area, **Edgewood Park and Nature Preserve**, with its other name below it. The **Parking**, **Toilet** and **Water** chips show what is mapped at a trail end. **Before you go** opens the park's official page.
4. On the 3D terrain, look for the round badges near the trail for parking and toilets, each pointing at a lot or a small building. Drinking fountains and information boards stand as small models without badges. Hover over one to name it, with a lot's estimated spaces and surface. Drag to rotate the model; the buildings turn with the terrain.
5. Choose **Map** for the 2D map. **3D terrain** brings the model back.
6. In the **Field guide**, choose **Mammals**, then a species, to see its seasonal records and **Spotted it!**, which adds it to your life list.
7. Search for **Tuolumne Meadows** to see trails near that gateway town. Search also takes trails, species such as **Bobcat**, and ZIP codes.
8. Back on the home page, the featured sighting card shows where on one hike an animal is reported, as numbered stretches on a small trail map. It picks the sighting closest to the ZIP code you gave, or rotates daily through animals often reported this month. Choose **See where** to open that species on the trail. The numbered stretches on the 3D terrain match the card, and a section row focuses its stretch.

## How it uses Overture

Overture provides the hike-planning layer around each trail, from release `2026-11-18.0`:

- **Where the trail is.** Base land use names the protected area for 16,193 of 21,540 trails. The app shows the area's current OpenStreetMap name and lists its other names, so John Wayne National Forest is still recognizable to anyone who knows it as San Bernardino National Forest.
- **What is at the trailhead.** Base infrastructure and road surfaces put parking, toilet and water icons beside 27,749 trails. The 3D terrain draws the lots, with estimated spaces and paved or dirt surfaces, along with outhouses, information boards and water posts.
- **Which trails to feature.** The 24 featured trails are well-equipped day hikes with the most wildlife sightings, one per area. They are led by Edgewood Trail, with 541 species.
- **How to get there.** Divisions add 3,159 gateway towns, such as Tuolumne Meadows, to place search.
- **Where the wildlife was.** Transportation segments check which stretches of a named trail can support section-level wildlife reports.

[Extraction and export scripts](tools/overture/) · [Hike-planning methods](DEVELOPMENT.md#overture-hike-planning-context) · [Section findings](reports/2026-12/overture/findings.md)

## Cuts and trade-offs

- **Mapped is not the same as present.** Facility icons show what is mapped, so a missing icon is not a promise that there is no toilet.
- **Links appear only after review.** Overture places propose an official website for each area, but a link appears only after a person has reviewed it. No place records ship.
- **The whole-trail guide comes first.** Section highlights qualify on only 688 of 69,723 trails. Visit counts reflect reporting effort, not abundance.
- **California only, static hosting.** There are no accounts and no server. Sightings stay in the browser, and guides you have opened work offline.
- **eBird is left out.** Its GBIF release has no point accuracy, so its sightings can't be tied to a trail. See [sources](sources.md).
- **What's next.** Driving directions to the lot, trail closures and conditions, a check of frame rate on real phones, and more states.

## Run it locally

With Node 22.13 or later, run `npm ci` and then `npm run dev` to open the included sample. For production builds, see [DEVELOPMENT.md](DEVELOPMENT.md). The research behind the guide and its verification results are in [docs/research.md](docs/research.md). Data sources and licenses are in [sources.md](sources.md).
