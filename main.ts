// Exhibit A: Caught on CAM 01, Paw Still on the Mug
// A procedurally drawn 1024x1024 PNG. Node standard library only:
// a tiny software rasterizer (ellipses, polygons, capsule strokes,
// sampled beziers) rendered at 2x and box-downsampled, plus a
// hand-rolled PNG encoder (CRC32 + zlib deflate). Deterministic:
// every random-looking speckle comes from a seeded PRNG.
import { deflateSync } from "node:zlib";
import { writeFileSync, chmodSync, mkdirSync } from "node:fs";
import { join } from "node:path";

const SIZE = 1024;
const SS = 2; // supersample factor
const W = SIZE * SS;
const buf = new Uint8ClampedArray(W * W * 4);

// --- seeded PRNG (mulberry32) so reruns are byte-identical ---
let seed = 0xca7c0ffee % 0xffffffff;
function rnd(): number {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

type RGBA = [number, number, number, number];
function hex(h: string, a = 1): RGBA {
  const n = parseInt(h.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255, a];
}

// Alpha-blend one supersampled pixel.
function blend(px: number, py: number, c: RGBA): void {
  if (px < 0 || py < 0 || px >= W || py >= W) return;
  const i = (py * W + px) * 4;
  const a = c[3];
  const ia = 1 - a;
  buf[i] = c[0] * a + buf[i] * ia;
  buf[i + 1] = c[1] * a + buf[i + 1] * ia;
  buf[i + 2] = c[2] * a + buf[i + 2] * ia;
  buf[i + 3] = 255;
}

// All drawing coordinates below are in final-image (1024) space.
function fillRect(x: number, y: number, w: number, h: number, c: RGBA): void {
  const x0 = Math.round(x * SS), y0 = Math.round(y * SS);
  const x1 = Math.round((x + w) * SS), y1 = Math.round((y + h) * SS);
  for (let py = y0; py < y1; py++)
    for (let px = x0; px < x1; px++) blend(px, py, c);
}

function ellipse(cx: number, cy: number, rx: number, ry: number, c: RGBA, rot = 0): void {
  const r = Math.max(rx, ry);
  const cos = Math.cos(rot), sin = Math.sin(rot);
  const x0 = Math.floor((cx - r) * SS), x1 = Math.ceil((cx + r) * SS);
  const y0 = Math.floor((cy - r) * SS), y1 = Math.ceil((cy + r) * SS);
  for (let py = y0; py <= y1; py++) {
    for (let px = x0; px <= x1; px++) {
      const dx = px / SS - cx, dy = py / SS - cy;
      const u = (dx * cos + dy * sin) / rx;
      const v = (-dx * sin + dy * cos) / ry;
      if (u * u + v * v <= 1) blend(px, py, c);
    }
  }
}

// Ring / arc stroke: ellipse outline between angles a0..a1 (radians).
function arc(cx: number, cy: number, rx: number, ry: number, width: number, c: RGBA, a0 = 0, a1 = Math.PI * 2, rot = 0): void {
  const r = Math.max(rx, ry) + width;
  const cos = Math.cos(rot), sin = Math.sin(rot);
  const x0 = Math.floor((cx - r) * SS), x1 = Math.ceil((cx + r) * SS);
  const y0 = Math.floor((cy - r) * SS), y1 = Math.ceil((cy + r) * SS);
  for (let py = y0; py <= y1; py++) {
    for (let px = x0; px <= x1; px++) {
      const dx = px / SS - cx, dy = py / SS - cy;
      const u = dx * cos + dy * sin;
      const v = -dx * sin + dy * cos;
      const q = Math.sqrt((u / rx) ** 2 + (v / ry) ** 2);
      const dist = Math.abs(q - 1) * Math.min(rx, ry);
      if (dist > width / 2) continue;
      let ang = Math.atan2(v / ry, u / rx);
      if (ang < 0) ang += Math.PI * 2;
      let s = a0, e = a1;
      if (e < s) e += Math.PI * 2;
      const aa = ang < s && s > Math.PI ? ang + Math.PI * 2 : ang;
      if (aa >= s && aa <= e) blend(px, py, c);
    }
  }
}

function polygon(points: [number, number][], c: RGBA): void {
  let minX = 1e9, maxX = -1e9, minY = 1e9, maxY = -1e9;
  for (const [x, y] of points) {
    minX = Math.min(minX, x); maxX = Math.max(maxX, x);
    minY = Math.min(minY, y); maxY = Math.max(maxY, y);
  }
  const x0 = Math.floor(minX * SS), x1 = Math.ceil(maxX * SS);
  const y0 = Math.floor(minY * SS), y1 = Math.ceil(maxY * SS);
  for (let py = y0; py <= y1; py++) {
    const y = py / SS;
    for (let px = x0; px <= x1; px++) {
      const x = px / SS;
      let inside = false;
      for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
        const [xi, yi] = points[i];
        const [xj, yj] = points[j];
        if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi)
          inside = !inside;
      }
      if (inside) blend(px, py, c);
    }
  }
}

