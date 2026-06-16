// game.js — authoritative 3D simulation for one room.
// The server owns all physics. Clients only send INPUT (a desired move
// direction + jump/dive). That makes speed/teleport cheating hard and
// guarantees every player sees the same world.

const fs = require('fs');
const path = require('path');

const LEVELS = JSON.parse(
  fs.readFileSync(path.join(__dirname, '..', 'shared', 'levels.json'), 'utf8')
).levels;

const TICK_HZ = 30;
const DT = 1 / TICK_HZ;

// Player collision box (half extents), in world units.
const PHX = 0.5, PHY = 0.9, PHZ = 0.5;
const DIVE_TIME = 0.35;     // seconds of dive boost
const DIVE_BOOST = 1.6;     // forward speed multiplier during a dive
const RACE_MAX = 150;       // seconds before a race is force-ended

function aabbOverlap(ax, ay, az, hx, hy, hz, b) {
  return Math.abs(ax - b.x) < hx + b.w / 2 &&
         Math.abs(ay - b.y) < hy + b.h / 2 &&
         Math.abs(az - b.z) < hz + b.d / 2;
}

// Current world-space box for a mover at a given tick.
function moverBox(m, t) {
  const off = Math.sin(t * m.speed) * m.range;
  const box = { x: m.x, y: m.y, z: m.z, w: m.w, h: m.h, d: m.d, id: m._id };
  box[m.axis] += off;
  return box;
}

class Game {
  constructor(levelIdx) {
    this.setLevel(levelIdx);
    this.tickCount = 0;
  }

  setLevel(idx) {
    this.levelIdx = idx;
    this.level = LEVELS[idx] || LEVELS[0];
    this.level.movers.forEach((m, i) => (m._id = i));
  }

  // Snapshot of level geometry for clients to render (sent once on race start).
  levelInfo() {
    const L = this.level;
    return {
      id: L.id, name: L.name, sky: L.sky, ground: L.ground,
      finishZ: L.finishZ, deathY: L.deathY,
      platforms: L.platforms, movers: L.movers, hazards: L.hazards
    };
  }

  spawnPlayer(p) {
    const cp = this.level.checkpoints[0];
    p.x = cp.x; p.y = cp.y; p.z = cp.z;
    p.vx = p.vy = p.vz = 0;
    p.onGround = false;
    p.groundMover = -1;
    p.cpIndex = 0;
    p.diveTimer = 0;
    p.finished = false;
    p.finishTime = 0;
    p.place = 0;
    p.input = { mx: 0, mz: 0, jump: false, dive: false };
  }

  respawn(p) {
    const cp = this.level.checkpoints[p.cpIndex] || this.level.checkpoints[0];
    p.x = cp.x; p.y = cp.y; p.z = cp.z;
    p.vx = p.vy = p.vz = 0;
    p.diveTimer = 0;
    p.onGround = false;
    p.groundMover = -1;
  }

  // Solid boxes the player collides with this tick (static + movers).
  solids(t) {
    const out = this.level.platforms.map(b => ({ ...b, id: -1 }));
    for (const m of this.level.movers) out.push(moverBox(m, t));
    return out;
  }

  step(players) {
    this.tickCount++;
    const t = this.tickCount * DT;
    const tPrev = (this.tickCount - 1) * DT;
    const L = this.level;
    const solids = this.solids(t);

    // Mover deltas so riders get carried.
    const moverDelta = L.movers.map(m => {
      const a = Math.sin(tPrev * m.speed) * m.range;
      const b = Math.sin(t * m.speed) * m.range;
      const d = { x: 0, y: 0, z: 0 };
      d[m.axis] = b - a;
      return d;
    });

    for (const p of players) {
      if (p.finished) continue;

      // Carry by mover the player stood on last tick.
      if (p.groundMover >= 0 && moverDelta[p.groundMover]) {
        const d = moverDelta[p.groundMover];
        p.x += d.x; p.y += d.y; p.z += d.z;
      }

      const inp = p.input;
      let speed = L.moveSpeed;
      if (p.diveTimer > 0) { p.diveTimer -= DT; speed *= DIVE_BOOST; }

      // Clamp client-supplied direction (anti speed-hack).
      let mx = inp.mx, mz = inp.mz;
      const mag = Math.hypot(mx, mz);
      if (mag > 1) { mx /= mag; mz /= mag; }

      p.vx = mx * speed;
      p.vz = mz * speed;

      if (inp.jump && p.onGround) {
        p.vy = L.jumpVel;
        p.onGround = false;
      }
      if (inp.dive && p.diveTimer <= 0 && p.onGround) {
        p.diveTimer = DIVE_TIME;
      }

      p.vy -= L.gravity * DT;

      // Integrate + resolve per axis.
      p.onGround = false;
      p.groundMover = -1;

      // X
      p.x += p.vx * DT;
      for (const b of solids) {
        if (aabbOverlap(p.x, p.y, p.z, PHX, PHY, PHZ, b)) {
          const push = (PHX + b.w / 2) - Math.abs(p.x - b.x);
          p.x += (p.x < b.x ? -push : push);
          p.vx = 0;
        }
      }
      // Z
      p.z += p.vz * DT;
      for (const b of solids) {
        if (aabbOverlap(p.x, p.y, p.z, PHX, PHY, PHZ, b)) {
          const push = (PHZ + b.d / 2) - Math.abs(p.z - b.z);
          p.z += (p.z < b.z ? -push : push);
          p.vz = 0;
        }
      }
      // Y
      p.y += p.vy * DT;
      for (const b of solids) {
        if (aabbOverlap(p.x, p.y, p.z, PHX, PHY, PHZ, b)) {
          if (p.vy <= 0 && p.y > b.y) {
            p.y = b.y + b.h / 2 + PHY;
            p.onGround = true;
            p.groundMover = b.id; // -1 for static, else mover index
          } else {
            p.y = b.y - b.h / 2 - PHY;
          }
          p.vy = 0;
        }
      }

      // Hazards -> respawn to last checkpoint.
      for (const h of L.hazards) {
        if (aabbOverlap(p.x, p.y, p.z, PHX, PHY, PHZ, h)) { this.respawn(p); break; }
      }

      // Fell off the world.
      if (p.y < L.deathY) this.respawn(p);

      // Advance checkpoint.
      const next = L.checkpoints[p.cpIndex + 1];
      if (next && p.z > next.at) p.cpIndex++;

      // Finish.
      if (p.z >= L.finishZ) {
        p.finished = true;
        p.vx = p.vy = p.vz = 0;
      }
    }
  }
}

module.exports = { Game, LEVELS, TICK_HZ, DT, RACE_MAX };
