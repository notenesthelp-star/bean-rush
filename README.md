# 🫘 Bean Rush — 3D Multiplayer Party Race

A browser-based 3D obstacle-course party game (Lolbeans-style). Players join a
room by code, ready up, and race bean characters through a 3D course full of
gaps, moving platforms, and hazards. First to the finish line wins.

Built to be deployed with the **frontend on Vercel** and the **realtime game
server on Render/Railway/Fly** — the split that works around Vercel's lack of
persistent WebSockets.

## Architecture

```
 Browser (Three.js client)  ── WebSocket ──▶  Node game server (authoritative)
 hosted on Vercel (static)                     hosted on Render/Railway/Fly
 - renders 3D world                            - owns ALL physics @ 30Hz
 - reads input, draws state                    - rooms, lobby, countdown, race
 - interpolates other players                  - sends state snapshots
```

**Why authoritative?** Clients send only *input* (a move direction + jump/dive),
never positions. The server simulates everything, so there's no desync and
speed/teleport cheats are clamped server-side.

**Why 3D-but-simple?** Full 3D rendering (Three.js) with a deliberately simple
AABB physics model. You get a real 3D game without a heavyweight physics engine
or the netcode complexity that kills solo projects.

## Project layout

```
shared/levels.json   Single source of truth for both levels (3D geometry)
server/              WebSocket authoritative server (deploy separately)
  index.js           rooms, lobby, countdown, race loop, results
  game.js            3D physics simulation (gravity, jump, collision, movers)
public/              Static client (deploy to GitHub Pages or Vercel)
  index.html         landing page: choose Single Player / P2P / Server
  solo.html          SINGLE-PLAYER, fully self-contained (double-click to play)
  p2p.html           PEER-TO-PEER multiplayer, self-contained (no server!)
  play.html          server-based multiplayer UI + Three.js importmap
  game.js            server-based multiplayer scene/camera/input/networking
  config.js          set your production server URL here
  styles.css
vercel.json          serves /public as a static site
render.yaml          one-click server deploy blueprint
.github/workflows/   GitHub Pages auto-deploy (zero setup)
```

## Run locally

Two terminals.

**1. Game server**
```bash
cd server
npm install
npm start            # -> Beans server on :8080
```

**2. Client** (any static server; client auto-connects to ws://localhost:8080)
```bash
cd public
npx serve .          # or: python -m http.server 8000
```
Open the printed URL in **two browser tabs** (or two devices on your LAN).
Create a room in one, copy the 4-letter code, join from the other. Ready up,
start, race.

### Controls
- **WASD / Arrows** — move (relative to camera)
- **Mouse drag** or **Q / E** — rotate camera
- **Space** — jump
- **Shift** — dive (forward burst)

## Deploy

### Easiest: GitHub Pages (zero setup, single-player)
The single-player game is 100% static, so you can ship it straight from GitHub
with no build and no account anywhere else:

1. Push this repo to GitHub.
2. Repo **Settings → Pages → Source = "GitHub Actions"** (one click, one time).
3. Done. Every push publishes automatically via `.github/workflows/deploy.yml`.

Your game is then live at:
```
https://<your-username>.github.io/<repo-name>/          (landing page)
https://<your-username>.github.io/<repo-name>/solo.html (single player)
```
**Multiplayer on Pages, two ways:**
- **`p2p.html` — works immediately, no server.** Players connect browser-to-
  browser via WebRTC (PeerJS handles the introduction over a free public
  broker). The room **host's browser runs the authoritative simulation** for
  everyone; the room code is just the host's peer id. Tradeoffs: the host has a
  small latency advantage and could cheat, and if the host closes their tab the
  match ends. Great for friends; nothing to deploy.
- **`play.html` — neutral server.** No host advantage, no host-quit problem, but
  it needs the Node server running (next section) and `config.js` pointing at it.

### Server (Render — free tier)
1. Push this repo to GitHub.
2. Render → **New → Blueprint** → select the repo (uses `render.yaml`).
3. After deploy you get a URL like `https://bean-rush-server.onrender.com`.
   Your WebSocket URL is the same with `wss://`.

(Railway/Fly work too — just run `server/` with `npm start` and expose the port.)

### Client (Vercel)
1. Edit `public/config.js`:
   ```js
   window.SERVER_URL = 'wss://bean-rush-server.onrender.com';
   ```
2. Vercel → **New Project** → import the repo. `vercel.json` already points the
   output at `public/`. Deploy.
3. Open the Vercel URL on any device and play.

> You can also test prod without editing config by appending
> `?server=wss://your-host` to the client URL.

### ⚠️ Vercel warnings
- **Do not** run the WebSocket server on Vercel — its serverless functions
  don't hold persistent socket connections. Keep it on Render/Railway/Fly.
- Render's free tier sleeps after inactivity; the first connection may take
  ~30s to wake. Fine for friends; upgrade for an always-on instance.

## Scope (v1) & roadmap

**Shipped:** 2 levels, 1 mode (race), room codes, lobby/ready/countdown,
authoritative 3D physics, jump + dive, moving platforms, hazards, respawn,
results screen.

**Add later (architecture already supports it):** more levels (just add to
`levels.json`), cosmetics, more modes (survival/elimination), spectating,
client-side prediction for your own bean, persistent leaderboards, party
invites. Add a level by appending one object to `shared/levels.json` — no code
changes needed.
