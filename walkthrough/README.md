# First Floor Walk-through (v2: realistic lighting)

An interactive 3D walk-through of the first-floor plan, built with three.js 0.160 (loaded from
cdn.jsdelivr.net). Version 1 is the single file `../v1/negi-ji-walkthrough.html`; this version is a
folder because it loads baked lighting files.

## Folder

```
walkthrough/
  index.html          the walk-through
  lightmaps/          baked lighting (made by tools/bake; commit and deploy these)
    lightmap.lmz      lightmaps for walls, floors, ceilings, stairs (gzip, ~1 MB)
    volume.bin        light grid for furniture (half floats)
    meta.json         layout fingerprint, scales, bake settings
  tools/bake/         the light-baking tool (not needed on the server)
```

## Run it

The page fetches its lighting files, so it must be served over HTTP. Opening `index.html` straight
from disk still works, but falls back to the previous (unbaked) lighting.

```bash
npx serve walkthrough
```

Deploy: upload the folder (without `tools/` if you like) to any static web server.
No server configuration is needed; `.lmz` and `.bin` are fetched as plain binary files.

## What the lighting does

| Feature | Where | Notes |
|---|---|---|
| Baked lighting | walls, floors, ceilings, stairs: lightmaps; furniture: light grid | sky light and each room's lamps, with occlusion and one bounce. Lamps no longer light other rooms through walls. |
| Live sun | everything | real-time shadows through the windows, follows the time slider |
| Environment lighting | glossy surfaces | reflection map rendered from the sky, refreshed with the time of day, dimmed deep indoors |
| AgX tone mapping + auto exposure | whole image | exposure adapts between indoors and outdoors |
| Bloom | desktop only | soft glow around lamps and the sun |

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