// Thick round-capped segment, drawn as a chain of discs.
function capsule(x1: number, y1: number, x2: number, y2: number, width: number, c: RGBA): void {
  const len = Math.hypot(x2 - x1, y2 - y1);
  const steps = Math.max(1, Math.ceil(len / 2));
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    ellipse(x1 + (x2 - x1) * t, y1 + (y2 - y1) * t, width / 2, width / 2, c);
  }
}

// Quadratic bezier stroke.
function bezier(x1: number, y1: number, cx: number, cy: number, x2: number, y2: number, width: number, c: RGBA): void {
  const steps = 60;
  let px = x1, py = y1;
  for (let i = 1; i <= steps; i++) {
    const t = i / steps, u = 1 - t;
    const x = u * u * x1 + 2 * u * t * cx + t * t * x2;
    const y = u * u * y1 + 2 * u * t * cy + t * t * y2;
    capsule(px, py, x, y, width, c);
    px = x; py = y;
  }
}

// --- 5x7 bitmap font, drawn by hand for the CCTV overlay text ---
const FONT: Record<string, string[]> = {
  A: [".###.", "#...#", "#...#", "#####", "#...#", "#...#", "#...#"],
  B: ["####.", "#...#", "#...#", "####.", "#...#", "#...#", "####."],
  C: [".####", "#....", "#....", "#....", "#....", "#....", ".####"],
  E: ["#####", "#....", "#....", "####.", "#....", "#....", "#####"],
  H: ["#...#", "#...#", "#...#", "#####", "#...#", "#...#", "#...#"],
  I: ["#####", "..#..", "..#..", "..#..", "..#..", "..#..", "#####"],
  K: ["#...#", "#..#.", "#.#..", "##...", "#.#..", "#..#.", "#...#"],
  M: ["#...#", "##.##", "#.#.#", "#.#.#", "#...#", "#...#", "#...#"],
  N: ["#...#", "##..#", "#.#.#", "#..##", "#...#", "#...#", "#...#"],
  R: ["####.", "#...#", "#...#", "####.", "#.#..", "#..#.", "#...#"],
  T: ["#####", "..#..", "..#..", "..#..", "..#..", "..#..", "..#.."],
  X: ["#...#", ".#.#.", "..#..", "..#..", "..#..", ".#.#.", "#...#"],
  b: ["#....", "#....", "####.", "#...#", "#...#", "#...#", "####."],
  h: ["#....", "#....", "####.", "#...#", "#...#", "#...#", "#...#"],
  i: ["..#..", ".....", ".##..", "..#..", "..#..", "..#..", ".###."],
  t: [".#...", ".#...", "#####", ".#...", ".#...", ".#...", "..##."],
  x: [".....", ".....", "#...#", ".#.#.", "..#..", ".#.#.", "#...#"],
  "0": [".###.", "#..##", "#.#.#", "##..#", "#...#", "#...#", ".###."],
  "1": ["..#..", ".##..", "..#..", "..#..", "..#..", "..#..", ".###."],
  "2": [".###.", "#...#", "....#", "...#.", "..#..", ".#...", "#####"],
  "3": ["#####", "...#.", "..#..", "...#.", "....#", "#...#", ".###."],
  "4": ["...#.", "..##.", ".#.#.", "#..#.", "#####", "...#.", "...#."],
  "6": [".###.", "#....", "#....", "####.", "#...#", "#...#", ".###."],
  "7": ["#####", "....#", "...#.", "..#..", "..#..", "..#..", "..#.."],
  ":": [".....", "..#..", "..#..", ".....", "..#..", "..#..", "....."],
  "-": [".....", ".....", ".....", "#####", ".....", ".....", "....."],
  ".": [".....", ".....", ".....", ".....", ".....", ".##..", ".##.."],
  " ": [".....", ".....", ".....", ".....", ".....", ".....", "....."],
};
function textWidth(s: string, scale: number): number {
  return s.length * 6 * scale - scale;
}
function drawText(s: string, x: number, y: number, scale: number, c: RGBA): void {
  let cx = x;
  for (const ch of s) {
    const g = FONT[ch] ?? FONT[" "];
    for (let r = 0; r < 7; r++)
      for (let col = 0; col < 5; col++)
        if (g[r][col] === "#")
          fillRect(cx + col * scale, y + r * scale, scale, scale, c);
    cx += 6 * scale;
  }
}
function shadowText(s: string, x: number, y: number, scale: number, c: RGBA): void {
  drawText(s, x + 3, y + 3, scale, [10, 14, 10, 0.55]);
  drawText(s, x, y, scale, c);
}

