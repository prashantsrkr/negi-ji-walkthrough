# First Floor Walk-through (v2: realistic lighting)

An interactive 3D walk-through of the first-floor plan, built with three.js 0.160 (loaded from
cdn.jsdelivr.net). Version 1 is the single file `../v1/negi-ji-walkthrough.html`; this version is a
folder because it loads baked lighting files.

## Folder

```
walkthrough/
  index.html          the walk-through
  favicon.ico         Taksha Studio mark (16, 32, 48 px); icons/ holds the PNG, home-screen icons
  site.webmanifest    name and home-screen icons for phones
  lightmaps/          baked lighting (made by tools/bake; commit and deploy these)
    lightmap.lmz      lightmaps for walls, floors, ceilings, stairs (gzip, ~0.5 MB)
    volume.bin        light grid for furniture (half floats)
    meta.json         layout fingerprint, scales, bake settings
  textures/           real CC0 texture sets, 1K KTX2 (made by tools/assets; 26.9 MB)
    textures.json     the sets, their real-world size, maps and measured quality
    CREDITS.md        source of every set (Poly Haven, ambientCG; all CC0)
  models/             real CC0 3D models, GLB with KTX2 textures (made by tools/assets; 37.1 MB)
    models.json       the models, their sizes and measured texture quality
    CREDITS.md        source of every model (Poly Haven; all CC0)
  tools/bake/         the light-baking tool (not needed on the server)
  tools/assets/       downloads the texture sets and models and encodes them (not needed on the server)
  tools/smoke/         headless smoke test of a built site (the Pages workflow runs it before deploying)
  tools/export/        SketchUp Pro export: COLLADA files with textures, for editing and for renders
  tools/stamp-versions.mjs   writes content hashes into a deployed copy of index.html
```

## Run it

The page fetches its lighting files, so it must be served over HTTP. Opening `index.html` straight
from disk still works, but falls back to the previous (unbaked) lighting.

```bash
npx serve walkthrough
```

Deploy: copy `index.html`, `lightmaps/`, `textures/` and `models/` to any static web server, then
stamp the asset versions into the copy (the GitHub Pages workflow does both):

```bash
node walkthrough/tools/stamp-versions.mjs <deployed folder>
```

Every texture, model and bake file is then requested as `file?v=<content hash>`, so a changed file
always gets a new URL and an unchanged one stays cached. On your own server, serve `index.html`
with `Cache-Control: no-cache` and everything else with a long lifetime, for example
`Cache-Control: public, max-age=31536000, immutable`. No other server configuration is needed:
`.ktx2`, `.glb`, `.lmz` and `.bin` are fetched as plain binary files.

## What the lighting does

| Feature | Where | Notes |
|---|---|---|
| Baked lighting | walls, floors, ceilings, stairs: lightmaps; furniture: light grid | sky light and each room's lamps, with occlusion and one bounce. Lamps no longer light other rooms through walls. |
| Live sun | everything | real-time shadows through the windows, follows the time slider |
| Environment lighting | glossy surfaces | reflection map rendered from the sky, refreshed with the time of day, dimmed deep indoors |
| AgX tone mapping + auto exposure | whole image | exposure adapts between indoors and outdoors |
| Contact shadows (GTAO) | desktop only | ground-truth ambient occlusion over about 1 ft: the creases where things meet (furniture on rugs, cushions against arms, books on shelves, objects on counters) that the baked light is too coarse to resolve. Glass, sheer curtains and cut-out leaves are left out of it. |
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

## Furniture, bedding, books, glass and fittings

