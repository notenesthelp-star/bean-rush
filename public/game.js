// game.js — Three.js client. Renders the 3D world, reads input, and talks
// to the authoritative server. The server owns physics; we send INPUT and
// render the positions it sends back (with interpolation for smoothness).

import * as THREE from 'three';

// ---- Server URL ----------------------------------------------------------
// Local dev: ws://localhost:8080. In production set window.SERVER_URL (see
// config.js) or pass ?server=wss://your-host in the URL.
const params = new URLSearchParams(location.search);
const SERVER_URL =
  params.get('server') ||
  window.SERVER_URL ||
  (location.hostname === 'localhost' || location.hostname === '127.0.0.1'
    ? 'ws://localhost:8080'
    : 'wss://REPLACE-WITH-YOUR-SERVER.onrender.com');
document.getElementById('serverLabel').textContent = SERVER_URL;

// ---- DOM helpers ---------------------------------------------------------
const $ = (id) => document.getElementById(id);
const show = (id) => $(id).classList.remove('hidden');
const hide = (id) => $(id).classList.add('hidden');
function screen(name) {
  ['menu', 'lobby', 'results'].forEach((s) => (s === name ? show(s) : hide(s)));
  name === 'hud' ? show('hud') : hide('hud');
}

// ---- Three.js setup ------------------------------------------------------
const canvas = $('game');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.shadowMap.enabled = true;

const scene = new THREE.Scene();
scene.background = new THREE.Color('#9fdcff');
scene.fog = new THREE.Fog('#9fdcff', 60, 220);

const camera = new THREE.PerspectiveCamera(60, innerWidth / innerHeight, 0.1, 1000);

const sun = new THREE.DirectionalLight(0xffffff, 1.4);
sun.position.set(30, 60, 10);
sun.castShadow = true;
sun.shadow.mapSize.set(1024, 1024);
sun.shadow.camera.left = -80; sun.shadow.camera.right = 80;
sun.shadow.camera.top = 80; sun.shadow.camera.bottom = -80;
sun.shadow.camera.far = 200;
scene.add(sun);
scene.add(new THREE.HemisphereLight(0xffffff, 0x444466, 0.7));

function resize() {
  renderer.setSize(innerWidth, innerHeight);
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
}
addEventListener('resize', resize);
resize();

// ---- World rendering -----------------------------------------------------
const worldGroup = new THREE.Group();
scene.add(worldGroup);
const moverMeshes = [];   // {mesh, def}
let level = null;

function box(w, h, d, color) {
  const m = new THREE.Mesh(
    new THREE.BoxGeometry(w, h, d),
    new THREE.MeshStandardMaterial({ color, roughness: 0.85 })
  );
  m.castShadow = m.receiveShadow = true;
  return m;
}

function buildWorld(lv) {
  level = lv;
  worldGroup.clear();
  moverMeshes.length = 0;
  scene.background = new THREE.Color(lv.sky);
  scene.fog.color = new THREE.Color(lv.sky);

  for (const p of lv.platforms) {
    const m = box(p.w, p.h, p.d, lv.ground);
    m.position.set(p.x, p.y, p.z);
    worldGroup.add(m);
  }
  for (const mv of lv.movers) {
    const m = box(mv.w, mv.h, mv.d, '#7a5dff');
    m.position.set(mv.x, mv.y, mv.z);
    worldGroup.add(m);
    moverMeshes.push({ mesh: m, def: mv });
  }
  for (const h of lv.hazards) {
    const m = box(h.w, h.h, h.d, '#ff2d2d');
    m.material.emissive = new THREE.Color('#661010');
    m.position.set(h.x, h.y, h.z);
    worldGroup.add(m);
  }
  // Finish gate (visual marker at finishZ).
  const gate = box(22, 0.4, 1, '#ffffff');
  gate.position.set(0, 0.4, lv.finishZ);
  worldGroup.add(gate);
  for (let i = -10; i <= 10; i += 2) {
    const post = box(0.6, 8, 0.6, i % 4 === 0 ? '#222' : '#fff');
    post.position.set(i, 4, lv.finishZ);
    worldGroup.add(post);
  }
}