// ============================ palette ============================
const wallTop = hex("#d9e0cd"), wallBot = hex("#a9b79b");
const tileLine = hex("#8fa183", 0.55);
const counterTop = hex("#9c7350"), counterBot = hex("#6e4c30");
const fur = hex("#e8913a"), furDark = hex("#c96f22"), stripe = hex("#a85416");
const cream = hex("#fff1dc"), pink = hex("#e77a8a"), pinkDark = hex("#c94f63");
const coffee = hex("#3a2113"), coffeeLite = hex("#5d3a1e");
const mugTeal = hex("#1f7a8c"), mugDark = hex("#14586a");
const ink = hex("#2b1a10");
const white = hex("#ffffff");

// ============================ kitchen ============================
// Wall: vertical gradient.
for (let y = 0; y < 700; y++) {
  const t = y / 700;
  fillRect(0, y, SIZE, 1, [
    wallTop[0] + (wallBot[0] - wallTop[0]) * t,
    wallTop[1] + (wallBot[1] - wallTop[1]) * t,
    wallTop[2] + (wallBot[2] - wallTop[2]) * t,
    1,
  ]);
}
// Backsplash tiles.
for (let y = 96; y < 700; y += 92) fillRect(0, y, SIZE, 4, tileLine);
for (let row = 0; row < 7; row++) {
  const off = row % 2 ? 92 : 0;
  for (let x = off; x < SIZE; x += 184) fillRect(x, 96 + row * 92, 4, 92, tileLine);
}
// Shelf with jars, upper right (kept clear of the overlay labels).
fillRect(688, 238, 292, 14, hex("#7c5a3a"));
for (const [jx, jw, jh, jc] of [
  [706, 52, 84, "#c8b28a"], [772, 44, 64, "#9db3a4"],
  [830, 58, 96, "#b98d63"], [902, 46, 72, "#8fa8b8"],
] as [number, number, number, string][]) {
  fillRect(jx, 238 - jh, jw, jh, hex(jc));
  fillRect(jx - 3, 238 - jh - 12, jw + 6, 12, hex("#6e4c30"));
  fillRect(jx + 6, 238 - jh + 10, 8, jh - 24, hex("#ffffff", 0.35));
}
// Hanging utensils, upper left.
capsule(96, 156, 96, 226, 7, hex("#5d6a5a"));
ellipse(96, 252, 26, 34, hex("#7d8b7a"));
capsule(168, 156, 168, 222, 7, hex("#5d6a5a"));
polygon([[150, 222], [186, 222], [180, 290], [156, 290]], hex("#7d8b7a"));

// Counter: wood gradient + grain.
for (let y = 700; y < SIZE; y++) {
  const t = (y - 700) / (SIZE - 700);
  fillRect(0, y, SIZE, 1, [
    counterTop[0] + (counterBot[0] - counterTop[0]) * t,
    counterTop[1] + (counterBot[1] - counterTop[1]) * t,
    counterTop[2] + (counterBot[2] - counterTop[2]) * t,
    1,
  ]);
}
fillRect(0, 694, SIZE, 8, hex("#5d3f26"));
for (let i = 0; i < 46; i++) {
  const gy = 716 + rnd() * 296;
  const gx = rnd() * 900;
  capsule(gx, gy, gx + 60 + rnd() * 130, gy + (rnd() - 0.5) * 8, 3, hex("#5d3f26", 0.35));
}