| What | How |
|---|---|
| Sofas, lounge chairs, dining chairs, counter stools, benches | modelled upholstery: rounded, crowned cushions with a boxing seam and piping, a slight sitting dip, fine wrinkles, tapered legs. Poly Haven has no CC0 sofa, bed or dining chair in a modern style, so these are built in code (and stay CC0). |
| Beds | channel-tufted headboards, a mattress in a fitted sheet, a quilted duvet that rolls over the sides and foot and hangs in folds, a top sheet folded back, a throw across the foot, euro shams, sleeping pillows and a lumbar cushion |
| Library and living room books | a printed spine for every book (cloth hardbacks with foil titles, paperbacks, art books, leather with raised bands) from one generated atlas; page edges on top; some books lean |
| Window and door glass | Fresnel reflections: each side of a pane reflects what it faces, the room through a box-projected reflection probe or the sky from outside. Faint against a bright garden by day; the lit room shows in the dark glass at night. |
| Living room TV wall | vertical oak slats across the wall with a light strip at their foot, a beige marble panel with a rounded top corner, a slab joint and a warm LED outline, the TV and soundbar on it, a floating cream console with a smoked-glass centre and an oak top (light washing the slats below), decor of branches, vases, books and a brass sphere; a lit oak niche of shelves at the left with books, a sculpture, a frame and plants, and two slim black pendants at the right |
| Living room seating | a greige L-sofa with a chaise, a cognac leather base band and black legs, leather lumbar, houndstooth and black-line cushions and a sage knit throw over the arm; behind it a textured plaster wall with arched raised panels, a black inlay line and a round art piece (white ring, carved cognac disc, white textured disc); black hexagonal nesting coffee tables with a glass vase of money plant, brass birds and books; a marble-swirl rug, a leather floor cushion and a kentia palm in a white pot |
| Bedroom 1 | a headboard wall of vein-cut travertine slabs with LED seams, oak slats each side with slim brass wall lights, upholstered wings behind floating oak nightstands; a plain upholstered cream bed with sand and taupe cushions and a knit throw, a channel-tufted boucle bench, a textured rug, a boucle lounge chair with a travertine drum table, heavy taupe drapes over the sheers and a warm beige polished marble floor in 4 ft slabs. An L-shaped wardrobe in the south-west corner: greige doors with long black pulls, a walnut end panel and a walnut open column with lit shelves, two drawers and shoes |
| Master bedroom | a walnut-framed headboard wall around a limewashed plaster panel (baked like the walls, with a trowelled bump relief) and two cream relief canvases; walnut with a grain relief; a floating walnut platform bed with rounded corners and a low walnut headboard, cream bedding, cushions and a draped throw; floating walnut nightstands with a ceramic table lamp, books, a jug and a candle; a tiered rattan pendant whose weave glows at night; a jute rug, olive trees in stone urns (instanced leaves) and a beige polished marble floor |
| Bedroom 2 | a wide fluted light-oak headboard wall (one corrugated sheet) with a capped top lit from beneath, cylinder glass sconces and a landscape painting under a brass picture light; a floating platform bed with fluted oak sides, rounded corners and a warm glow on the floor around it, white bedding, grey and taupe cushions and a throw; rounded fluted oak nightstands with drawers, an olive tree in a white pot, a looped cream rug, boucle lounge chairs and soft beige drapes |
| Pooja | walnut slats across the back wall, backlit carved jaali panels with floral medallions at each side, a cusped arch in cream stone with a glowing outline and a backlit brass OM; a floating greige cabinet with brass knobs, a marble top and an LED beneath; a walnut step with a brass Ganesha in a marigold and jasmine garland, small brass idols, samai lamps and diyas, white flowers and plants in brass; brass bells on chains, a brass bell lantern, a lit ceiling cove, a jute rug with a brass urli of floating flowers |
| Front terrace | outside the living room, a compact jhoola (swing) turned with its back to the plant at the terrace end: a wooden-based seat with open-weave rattan arms and back and light-brown cushions, hung on rope pairs from a slim teak frame (the terrace is open to the sky); it sways gently |
| Main entrance | a walnut "1.5" door: a narrow fixed section and a wide opening leaf, with inlaid grooves that turn in concentric arcs into vertical lines and a split brass half-moon pull across the seam, a smart lock and a deep walnut frame. Facing it, an entry wall that runs the full width of the wall: walnut slat columns at both ends, a beige panel with a brass nameplate, sconce and vertical LED line, a fluted cream wall with a backlit round walnut plaque and shelf holding a Ganesha idol, an upholstered bench and a cream cabinet with walnut stadium and arch inlays and round knobs, with vases, branches and flowers |
| Lobby west wall | a crockery & pantry unit (glass display cabinets in bronze frames lit inside, with plates, glasses, carafes, jars and serveware; a fluted wood splash washed by LED; greige base cabinets with brass pulls under a stone top) and a wash-basin vanity (fluted panel, backlit oval mirror, vessel basin and brass tap, base cabinet); their LEDs come on at dusk |
| Kitchen | an arched entry outlined by a warm LED channel, clear glass globe pendants with vintage bulbs over the breakfast counter, wall units over the hob run (LED-lit open shelves, glass-front cabinets lit inside, handleless gloss cabinets, an LED strip washing the splash); a tall lit open shelf unit at the end of the breakfast counter, fluted battens on its seating side and a glowing toe-kick (all lit at dusk with the kitchen lights); a stainless French-door fridge; glass-ceramic hob with printed zones, a real undermount steel sink cut into the counter, a brass gooseneck tap, soap, a utensil crock, oil and mills, a walnut board and a tea towel on a drawer handle |
| Bedding realism | real CC0 fabric scans for relief at their true scale (Poly Haven: stretch poplin on sheets, duvets and pillowcases, wool boucle on boucle, knitted fleece on throws, velour velvet on velvets; rough linen on the rest), loaded on desktop as normal maps so cloth stays matte; piped seams on cushions and shams; fringed ends on the bed throws; every fabric without its own pattern carries a woven-fibre colour map (warp and weft, slubs, soft mottling); cushions and pillows pull into creases that fan out from their corners; duvets, folded sheets and throws share soft lumps of filling and long creases, so the layers lie on one another; cotton and linen have a softer sheen |
| Bathrooms | master bathroom layout: the double vanity on the west wall beside the shower, the WC on the north wall under the ventilator, the shower entered from its east side next to the robe hooks; vessel basins, wall-mounted spouts with levers, soap pumps, a tumbler with toothbrushes, folded towels, towels hanging on the ladders and robe hooks, a candle and a teak stool |
| Walk-in showers | in place of the tubs: wash areas lined in brown veined marble (CC0 scan, ambientCG Marble 020, toned to a grey-brown with bolder veins; lit by the cove at night) behind frameless glass with thin black profiles, square black rain heads in a dropped ceiling whose LED cove washes light down the stone at night, black bar mixers with hand showers on looped hoses, a lit recessed niche with bottles and a linear drain. The master bathroom's is broad (two heads and mixers, a floating stone bench); Bedroom 1's is a compact version in its alcove. |

