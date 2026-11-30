# First Floor Walk-through (v2: realistic lighting)

An interactive 3D walk-through of the first-floor plan, built with three.js 0.160 (loaded from
cdn.jsdelivr.net). Version 1 is the single file `../v1/negi-ji-walkthrough.html`; this version is a
folder because it loads baked lighting files.

## Folder

```
walkthrough/
  index.html          the walk-through
  lightmaps/          baked lighting (made by tools/bake; commit and deploy these)
    lightmap.lmz      lightmaps for walls, floors, ceilings, stairs (gzip, ~0.5 MB)
    volume.bin        light grid for furniture (half floats)
    meta.json         layout fingerprint, scales, bake settings
  textures/           real CC0 texture sets, 1K JPEG (made by tools/textures; ~4 MB)
    textures.json     the sets, their real-world size and maps
    CREDITS.md        source of every set (Poly Haven, ambientCG; all CC0)
  models/             real CC0 3D models, compressed GLB (made by tools/models; ~9 MB)
    models.json       the models and their sizes
    CREDITS.md        source of every model (Poly Haven; all CC0)
  tools/bake/         the light-baking tool (not needed on the server)
  tools/textures/     downloads and re-encodes the texture sets (not needed on the server)
  tools/models/       downloads and compresses the models (not needed on the server)
```

## Run it

The page fetches its lighting files, so it must be served over HTTP. Opening `index.html` straight
from disk still works, but falls back to the previous (unbaked) lighting.

```bash
npx serve walkthrough
```

Deploy: upload the folder (without `tools/` if you like) to any static web server.
No server configuration is needed; `.lmz`, `.bin` and `.glb` are fetched as plain binary files.

## What the lighting does

| Feature | Where | Notes |
|---|---|---|
| Baked lighting | walls, floors, ceilings, stairs: lightmaps; furniture: light grid | sky light and each room's lamps, with occlusion and one bounce. Lamps no longer light other rooms through walls. |
| Live sun | everything | real-time shadows through the windows, follows the time slider |
| Environment lighting | glossy surfaces | reflection map rendered from the sky, refreshed with the time of day, dimmed deep indoors |
| AgX tone mapping + auto exposure | whole image | exposure adapts between indoors and outdoors |
| Bloom | desktop only | soft glow around lamps and the sun |
| Photo textures | desktop only | real wood, marble, travertine, terrazzo, stone and terracotta per theme; the generated finishes are the fallback and the phone version |
| Surface relief | desktop only | real plaster relief on walls, ceilings and render; linen weave on upholstery; leather grain |

## Real models, plants and lived-in details (desktop)

On desktop the page swaps the drawn placeholders for real scanned models once they have loaded
(the drawn versions show until then, and stay on phones to keep them light):

| What | Model |
|---|---|
| Media consoles and the dining sideboard | Modern Wooden Cabinet (slatted walnut) |
| Library lounge chair | Mid Century Lounge Chair |
| Bedroom armchairs | Modern Arm Chair 01 |
| Living room coffee table | Coffee Table Round 01 |
| Every plant | Potted Plant 01, 02, 04 (matched to the plant's size and kind) |

Lived-in details are added on top: a fruit bowl with apples and pears, vases on the consoles,
sideboard and dining table, a carved plate, a tea set and a bowl of lemons in the kitchen, books
on the entry console, brass vases in the pooja, a clock, a photo frame and vases on the
nightstands, throw pillows on the Bedroom 2 bed and a wicker basket in the living room.

Mirrors (entry, vanities) now reflect the room: each has a small reflection probe that is
refreshed when the lighting, time of day, theme or models change, and only for mirrors near the
camera.

Models are lit by the same baked light grid as the furniture, so no re-bake is needed when they
change. Placement is the `REPLACE` calls and the `CLUTTER` list in `index.html` (MODELS section).

## Architectural details

Skirting boards, switch and socket plates, ceiling bulkheads with LED slots (lit with the night
lights) and AC grilles in the living room and bedrooms, a stone window sill, and sheer curtains on
ceiling tracks at the glass doors and the Bedroom 1 window.

The time slider, the room-by-room switching of lamps at dusk, both interior themes and the
C (ceilings & roof) toggle all keep working with the bake.

## Re-bake after changing the plan

The page fingerprints its lightmap layout. If walls, floors, ceilings or room lights change, the
old bake is ignored (the browser console says so) until you re-bake:

```bash
cd walkthrough/tools/bake
npm install
npx playwright install chromium   # first time only
npm run bake                       # a few minutes; npm run bake:quick for a fast, noisier preview
```

The tool opens the page headlessly, reads the exact geometry and lights, traces rays on every
CPU core and rewrites `lightmaps/`. Furniture moves or theme changes do not need a re-bake.

## Change or re-download the textures

`tools/textures/sets.json` lists every set (source, asset id, real-world size, which maps). Edit it,
then:

```bash
cd walkthrough/tools/textures
npm install
npm run fetch
```

Which set each theme uses is the `PHOTO.slots` table in `index.html`.

## Change or re-download the models

`tools/models/models.json` lists every model (Poly Haven id, texture size). Edit it, then:

```bash
cd walkthrough/tools/models
npm install
npm run fetch
```

Each model is downloaded as glTF and written to `models/` as one GLB with meshopt-compressed
geometry and WebP textures (about a third of the original size).