// ============================ coffee spill ============================
// Puddle: layered blobs spreading from the mug toward the cat.
ellipse(700, 902, 270, 74, coffee);
ellipse(560, 884, 190, 58, coffee);
ellipse(838, 884, 170, 56, coffee);
ellipse(660, 872, 200, 50, coffeeLite, 0.9);
ellipse(760, 892, 150, 40, coffeeLite, 0.8);
ellipse(620, 862, 90, 22, hex("#8a5a30", 0.8));
// Splash droplets around the puddle.
for (const [sx, sy, sr] of [
  [452, 848, 13], [486, 918, 10], [948, 842, 12], [972, 916, 9],
  [402, 896, 8], [906, 952, 11], [540, 956, 9], [700, 966, 8],
] as [number, number, number][]) ellipse(sx, sy, sr, sr * 0.72, coffee);
// Coffee paw-print trail leading away from the puddle, bottom left.
function pawPrint(cx: number, cy: number, s: number, rot: number): void {
  ellipse(cx, cy, 17 * s, 13 * s, hex("#3a2113", 0.88), rot);
  for (const [ox, oy] of [[-20, -14], [-7, -20], [7, -20], [20, -14]] as [number, number][]) {
    const c = Math.cos(rot), sn = Math.sin(rot);
    ellipse(cx + (ox * c - oy * sn) * s, cy + (ox * sn + oy * c) * s, 6.5 * s, 8 * s, hex("#3a2113", 0.88), rot);
  }
}


// ============================ the cat ============================
const headX = 428, headY = 442;
// Tail curled around the left side, striped tip.
bezier(238, 884, 96, 884, 92, 760, 64, fur);
bezier(238, 884, 96, 884, 92, 760, 64, hex("#000000", 0));
for (const t of [0.55, 0.72, 0.88]) {
  const u = 1 - t;
  const x = u * u * 238 + 2 * u * t * 96 + t * t * 92;
  const y = u * u * 884 + 2 * u * t * 884 + t * t * 760;
  capsule(x - 26, y - 8, x + 24, y + 14, 17, stripe);
}
// Body: big sitting loaf.
ellipse(428, 824, 268, 238, fur);
ellipse(428, 856, 168, 190, cream); // chest/belly
for (const [sx, sy, rot] of [
  [206, 742, 0.5], [196, 816, 0.25], [652, 742, -0.5], [664, 822, -0.25],
] as [number, number, number][]) ellipse(sx, sy, 52, 17, stripe, rot);
// Haunches.
ellipse(238, 928, 118, 82, fur);
ellipse(620, 928, 118, 82, fur);
ellipse(238, 952, 84, 44, furDark);
ellipse(620, 952, 84, 44, furDark);
// Front paws on the counter (the innocent ones).
ellipse(356, 982, 58, 34, cream);
ellipse(502, 982, 58, 34, cream);
for (const px of [356, 502]) {
  capsule(px - 20, 962, px - 20, 992, 5, hex("#d8b98f"));
  capsule(px + 2, 960, px + 2, 994, 5, hex("#d8b98f"));
  capsule(px + 24, 962, px + 24, 992, 5, hex("#d8b98f"));
}

// Raised surrender paw (viewer left), toe beans to camera.
capsule(268, 742, 168, 592, 86, fur);
capsule(252, 700, 196, 612, 20, stripe);
ellipse(152, 548, 66, 76, fur, -0.25);
ellipse(152, 566, 34, 28, pink); // main pad
for (const [tx, ty] of [[106, 506], [140, 488], [176, 492], [202, 516]] as [number, number][])
  ellipse(tx, ty, 15, 19, pink);

// Droopy guilty ears, flattened out to the sides.
polygon([[306, 288], [104, 356], [188, 486], [296, 472]], fur);
polygon([[282, 330], [150, 374], [202, 452], [278, 440]], pink);
polygon([[550, 288], [752, 356], [668, 486], [560, 472]], fur);
polygon([[574, 330], [706, 374], [654, 452], [578, 440]], pink);

// Head: the hero, ~47% of frame width, staring straight at the lens.
ellipse(headX, headY, 242, 214, fur);
// Cheek fluff tufts.
polygon([[206, 470], [142, 520], [216, 548]], fur);
polygon([[650, 470], [714, 520], [640, 548]], fur);
polygon([[222, 560], [164, 620], [246, 622]], fur);
polygon([[634, 560], [692, 620], [610, 622]], fur);
// Forehead tabby stripes.
for (const [sx, len] of [[-96, 44], [-48, 58], [0, 64], [48, 58], [96, 44]] as [number, number][])
  capsule(headX + sx, headY - 196, headX + sx * 0.82, headY - 196 + len, 21, stripe);