Everything in this table is generated, so it shows on phones too (with lighter meshes). The hob, the
sink and the glass reflect their room through probes that refresh a few at a time as the light
changes (desktop only).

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

## Loading

The walk-through is usable at once with its generated finishes; the baked lighting, texture sets
and models arrive in the background and each one is applied the moment it lands:

- **Nearest first.** Models load three at a time, always the one closest to where you are standing
  next, so the room you are in fills in first (walk somewhere else and the order follows you).
  Texture sets load the active theme's first, then the relief and terrace sets. Sets that only
  another theme uses (oak_light, oak_veneer, terrazzo, about 7 MB) are fetched only when that theme
  is picked.
- **Loader screen, and no frozen tab.** A loader with the Taksha Studio logo, a progress bar and the
  current step shows at once (plain HTML, before any script). Behind it the house is built in steps
  that hand control back to the browser between rooms; then, once the baked lighting has set its
  shader defines and the sky's reflection map exists, every material's program is compiled and
  linked and its textures uploaded, six materials at a time with a pause in between (in parallel
  where the browser has KHR_parallel_shader_compile). The same happens again once the scans and
  models are in; then the room reflections are rendered (one probe a frame) and the loader fades to
  the start card. One unbroken run of this work used to freeze the tab long enough for browsers to
  offer to close it. Once the house itself is ready, "Enter now" skips the wait for the scans and
  models, which then finish in the background. `walkthroughEnterNow()` does the same for tests.
- **No module waterfall.** three.js (minified build) and all 21 add-on modules are `modulepreload`ed
  from the page head, instead of being discovered import by import, three round trips deep.
- **Lighter models.** The two large plant models and the encyclopedia set use 512 px textures (they
  are seen from a distance): about 7 MB less. A default desktop visit downloads about 51 MB of
  textures and models (was about 68 MB); phones download none of them.
- **Progress pill.** Under the time-of-day bar: what is still loading and how far along it is
  (by bytes), then "All finishes loaded" before it fades. A file that fails is reported there and
  its piece keeps its generated version.
