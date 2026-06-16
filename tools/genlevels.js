// genlevels.js — authoring tool. Builds long, jump-safe 3D courses from a
// compact "node" description and emits BOTH:
//   public/levels.js   (window.LEVELS, used by solo.html + p2p.html)
//   shared/levels.json (used by the authoritative server build)
//
// Run:  node tools/genlevels.js
//
// Geometry: +Z = race direction. Boxes are CENTER {x,y,z} + SIZE {w,h,d}.
// Platform top surface = its top (we store center so top = y + h/2, h=2).
// Gaps between nodes are specified edge-to-edge, so they stay jumpable
// (jump arc clears ~6 units; keep gaps <= 6, or use a mover/elevator).

const fs = require('fs');
const path = require('path');

// Tiny deterministic RNG so decoration scatter is stable between runs.
function rng(seed) { let s = seed >>> 0; return () => (s = (s * 1664525 + 1013904223) >>> 0) / 4294967296; }

function buildLevel(meta, nodes) {
  const platforms = [], movers = [], hazards = [], checkpoints = [], decor = [];
  const rand = rng(meta.seed || 1);
  const PH = 2; // platform thickness
  let prevZ = 0, prevD = 0;

  const first = nodes[0];
  checkpoints.push({ at: -999, x: first.x || 0, y: (first.top || 0) + 3, z: 0 });

  nodes.forEach((n, i) => {
    const w = n.w || 9, d = n.d || 9, top = n.top || 0, x = n.x || 0;
    const gap = n.gap != null ? n.gap : 4.5;
    const z = i === 0 ? 0 : prevZ + prevD / 2 + gap + d / 2;

    if (n.mover) {
      movers.push({ x, y: top, z, w: n.mw || 6, h: 1, d: n.md || 6,
        axis: n.axis || 'x', range: n.range || 7, speed: n.speed || 1.2 });
    } else {
      platforms.push({ x, y: top - PH / 2, z, w, h: PH, d, ...(n.c ? { c: n.c } : {}) });
    }
    if (n.hazard) hazards.push({ x: x + (n.hx || 0), y: top + 1.6, z: z + (n.hz || 0), w: 3, h: 3, d: 3 });
    if (n.cp) checkpoints.push({ at: z - d / 2 - 1, x, y: top + 1, z });

    // Scatter themed scenery beside the path (purely visual).
    if (meta.decorTypes && i % 1 === 0) {
      const side = rand() < 0.5 ? -1 : 1;
      const t = meta.decorTypes[(rand() * meta.decorTypes.length) | 0];
      decor.push({ type: t, x: x + side * (d / 2 + 4 + rand() * 9), y: top - 1 + (t === 'cloud' || t === 'balloon' ? 6 + rand() * 8 : 0),
        z: z + (rand() * 8 - 4), s: 0.8 + rand() * 0.9 });
    }
    prevZ = z; prevD = n.mover ? (n.md || 6) : d;
  });

  const finishZ = prevZ + prevD / 2 + 6 + 7;
  platforms.push({ x: 0, y: -PH / 2, z: finishZ, w: 22, h: PH, d: 14 });

  return {
    id: meta.id, name: meta.name, theme: meta.theme,
    sky: meta.sky, ground: meta.ground, accent: meta.accent, void: meta.void,
    gravity: meta.gravity, moveSpeed: meta.moveSpeed, jumpVel: meta.jumpVel,
    spawn: { x: first.x || 0, y: (first.top || 0) + 4, z: 0 },
    finishZ, deathY: meta.deathY,
    platforms, movers, hazards, checkpoints, decor
  };
}

// ----- meandering helper: alternates x within a corridor for flow -----
function meander(n, amp, tops) {
  const out = [];
  for (let i = 0; i < n; i++) {
    out.push({ x: Math.round(Math.sin(i * 0.9) * amp), top: tops ? tops(i) : 0 });
  }
  return out;
}

// ============================ LEVEL DESIGNS ============================
const LEVELS = [];