function animateMovers(t) {
  for (const { mesh, def } of moverMeshes) {
    const off = Math.sin(t * def.speed) * def.range;
    mesh.position.set(def.x, def.y, def.z);
    mesh.position[def.axis] += off;
  }
}

// ---- Player avatars ------------------------------------------------------
const avatars = new Map(); // id -> { group, target, prev, lastT }

function makeBean(color) {
  const g = new THREE.Group();
  const bodyMat = new THREE.MeshStandardMaterial({ color, roughness: 0.5 });
  const limbMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(color).multiplyScalar(0.7), roughness: 0.6
  });
  const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.5, 0.7, 6, 12), bodyMat);
  body.castShadow = true; body.position.y = 0.1;
  g.add(body);
  const eye = (x) => {
    const e = new THREE.Mesh(new THREE.SphereGeometry(0.12, 12, 12),
      new THREE.MeshStandardMaterial({ color: '#fff' }));
    const pupil = new THREE.Mesh(new THREE.SphereGeometry(0.06, 8, 8),
      new THREE.MeshStandardMaterial({ color: '#111' }));
    pupil.position.z = 0.09; e.add(pupil);
    e.position.set(x, 0.45, 0.42);
    return e;
  };
  g.add(eye(-0.18), eye(0.18));
  const limb = (px, py, len) => {
    const pivot = new THREE.Group(); pivot.position.set(px, py, 0);
    const m = new THREE.Mesh(new THREE.CapsuleGeometry(0.13, len, 4, 8), limbMat);
    m.position.y = -(len / 2 + 0.13); m.castShadow = true; pivot.add(m);
    g.add(pivot); return pivot;
  };
  g.userData = {
    armL: limb(-0.52, 0.2, 0.4),   armR: limb(0.52, 0.2, 0.4),
    legL: limb(-0.22, -0.42, 0.42), legR: limb(0.22, -0.42, 0.42),
    phase: 0
  };
  return g;
}

function ensureAvatar(id, color) {
  if (avatars.has(id)) return avatars.get(id);
  const group = makeBean(color || '#5d9bff');
  scene.add(group);
  const a = { group, prev: null, target: null, lastT: 0 };
  avatars.set(id, a);
  return a;
}

function removeAvatar(id) {
  const a = avatars.get(id);
  if (a) { scene.remove(a.group); avatars.delete(id); }
}

// ---- Networking ----------------------------------------------------------
let ws = null;
let myId = null;
let isHost = false;
let selectedLevel = 0;
let playerColors = {}; // id -> color
let phase = 'menu';

function connect(name, roomCode) {
  ws = new WebSocket(SERVER_URL);
  ws.onopen = () => ws.send(JSON.stringify({ t: 'join', name, room: roomCode || '' }));
  ws.onmessage = (ev) => handle(JSON.parse(ev.data));
  ws.onclose = () => { if (phase !== 'menu') $('menuErr').textContent = 'Disconnected from server.'; };
  ws.onerror = () => { $('menuErr').textContent = 'Could not reach server. Is it running?'; };
}

function send(obj) { if (ws && ws.readyState === 1) ws.send(JSON.stringify(obj)); }

function handle(m) {
  switch (m.t) {
    case 'joined':
      myId = m.id; isHost = m.host;
      $('roomCode').textContent = m.room;
      phase = 'lobby'; screen('lobby');
      break;

    case 'lobby': {
      phase = 'lobby';
      isHost = m.players.find((p) => p.id === myId)?.host || false;
      selectedLevel = m.levelIdx;
      playerColors = {};
      m.players.forEach((p) => (playerColors[p.id] = p.color));
      renderLobby(m.players);
      break;
    }

    case 'error':
      $('menuErr').textContent = m.msg;
      $('lobbyHint').textContent = m.msg;
      break;

    case 'levelInfo':
      buildWorld(m.level);
      // Reset avatars for the new race.
      [...avatars.keys()].forEach(removeAvatar);
      break;

    case 'countdown':
      phase = 'countdown'; screen('hud');
      $('bigMsg').textContent = m.n > 0 ? m.n : 'GO!';
      if (m.n === 0) setTimeout(() => ($('bigMsg').textContent = ''), 700);
      break;

    case 'state':
      phase = 'racing';
      $('timer').textContent = m.time.toFixed(1) + 's';
      applyState(m);
      break;

    case 'placed':
      if (m.id === myId) {
        const ord = ['', '1st', '2nd', '3rd'][m.place] || m.place + 'th';
        $('bigMsg').textContent = ord + '!';
        setTimeout(() => ($('bigMsg').textContent = ''), 1800);
      }
      break;

    case 'results':
      phase = 'results'; renderResults(m); screen('results');
      break;
  }
}