- **Status for tests.** `walkthroughStatus()` in the browser console returns
  `{ bake, textures: "13/13", models: "58/58", pending, failed, done }`.

## Smoke test before every deploy

The Pages workflow builds the site, stamps the versions, then runs `tools/smoke` on the result. It
serves the folder, opens it in headless Chromium (software WebGL) as a desktop and as a phone, waits
for everything to load and fails the deploy on any page or console error, missing or failed file,
stale bake, asset that did not load, or asset requested without its version. folioi.in then keeps
the last good version; the run keeps screenshots of both passes. To run it yourself:

```bash
cd walkthrough/tools/smoke
npm ci
npx playwright install --with-deps chromium   # first time only
node smoke.mjs ../..          # the working folder; or a built, stamped copy
```

## KTX2 textures

Texture sets and the textures inside the models are KTX2 (Basis Universal UASTC with Zstandard and
pre-built mipmaps). The browser transcodes them in a worker to the GPU's own compressed format
(BC7 on most desktops), so they:

- upload without decoding on the main thread and without building mipmaps (no load-time hitches);
- use about a quarter of the GPU memory of the JPEG/WebP versions (on GPUs with BC7 or ASTC, which is
  practically every desktop and laptop);
- are never resampled or recompressed on the GPU, so what was measured is what is drawn.

**Quality rule (no compromise).** For every image the encoder measures how close the old JPEG/WebP
was to the original scan (PSNR), then picks the smallest KTX2 that is at least 1 dB closer than
that, and never below 40 dB (44 dB for normal maps). Where even the highest UASTC setting cannot
reach the floor (very noisy relief maps: linen, leather, plaster), that highest setting is used.
The measured values are in `textures/textures.json` and `models/models.json`.

| | Before (JPEG / WebP) | Now (KTX2) |
|---|---|---|
| Texture sets: download | 3.8 MB | 26.9 MB |
| Models: download | 9.0 MB | 37.1 MB |
| Faithfulness to the original scans | JPEG sets 40.4 dB, model WebP 38.5 dB (average PSNR) | 44.2 dB and 42.6 dB; every one of the 122 images is closer than before (by at least 1 dB) |

The trade-off: higher fidelity costs bytes, so the first visit downloads more. With the versioned
URLs above, later visits load everything from the browser cache.

## Export for SketchUp Pro

```
cd tools/export && npm install && npm run export
```

Opens the walk-through headless with `?export` (the furniture stays as separate pieces there, no
static batching), waits for the bake, the scans and the models, reads the scene and writes two
COLLADA files, each zipped with its textures, into `tools/export/out/` (not committed):

- `Negi_Ji_Home_edit.zip`: for working on the design. Dense pieces are simplified (meshoptimizer;
  the scanned models hardest) and plant leaves are low-poly: about 670k triangles, 17 MB.
- `Negi_Ji_Home_render.zip`: full detail, for client renders (V-Ray, Enscape, D5 and the like); only
  the scanned models are lightly simplified where it cannot show: about 2.3M triangles, 37 MB.

The run takes about a minute (2,726 pieces, 98 textures).

In SketchUp Pro: File > Import > COLLADA. Units are feet. Every piece is a named group inside a
group per category (Walls, Floors, Ceilings, Doors windows and railings, Built-in and finishes,
Furniture and decor, Soft furnishings, Plants, Lighting) inside a group per room. Textures carry
their tints and cut-outs (drawn once through three.js, so compressed scans come out as plain JPEG
or PNG). Lamps and LED strips use materials named `LIGHT_...`, to be made emissive in the renderer.
The baked lighting, shader effects (fabric relief, glass reflections) and animation do not carry
over; Soften/Smooth Edges after importing gives smooth cushions and curves.

## Change or re-download the textures and models

`tools/assets/sets.json` lists every texture set (source, asset id, real-world size, which maps);
`tools/assets/models.json` lists every model (Poly Haven id, texture size). Edit them, then:

```bash
cd walkthrough/tools/assets
npm install
npm run textures   # about 15 minutes on 4 cores; npm run textures -- <set id> re-encodes one set
npm run models     # about 10 minutes on 4 cores
```

Encoding uses the Basis Universal encoder compiled to WebAssembly (the `ktx2-encoder` package), so
no native tools are needed. Which set each theme uses is the `PHOTO.slots` table in `index.html`.