// 1) MEADOW — easy, wide, teaches movement. ~ longer than before.
LEVELS.push(buildLevel(
  { id: 'meadow', name: 'Meadow Mayhem', theme: 'Sunny grass fields', seed: 7,
    sky: '#9fdcff', ground: '#6fcf6f', accent: '#ffd65d', void: '#3a8f4a',
    gravity: 26, moveSpeed: 8, jumpVel: 10.2, deathY: -16, decorTypes: ['tree', 'cloud', 'bush'] },
  [
    { x: 0, w: 18, d: 16 },
    { x: 0, w: 12, d: 11, gap: 4 },
    { x: -3, w: 10, d: 10, gap: 4, hazard: true },
    { x: 3, top: 1, w: 10, d: 10, gap: 4 },
    { x: 0, w: 10, d: 9, gap: 4.5, cp: true },
    { x: 4, w: 9, d: 9, gap: 4.5, hazard: true, hx: -2 },
    { x: 0, mover: true, axis: 'x', range: 5, speed: 1.0, gap: 5 },
    { x: -4, w: 9, d: 9, gap: 5 },
    { x: 0, top: 1, w: 10, d: 9, gap: 4.5, cp: true },
    { x: 3, w: 9, d: 9, gap: 4.5, hazard: true },
    { x: 0, mover: true, axis: 'y', range: 3, speed: 0.9, gap: 4.5 },
    { x: 0, w: 11, d: 10, gap: 5, cp: true },
    { x: -3, w: 10, d: 9, gap: 4.5 },
    { x: 0, w: 12, d: 11, gap: 4.5 }
  ]
));

// 2) VOLCANO — hard, narrow, fast movers, lots of hazards.
LEVELS.push(buildLevel(
  { id: 'volcano', name: 'Volcano Velocity', theme: 'Lava chasms and crumbling rock', seed: 13,
    sky: '#2a1a22', ground: '#5a1f1f', accent: '#ff8a3d', void: '#ff3b10',
    gravity: 28, moveSpeed: 8.6, jumpVel: 10.6, deathY: -18, decorTypes: ['rock', 'ember', 'pillar'] },
  [
    { x: 0, w: 16, d: 14 },
    { x: 0, w: 8, d: 8, gap: 4.5, hazard: true },
    { x: -4, w: 8, d: 8, gap: 5, cp: true },
    { x: 4, top: 1, w: 8, d: 8, gap: 5, hazard: true, hx: -2 },
    { x: 0, mover: true, axis: 'x', range: 8, speed: 1.5, gap: 5 },
    { x: 0, w: 8, d: 8, gap: 5, hazard: true },
    { x: -4, w: 7, d: 8, gap: 5, cp: true },
    { x: 0, mover: true, axis: 'y', range: 5, speed: 1.3, gap: 5 },
    { x: 4, top: 1, w: 7, d: 8, gap: 5, hazard: true },
    { x: 0, w: 8, d: 8, gap: 5, cp: true, hazard: true, hx: 2 },
    { x: -4, w: 7, d: 8, gap: 5 },
    { x: 0, mover: true, axis: 'x', range: 10, speed: 1.7, gap: 5 },
    { x: 4, w: 8, d: 8, gap: 5, hazard: true },
    { x: 0, w: 9, d: 9, gap: 5, cp: true },
    { x: 0, w: 9, d: 9, gap: 4.5, hazard: true },
    { x: -3, w: 9, d: 9, gap: 4.5 },
    { x: 0, w: 10, d: 10, gap: 4.5 }
  ]
));