// ---- State application + interpolation -----------------------------------
function applyState(m) {
  const now = performance.now();
  const seen = new Set();
  for (const p of m.players) {
    seen.add(p.id);
    const a = ensureAvatar(p.id, playerColors[p.id]);
    a.prev = a.target || { x: p.x, y: p.y, z: p.z };
    a.target = { x: p.x, y: p.y, z: p.z };
    a.prevT = a.lastT || now;
    a.lastT = now;
    a.vx = p.vx; a.vz = p.vz; a.diving = p.diving; a.ground = p.ground;
  }
  for (const id of avatars.keys()) if (!seen.has(id)) removeAvatar(id);
}

// ---- Input + camera ------------------------------------------------------
const keys = {};
addEventListener('keydown', (e) => { keys[e.code] = true; });
addEventListener('keyup', (e) => { keys[e.code] = false; });

let camYaw = 0;          // camera heading around the player
// Pointer lock: click to capture the mouse, then slide to look. Esc releases.
canvas.addEventListener('click', () => {
  if (phase === 'racing' || phase === 'countdown') canvas.requestPointerLock();
});
addEventListener('mousemove', (e) => {
  if (document.pointerLockElement === canvas) camYaw -= e.movementX * 0.0025;
});

let lastSent = { mx: 0, mz: 0, jump: false, dive: false };
let lastSendTime = 0;

function sampleInput() {
  if (phase !== 'racing' && phase !== 'countdown') return;

  if (keys['KeyQ']) camYaw += 0.03;
  if (keys['KeyE']) camYaw -= 0.03;

  // Movement direction in world space, relative to camera yaw.
  const fwd = (keys['KeyW'] || keys['ArrowUp'] ? 1 : 0) - (keys['KeyS'] || keys['ArrowDown'] ? 1 : 0);
  const strafe = (keys['KeyD'] || keys['ArrowRight'] ? 1 : 0) - (keys['KeyA'] || keys['ArrowLeft'] ? 1 : 0);
  const sin = Math.sin(camYaw), cos = Math.cos(camYaw);
  // Camera forward (into screen) points toward +Z when yaw=0.
  // forward = (sin,cos); right = (-cos,sin). (Strafe was previously inverted.)
  let mx = fwd * sin - strafe * cos;
  let mz = fwd * cos + strafe * sin;
  const mag = Math.hypot(mx, mz);
  if (mag > 1) { mx /= mag; mz /= mag; }

  const out = { t: 'input', mx, mz, jump: !!keys['Space'], dive: !!(keys['ShiftLeft'] || keys['ShiftRight']) };
  const now = performance.now();
  const changed = out.mx !== lastSent.mx || out.mz !== lastSent.mz ||
                  out.jump !== lastSent.jump || out.dive !== lastSent.dive;
  if (changed || now - lastSendTime > 100) {
    send(out);
    lastSent = { mx: out.mx, mz: out.mz, jump: out.jump, dive: out.dive };
    lastSendTime = now;
  }
}

