// index.js — WebSocket game server. Hosts rooms, runs the authoritative
// race loop, and broadcasts state. Deploy this to Render/Railway/Fly
// (NOT Vercel — Vercel has no persistent WebSockets).

const http = require('http');
const { WebSocketServer } = require('ws');
const { Game, LEVELS, TICK_HZ, RACE_MAX } = require('./game');

const PORT = process.env.PORT || 8080;
const COLORS = ['#ff5d5d', '#5d9bff', '#5dff8f', '#ffd65d', '#c97dff', '#ff9d4d', '#4de1ff', '#ff7de0'];

const rooms = new Map(); // code -> Room

// Tiny HTTP server so the host's health checks pass; WS upgrades on top.
const server = http.createServer((req, res) => {
  res.writeHead(200, { 'content-type': 'text/plain' });
  res.end('beans game server ok');
});
const wss = new WebSocketServer({ server });

function makeCode() {
  let code;
  do {
    code = Array.from({ length: 4 }, () =>
      'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'[Math.floor(Math.random() * 32)]).join('');
  } while (rooms.has(code));
  return code;
}

class Room {
  constructor(code) {
    this.code = code;
    this.players = new Map(); // ws -> player
    this.phase = 'lobby';     // lobby | countdown | racing | results
    this.levelIdx = 0;
    this.game = null;
    this.hostWs = null;
    this.loop = null;
    this.countdown = 0;
    this.raceStart = 0;
    this.finishCount = 0;
  }

  list() {
    return [...this.players.values()].map(p => ({
      id: p.id, name: p.name, color: p.color, ready: p.ready,
      host: p.ws === this.hostWs
    }));
  }

  broadcast(msg) {
    const s = JSON.stringify(msg);
    for (const p of this.players.values())
      if (p.ws.readyState === 1) p.ws.send(s);
  }

  sendLobby() {
    this.broadcast({ t: 'lobby', players: this.list(), levelIdx: this.levelIdx,
      levelName: LEVELS[this.levelIdx].name, phase: this.phase });
  }

  add(ws, name) {
    const id = Math.random().toString(36).slice(2, 9);
    const color = COLORS[this.players.size % COLORS.length];
    const p = { ws, id, name: name.slice(0, 14) || 'Bean', color, ready: false };
    this.players.set(ws, p);
    if (!this.hostWs) this.hostWs = ws;
    ws.send(JSON.stringify({ t: 'joined', id, room: this.code,
      host: ws === this.hostWs }));
    this.sendLobby();
    return p;
  }

  remove(ws) {
    const p = this.players.get(ws);
    if (!p) return;
    this.players.delete(ws);
    if (ws === this.hostWs) this.hostWs = this.players.keys().next().value || null;
    if (this.players.size === 0) { this.stop(); rooms.delete(this.code); return; }
    this.sendLobby();
  }

  tryStart(ws) {
    if (ws !== this.hostWs || this.phase !== 'lobby') return;
    const ps = [...this.players.values()];
    if (ps.length === 0 || !ps.every(p => p.ready)) {
      this.broadcast({ t: 'error', msg: 'All players must ready up first.' });
      return;
    }
    this.beginCountdown();
  }

  beginCountdown() {
    this.phase = 'countdown';
    this.game = new Game(this.levelIdx);
    for (const p of this.players.values()) this.game.spawnPlayer(p);
    this.broadcast({ t: 'levelInfo', level: this.game.levelInfo(), levelIdx: this.levelIdx });
    this.countdown = 3;
    this.broadcast({ t: 'countdown', n: this.countdown });
    this.cdTimer = setInterval(() => {
      this.countdown--;
      if (this.countdown > 0) {
        this.broadcast({ t: 'countdown', n: this.countdown });
      } else {
        clearInterval(this.cdTimer);
        this.broadcast({ t: 'countdown', n: 0 }); // "GO"
        this.beginRace();
      }
    }, 1000);
  }

  beginRace() {
    this.phase = 'racing';
    this.raceStart = Date.now();
    this.finishCount = 0;
    this.loop = setInterval(() => this.tick(), 1000 / TICK_HZ);
  }

  tick() {
    const players = [...this.players.values()];
    const before = players.filter(p => p.finished).length;
    this.game.step(players);

    // Assign placements as players cross the line.
    for (const p of players) {
      if (p.finished && !p.place) {
        this.finishCount++;
        p.place = this.finishCount;
        p.finishTime = (Date.now() - this.raceStart) / 1000;
        this.broadcast({ t: 'placed', id: p.id, place: p.place, time: p.finishTime });
      }
    }

    const elapsed = (Date.now() - this.raceStart) / 1000;
    this.broadcast({
      t: 'state',
      time: elapsed,
      players: players.map(p => ({
        id: p.id, x: +p.x.toFixed(2), y: +p.y.toFixed(2), z: +p.z.toFixed(2),
        vx: +p.vx.toFixed(2), vz: +p.vz.toFixed(2),
        ground: p.onGround, diving: p.diveTimer > 0, finished: p.finished
      }))
    });

    const allDone = players.length > 0 && players.every(p => p.finished);
    if (allDone || elapsed > RACE_MAX) this.endRace();
  }

  endRace() {
    clearInterval(this.loop); this.loop = null;
    this.phase = 'results';
    const standings = [...this.players.values()]
      .map(p => ({ id: p.id, name: p.name, color: p.color,
        place: p.place || 999, time: p.finished ? p.finishTime : null }))
      .sort((a, b) => a.place - b.place);
    this.broadcast({ t: 'results', standings, levelName: LEVELS[this.levelIdx].name });
  }

  backToLobby(ws) {
    if (ws !== this.hostWs) return;
    this.phase = 'lobby';
    for (const p of this.players.values()) p.ready = false;
    this.sendLobby();
  }

  stop() {
    if (this.loop) clearInterval(this.loop);
    if (this.cdTimer) clearInterval(this.cdTimer);
  }
}

wss.on('connection', (ws) => {
  ws.room = null;
  ws.on('message', (raw) => {
    let m; try { m = JSON.parse(raw); } catch { return; }

    if (m.t === 'join') {
      let code = (m.room || '').toUpperCase().trim();
      let room;
      if (code) {
        room = rooms.get(code);
        if (!room) return ws.send(JSON.stringify({ t: 'error', msg: 'Room not found.' }));
        if (room.phase !== 'lobby') return ws.send(JSON.stringify({ t: 'error', msg: 'Match in progress.' }));
      } else {
        code = makeCode();
        room = new Room(code);
        rooms.set(code, room);
      }
      ws.room = room;
      room.add(ws, m.name || 'Bean');
      return;
    }

    const room = ws.room;
    if (!room) return;
    const p = room.players.get(ws);
    if (!p) return;

    switch (m.t) {
      case 'ready':
        p.ready = !!m.val; room.sendLobby(); break;
      case 'level':
        if (ws === room.hostWs && room.phase === 'lobby') {
          room.levelIdx = Math.max(0, Math.min(LEVELS.length - 1, m.idx | 0));
          room.sendLobby();
        }
        break;
      case 'start':  room.tryStart(ws); break;
      case 'lobby':  room.backToLobby(ws); break;
      case 'input':
        if (p.input) {
          p.input.mx = Math.max(-1, Math.min(1, +m.mx || 0));
          p.input.mz = Math.max(-1, Math.min(1, +m.mz || 0));
          p.input.jump = !!m.jump;
          p.input.dive = !!m.dive;
        }
        break;
    }
  });

  ws.on('close', () => { if (ws.room) ws.room.remove(ws); });
});

server.listen(PORT, () => console.log(`Beans server on :${PORT}`));