// 3) SKY ISLANDS — medium, floaty, elevators and height changes.
LEVELS.push(buildLevel(
  { id: 'sky', name: 'Sky Islands', theme: 'Floating islands above the clouds', seed: 21,
    sky: '#bfe6ff', ground: '#e7f3ff', accent: '#ff7de0', void: '#cfe9ff',
    gravity: 23, moveSpeed: 8, jumpVel: 10.6, deathY: -22, decorTypes: ['cloud', 'balloon', 'crystal'] },
  [
    { x: 0, w: 16, d: 14, c: '#ffffff' },
    { x: 0, top: 1, w: 10, d: 9, gap: 4.5 },
    { x: -3, top: 2, w: 9, d: 9, gap: 4.5, cp: true },
    { x: 3, mover: true, axis: 'y', range: 4, speed: 0.9, gap: 4.5 },
    { x: 0, top: 3, w: 9, d: 9, gap: 4.5, hazard: true },
    { x: -4, top: 2, w: 9, d: 9, gap: 5, cp: true },
    { x: 0, mover: true, axis: 'x', range: 6, speed: 1.1, gap: 5 },
    { x: 4, top: 3, w: 9, d: 9, gap: 5 },
    { x: 0, top: 4, w: 9, d: 9, gap: 4.5, cp: true, hazard: true },
    { x: -3, top: 2, w: 9, d: 9, gap: 5 },
    { x: 0, mover: true, axis: 'y', range: 5, speed: 1.0, gap: 5 },
    { x: 3, top: 1, w: 10, d: 9, gap: 5, cp: true },
    { x: 0, top: 0, w: 10, d: 9, gap: 4.5, hazard: true },
    { x: 0, top: 0, w: 11, d: 10, gap: 4.5 }
  ]
));

// 4) NEON RUSH — hardest, narrow neon platforms, many movers.
LEVELS.push(buildLevel(
  { id: 'neon', name: 'Neon Rush', theme: 'Synthwave night circuit', seed: 33,
    sky: '#0c0420', ground: '#1b1140', accent: '#22e6ff', void: '#2a0a4a',
    gravity: 27, moveSpeed: 9, jumpVel: 10.8, deathY: -20, decorTypes: ['pillar', 'crystal', 'ring'] },
  [
    { x: 0, w: 15, d: 13, c: '#241a55' },
    { x: 0, w: 7, d: 8, gap: 5, hazard: true },
    { x: -4, w: 7, d: 8, gap: 5, cp: true },
    { x: 4, mover: true, axis: 'x', range: 9, speed: 1.7, gap: 5 },
    { x: 0, w: 7, d: 8, gap: 5, hazard: true, hx: 2 },
    { x: -4, top: 1, w: 6, d: 8, gap: 5, cp: true },
    { x: 0, mover: true, axis: 'y', range: 5, speed: 1.4, gap: 5 },
    { x: 4, w: 7, d: 8, gap: 5, hazard: true },
    { x: 0, mover: true, axis: 'x', range: 11, speed: 1.9, gap: 5 },
    { x: -4, w: 7, d: 8, gap: 5, cp: true, hazard: true },
    { x: 4, top: 1, w: 6, d: 8, gap: 5 },
    { x: 0, mover: true, axis: 'x', range: 8, speed: 2.0, gap: 5 },
    { x: -3, w: 7, d: 8, gap: 5, hazard: true },
    { x: 3, w: 7, d: 8, gap: 5, cp: true },
    { x: 0, mover: true, axis: 'y', range: 6, speed: 1.6, gap: 5 },
    { x: 0, w: 8, d: 9, gap: 5, hazard: true },
    { x: -3, w: 8, d: 9, gap: 4.5, cp: true },
    { x: 0, w: 9, d: 10, gap: 4.5 }
  ]
));

// ============================ EMIT FILES ==============================
const root = path.join(__dirname, '..');
// Server expects { levels: [...] }; browser clients expect the array directly.
fs.writeFileSync(path.join(root, 'shared', 'levels.json'),
  JSON.stringify({ levels: LEVELS }, null, 2) + '\n');
fs.writeFileSync(path.join(root, 'public', 'levels.js'),
  '// AUTO-GENERATED by tools/genlevels.js — do not edit by hand.\n' +
  'window.LEVELS = ' + JSON.stringify(LEVELS) + ';\n');

LEVELS.forEach(L => console.log(
  `${L.name.padEnd(18)} platforms:${String(L.platforms.length).padStart(2)} ` +
  `movers:${L.movers.length} hazards:${L.hazards.length} ` +
  `checkpoints:${L.checkpoints.length} decor:${String(L.decor.length).padStart(2)} ` +
  `finishZ:${L.finishZ}`));
console.log('\nWrote public/levels.js and shared/levels.json');
