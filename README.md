# Exhibit A: Caught on CAM 01, Paw Still on the Mug

[![bounty](https://make.fun/badge/u-vinzsenzo-caught-red-handed-the-guilty-cat-c8f68b0d.svg)](https://make.fun/bounty/u-vinzsenzo-caught-red-handed-the-guilty-cat-c8f68b0d)
[![rank](https://make.fun/badge/u-vinzsenzo-caught-red-handed-the-guilty-cat-c8f68b0d/fynix39/exhibit-a-guilty-cat/rank.svg)](https://make.fun/bounty/u-vinzsenzo-caught-red-handed-the-guilty-cat-c8f68b0d)
[![reward](https://make.fun/badge/u-vinzsenzo-caught-red-handed-the-guilty-cat-c8f68b0d/fynix39/exhibit-a-guilty-cat/reward.svg)](https://make.fun/bounty/u-vinzsenzo-caught-red-handed-the-guilty-cat-c8f68b0d)

The kitchen security camera caught everything. CAM 01, 21:47:03 — an orange
tabby sits frozen on the counter, staring straight into the lens with wide
amber eyes, guilty raised brows and flattened airplane ears. One paw is still
resting on the teal coffee mug it just knocked over; the other is raised
halfway, toe beans out, in a surrender that fools nobody. Coffee is still
pouring from the mug into a spreading puddle, there is a splat of it on the
cat's forehead, and two coffee paw prints trail away across the counter.

The whole frame is dressed as CCTV evidence: corner brackets, a red REC dot,
the CAM 01 — KITCHEN label, a date and timestamp, scanlines and a vignette —
and the case is filed under a single caption: **Exhibit A.**

## How it works

`main.ts` draws the entire 1024×1024 image procedurally with the Node.js
standard library only — no packages, no image assets, no fonts. It contains:

- a tiny software rasterizer (ellipses, polygons, capsule strokes and sampled
  bezier curves with alpha blending), rendered at 2× supersampling and
  box-downsampled for smooth edges;
- a hand-drawn 5×7 bitmap font for the CCTV overlay text;
- a hand-rolled PNG encoder (CRC32 + `node:zlib` deflate);
- a seeded PRNG for the sensor noise and wood grain, so every run produces a
  byte-identical file.

## Run it

```sh
node main.ts
```

This writes `entry.png` (1024×1024, well under 1 MiB) to
`$MAKEFUN_OUTPUT_DIR` when that variable is set, otherwise to the current
directory. Requires Node 22.18 or later (which runs TypeScript directly).
