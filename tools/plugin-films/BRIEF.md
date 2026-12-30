# Films for Kacey's plugin shop

Kacey is a personal assistant app (Czech, one owner, runs on their own machine). Its parts are plugins. We design a shop where
plugins stand side by side as **square tiles**; each tile shows a picture and plays a short film when pointed at, and the
plugin's page shows the same film large. One film per plugin: a simple show of what it does, understood without sound or manual.

Folder: tools/plugin-films
Yours: only `films/<id>.js` for the ids you were given. Do not change kit.js, kit.css, boot.js, render.mjs or other films.
Read first: `kit.js` (all helpers), `kit.css`, `films/tasks.js` (the sample; look at `out/tasks-day-sheet.png`), then the plugin
itself in plugins/<id>
(manifest description, README, what client/ draws) and what DESIGN.md there says of its parts. Read only, change nothing in the repository,
commit nothing, contact no host. The film must show what the plugin REALLY does and looks like, never an invented feature.

## Form
- 640×640, 7–9 s, a seamless loop (first and last frame alike: near-empty stage, or the same picture). No sound, no voice.
- `export default { seconds, poster, build() { …make elements…; return (t) => { …place everything for time t… }; } }`. A frame depends
  on `t` ALONE (it is drawn out of order): no timers, no CSS animation/transition, no Math.random, no state kept between calls.
  Every property you animate is set in every frame, for every t. build may be async.
- One story, three beats: what you do → what Kacey does → what you have. One caption per beat at the foot (`caps`), Czech, plain, informal ty,
  at most 26 letters with correct diacritics, no exclamation marks, no emoji. The film must be clear even with the captions covered.
- `poster` = the moment that stands on the tile all day at 160–200 px. It must be ONE bold picture that says the plugin at a glance and
  differs from the others in silhouette: huge shapes, at most three words. Not "another window with rows" unless the plugin is exactly that.
  Check the small poster at the right of the sheet: would someone recognise the plugin from it?

## Look (Signál)
- Black stage, white ink, ONE accent `var(--acc)` used only as a fill (blue by day, rust in the evening; never as text or a thin line on black),
  grey `var(--ink2)`, edges `var(--line2)`. Pixel edges `--px1`, `--px2` only as thin offset edges of big drawings, sparingly. Kacey is her star (`star()`).
  Only these tokens, so both looks work; other colours only where the plugin has data colours (DESIGN.md "Data colours", lamp light, photos you draw).
- Square corners, no shadows, no gradients except light itself, no glow, no glass. Handjet (`.pix`) for numbers, times and titles; Instrument Sans else.
- Smallest text 26 px. Nothing cut off or overlapping by accident, 32 px of margin. Text on accent or on white must stay readable
  (grey text on the accent is not).
- Movement: things travel, open, stamp, stack, snap in pixel steps; confident and quick, then still long enough to read (a caption ≥ 1.6 s).
  Be inventive: scale jumps, a shape that turns into the next one, a cut on action, the clock running fast. Not a slideshow of fades.
- Made-up, harmless content only: invented first names, no real people, brands, addresses or faces.

## Work
`node render.mjs <id> sheet both` draws 12 moments and the poster (about 15 s); look at the picture with Read, judge it hard, improve; expect
3–5 rounds. For fine timing draw single moments the same way. When happy: `node render.mjs <id> video both` (day and evening .mp4, .webp,
-poster.png in out/; about a minute; use run_in_background or a timeout of 180000). Check that the files exist (`ls -la out/<id>*`), and
that each .webp is under 900 kB. One render at a time per agent, the computer is shared.

Report under 200 words: the model you run as, for each film one Czech sentence of what it shows, its seconds, and anything unsure or imperfect.

## After the films
`node posters.mjs <id…>` redraws the tile pictures without the caption. `notifications` is then cropped to 600×600 and scaled back,
so its white frame is not taken for the mark of a chosen tile. `canvas/gen.py` writes the design canvas (urls.json = the uploaded
pictures); `python gen.py local` takes them from out/, `look.py` makes pages to look at in a browser.
`install.py` copies the finished films, the tile pictures and the texts of `canvas/data.py` into `plugins/<id>/shop/` and the manifests.