// Muzzle.
ellipse(headX, headY + 118, 142, 96, cream);
ellipse(headX - 66, headY + 96, 72, 58, cream);
ellipse(headX + 66, headY + 96, 72, 58, cream);

// Wide caught eyes, locked on the camera.
for (const side of [-1, 1]) {
  const ex = headX + side * 104, ey = headY - 26;
  ellipse(ex, ey, 62, 70, white);
  ellipse(ex, ey + 4, 40, 48, hex("#d99a26")); // amber iris
  ellipse(ex, ey + 4, 17, 34, ink); // dilated pupil
  ellipse(ex - 14, ey - 20, 13, 13, white); // catchlight
  ellipse(ex + 16, ey + 22, 6, 6, hex("#ffffff", 0.85));
  arc(ex, ey, 62, 70, 9, ink, Math.PI * 1.08, Math.PI * 1.92); // upper lid line
  // Guilty brows: inner ends raised high, sloping down outward.
  capsule(headX + side * 30, ey - 124, headX + side * 162, ey - 80, 27, hex("#6e3a10"));
}
// Nose + tiny wobbly guilty mouth.
polygon([[headX - 30, headY + 74], [headX + 30, headY + 74], [headX, headY + 106]], pinkDark);
capsule(headX, headY + 104, headX, headY + 122, 7, ink);
bezier(headX, headY + 122, headX - 34, headY + 146, headX - 62, headY + 128, 8, ink);
bezier(headX, headY + 122, headX + 34, headY + 146, headX + 62, headY + 128, 8, ink);
ellipse(headX, headY + 152, 17, 13, hex("#7a2e35")); // small open "oops" mouth
// Drooping whiskers.
for (const side of [-1, 1]) {
  bezier(headX + side * 92, headY + 92, headX + side * 210, headX ? headY + 84 : 0, headX + side * 292, headY + 128, 6, hex("#ffffff", 0.9));
  bezier(headX + side * 96, headY + 116, headX + side * 214, headY + 126, headX + side * 288, headY + 182, 6, hex("#ffffff", 0.9));
  bezier(headX + side * 88, headY + 70, headX + side * 200, headY + 44, headX + side * 278, headY + 66, 6, hex("#ffffff", 0.85));
}
// Coffee drip on the forehead and cheek: the smoking gun.
ellipse(headX + 158, headY - 150, 21, 16, coffee, 0.5);
ellipse(headX + 182, headY - 132, 9, 7, coffee);
ellipse(headX + 140, headY - 128, 8, 10, coffee);
capsule(headX + 166, headY - 140, headX + 170, headY - 104, 9, coffee);
ellipse(headX + 170, headY - 96, 9, 12, coffee);

// ============================ knocked-over mug ============================
// Arm reaching right, paw still resting on the mug.
capsule(612, 768, 756, 716, 84, fur);
capsule(664, 744, 716, 722, 19, stripe);
// Mug on its side: opening to the left, coffee pouring out.
polygon([[716, 712], [902, 736], [902, 848], [716, 868]], mugTeal);
polygon([[716, 712], [902, 736], [902, 776], [716, 756]], hex("#2b93a8"));
fillRect(820, 728, 26, 126, cream); // cream band (clipped look via body tones)
polygon([[716, 756], [820, 746], [820, 776], [716, 782]], hex("#2b93a8", 0.0));
// Handle looped up over the top of the fallen mug.
bezier(838, 738, 916, 632, 920, 772, 30, mugDark);
bezier(838, 738, 916, 632, 920, 772, 17, mugTeal);
// Rim + dark coffee still inside the opening.
ellipse(716, 790, 56, 80, cream);
ellipse(716, 790, 44, 67, coffee);
ellipse(704, 756, 20, 30, coffeeLite, 0.4);
// Coffee stream from the rim down into the puddle.
polygon([[672, 824], [724, 846], [716, 918], [636, 918]], coffee);
ellipse(676, 906, 58, 26, coffee);
// The incriminating paw, draped over the top of the mug.
ellipse(796, 706, 64, 46, fur, -0.18);
for (const [tx, ty] of [[752, 726], [788, 738], [826, 736], [856, 720]] as [number, number][]) {
  ellipse(tx, ty, 17, 24, fur);
  capsule(tx, ty + 6, tx, ty + 20, 5, stripe);
}
ellipse(796, 690, 40, 24, hex("#f4a856")); // paw highlight

