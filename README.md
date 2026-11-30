# First Floor Walk-through

An interactive 3D walk-through of a first-floor plan, built with [three.js](https://threejs.org)
(r160). Everything is generated in code: walls and openings from the architect's plan, furniture,
exterior, garden and hills.

![Version 1 vs version 2 lighting](docs/lighting-comparison.png)

## Versions

| | Folder | What it is |
|---|---|---|
| **v2** (current) | [`walkthrough/`](walkthrough/) | Adds baked lighting (lightmaps + furniture light grid), sky reflections, AgX tone mapping with auto exposure, bloom, real CC0 photo textures with surface relief, sheer curtains, architectural details, real CC0 3D furniture and plants, lived-in decor, reflective mirrors and glass, modelled upholstery and bedding, printed book spines, kitchen and bathroom fittings, KTX2 textures and versioned asset URLs. Needs a web server. |
| v1 | [`v1/negi-ji-walkthrough.html`](v1/negi-ji-walkthrough.html) | The single-file version. Opens straight from disk. |

## Features

- Walk the floor (WASD / arrows, mouse look), open and close doors (E), toggle ceilings & roof (C),
  room labels (L) and the mini-map (M)
- Time-of-day slider with a moving sun, live shadows and lamps that switch on room by room at dusk
- Room tour (T): glides through every room and captions its name and plan size
- Fly-around (O): flies out through the roof, orbits the house and returns
- Interior themes: Warm Scandinavian (2) and Warm walnut (3)
- Upholstery with crowned, piped cushions; beds with quilted duvets that drape over the edge,
  folded sheets, throws and pillows; a printed spine on every book
- Window glass and mirrors that reflect the room (and the sky from outside); kitchen and
  bathroom fittings, towels and toiletries
- Background loading, nearest room first, with a progress pill; every deploy is smoke-tested in a
  headless browser first and blocked on any error
- Phones and tablets: drag to look, on-screen arrows, large buttons along the bottom (a lighter
  version: no photo textures, models or bloom)

## Run v2 locally

```bash
npx serve walkthrough
```

Then open the printed address. See [`walkthrough/README.md`](walkthrough/README.md) for deployment
and for re-baking the lighting after plan changes (`walkthrough/tools/bake`).

![Materials and details](docs/materials-and-details.png)

![Real models, plants and decor](docs/models-and-clutter.jpg)

![Upholstery, bedding, books, kitchen and bath fittings, glass at night](docs/furnishings-and-fittings.jpg)

## Dependencies

three.js and its add-ons load from cdn.jsdelivr.net (pinned to 0.160.0). Textures are CC0 scans
from Poly Haven and ambientCG, stored in the repository (see
[`walkthrough/textures/CREDITS.md`](walkthrough/textures/CREDITS.md)). The 3D models are CC0 from
Poly Haven, stored as compressed GLB (see [`walkthrough/models/CREDITS.md`](walkthrough/models/CREDITS.md)).
Textures are KTX2 (Basis Universal); the meshopt decoder and the Basis transcoder load from the same
three.js CDN. The asset tools (`walkthrough/tools`) need Node.js 18+ and are not deployed.