// ---- Render loop ---------------------------------------------------------
const tmp = new THREE.Vector3();
function loop() {
  requestAnimationFrame(loop);
  const t = performance.now() / 1000;
  sampleInput();
  animateMovers(t);

  // Interpolate avatars between the last two server snapshots (~33ms apart).
  const now = performance.now();
  for (const a of avatars.values()) {
    if (!a.target) continue;
    const span = Math.max(16, a.lastT - a.prevT);
    const alpha = Math.min(1, (now - a.lastT) / span + 0.5);
    const s = a.prev || a.target;
    a.group.position.set(
      s.x + (a.target.x - s.x) * alpha,
      s.y + (a.target.y - s.y) * alpha,
      s.z + (a.target.z - s.z) * alpha
    );
    // Face direction of travel.
    const hsp = Math.hypot(a.vx || 0, a.vz || 0);
    if (hsp > 0.4) a.group.rotation.y = Math.atan2(a.vx, a.vz);
    a.group.scale.setScalar(a.diving ? 1.15 : 1);
    // Run cycle (driven by reported velocity + ground state).
    const ud = a.group.userData; if (ud) {
      const moving = hsp > 0.6 && a.ground;
      ud.phase += moving ? hsp * 0.05 : 0;
      const sw = moving ? Math.sin(ud.phase) * 0.9 : 0;
      const air = !a.ground, k = 0.3;
      const L = (g, t) => { g.rotation.x += (t - g.rotation.x) * k; };
      L(ud.legL, air ? -0.5 : sw);  L(ud.legR, air ? 0.5 : -sw);
      L(ud.armL, air ? -2.2 : -sw); L(ud.armR, air ? -2.2 : sw);
    }
  }

  // Third-person camera follows my bean.
  const me = avatars.get(myId);
  if (me) {
    const p = me.group.position;
    const dist = 11, height = 6;
    camera.position.set(
      p.x - Math.sin(camYaw) * dist,
      p.y + height,
      p.z - Math.cos(camYaw) * dist
    );
    tmp.set(p.x, p.y + 1.5, p.z);
    camera.lookAt(tmp);
  }
  renderer.render(scene, camera);
}
loop();

// ---- UI wiring -----------------------------------------------------------
$('btnCreate').onclick = () => {
  const name = $('name').value.trim() || 'Bean';
  $('menuErr').textContent = '';
  connect(name, '');
};
$('btnJoin').onclick = () => {
  const name = $('name').value.trim() || 'Bean';
  const code = $('joinCode').value.trim().toUpperCase();
  if (!code) { $('menuErr').textContent = 'Enter a room code.'; return; }
  $('menuErr').textContent = '';
  connect(name, code);
};

document.querySelectorAll('.lvl').forEach((b) => {
  b.onclick = () => { if (isHost) send({ t: 'level', idx: +b.dataset.idx }); };
});

$('btnReady').onclick = () => {
  const on = $('btnReady').dataset.on === '1';
  send({ t: 'ready', val: !on });
  $('btnReady').dataset.on = on ? '0' : '1';
  $('btnReady').textContent = on ? 'Ready' : 'Not Ready';
};
$('btnStart').onclick = () => send({ t: 'start' });
$('btnAgain').onclick = () => send({ t: 'lobby' });

function renderLobby(players) {
  document.querySelectorAll('.lvl').forEach((b) =>
    b.classList.toggle('sel', +b.dataset.idx === selectedLevel));
  document.querySelectorAll('.lvl').forEach((b) => (b.disabled = !isHost));

  const ul = $('playerList'); ul.innerHTML = '';
  for (const p of players) {
    const li = document.createElement('li');
    li.innerHTML = `<span class="dot" style="background:${p.color}"></span>
      <span>${escapeHtml(p.name)}</span>
      ${p.host ? '<span class="tag host">HOST</span>' : ''}
      ${p.ready ? '<span class="tag ready">READY</span>' : ''}`;
    ul.appendChild(li);
  }
  $('btnStart').classList.toggle('hidden', !isHost);
  $('lobbyHint').textContent = isHost
    ? 'Pick a level and start when everyone is ready.'
    : 'Waiting for the host to start…';
}

function renderResults(m) {
  $('resLevel').textContent = m.levelName;
  const ol = $('standings'); ol.innerHTML = '';
  m.standings.forEach((s) => {
    const li = document.createElement('li');
    const medal = ['🥇', '🥈', '🥉'][s.place - 1] || '';
    li.innerHTML = `<span class="dot" style="background:${s.color}"></span>
      <span>${medal} ${escapeHtml(s.name)}</span>
      <span class="time">${s.time != null ? s.time.toFixed(1) + 's' : 'DNF'}</span>`;
    ol.appendChild(li);
  });
  $('btnAgain').classList.toggle('hidden', !isHost);
}

function escapeHtml(s) {
  return s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
}