// Coffee paw prints escaping across the counter, clear of the caption.
pawPrint(724, 988, 0.8, -0.45);
pawPrint(648, 1002, 0.68, -0.3);

// ============================ CCTV treatment ============================
// Scanlines + sensor noise + vignette.
for (let y = 0; y < SIZE; y += 4) fillRect(0, y, SIZE, 1, [8, 12, 8, 0.05]);
for (let i = 0; i < 2600; i++) {
  const nx = rnd() * SIZE, ny = rnd() * SIZE;
  fillRect(nx, ny, 2, 2, rnd() > 0.5 ? [255, 255, 255, 0.05] : [0, 0, 0, 0.06]);
}
for (let py = 0; py < W; py++) {
  for (let px = 0; px < W; px++) {
    const dx = px / W - 0.5, dy = py / W - 0.5;
    const d = Math.sqrt(dx * dx + dy * dy);
    if (d > 0.52) blend(px, py, [6, 10, 6, Math.min(0.42, (d - 0.52) * 1.15)]);
  }
}

// Corner brackets.
const bracket = hex("#ffffff", 0.92);
for (const [bx, by, sx, sy] of [
  [34, 34, 1, 1], [990, 34, -1, 1], [34, 990, 1, -1], [990, 990, -1, -1],
] as [number, number, number, number][]) {
  fillRect(Math.min(bx, bx + sx * 92), by - 5, 92, 10, bracket);
  fillRect(bx - 5, Math.min(by, by + sy * 92), 10, 92, bracket);
}
// Labels.
shadowText("CAM 01 - KITCHEN", 72, 52, 6, white);
shadowText("20-12-2026", 72, 104, 4, hex("#ffffff", 0.85));
ellipse(820, 70, 16, 16, hex("#e8322a"));
shadowText("REC", 848, 52, 6, white);
const stamp = "21:47:03";
shadowText(stamp, SIZE - 58 - textWidth(stamp, 5), 940, 5, white);
// Caption plate, bottom left: the whole case file in two words.
fillRect(52, 928, textWidth("Exhibit A.", 6) + 40, 64, [10, 14, 10, 0.62]);
fillRect(52, 928, textWidth("Exhibit A.", 6) + 40, 5, hex("#e8322a", 0.9));
drawText("Exhibit A.", 72, 942, 6, white);

// ============================ downsample + PNG ============================
const raw = Buffer.alloc(SIZE * (1 + SIZE * 4));
for (let y = 0; y < SIZE; y++) {
  const rowOff = y * (1 + SIZE * 4);
  raw[rowOff] = 0; // filter: none
  for (let x = 0; x < SIZE; x++) {
    let r = 0, g = 0, b = 0;
    for (let dy = 0; dy < SS; dy++)
      for (let dx = 0; dx < SS; dx++) {
        const i = ((y * SS + dy) * W + x * SS + dx) * 4;
        r += buf[i]; g += buf[i + 1]; b += buf[i + 2];
      }
    const o = rowOff + 1 + x * 4, n = SS * SS;
    raw[o] = Math.round(r / n);
    raw[o + 1] = Math.round(g / n);
    raw[o + 2] = Math.round(b / n);
    raw[o + 3] = 255;
  }
}

const crcTable = new Int32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  crcTable[n] = c;
}
function crc32(data: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < data.length; i++)
    c = crcTable[(c ^ data[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}
const ihdr = Buffer.alloc(13);
ihdr.writeUInt32BE(SIZE, 0);
ihdr.writeUInt32BE(SIZE, 4);
ihdr[8] = 8; // bit depth
ihdr[9] = 6; // RGBA
const png = Buffer.concat([
  Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
  chunk("IHDR", ihdr),
  chunk("IDAT", deflateSync(raw, { level: 9 })),
  chunk("IEND", Buffer.alloc(0)),
]);

const outDir = process.env.MAKEFUN_OUTPUT_DIR || process.cwd();
mkdirSync(outDir, { recursive: true });
const outPath = join(outDir, "entry.png");
writeFileSync(outPath, png);
chmodSync(outPath, 0o644);
console.log(`wrote ${outPath} (${png.length} bytes)`);
