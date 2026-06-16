// world.js — shared 3D renderer (classic script, uses global THREE).
// Loaded by solo.html and p2p.html so visual upgrades live in ONE place.
// Provides window.BeanWorld with: create / buildWorld / makeBean / update / animateBean.
(function () {
  const lerpColor = (hex, k) => new THREE.Color(hex).multiplyScalar(k);
  const mat = (color, opts = {}) => new THREE.MeshStandardMaterial({ color, roughness: 0.8, ...opts });
  const box = (w, h, d, m) => { const o = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m); o.castShadow = o.receiveShadow = true; return o; };

  function create(canvas) {
    const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
    renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(62, innerWidth / innerHeight, 0.1, 2000);
    const sun = new THREE.DirectionalLight(0xffffff, 1.35);
    sun.position.set(40, 90, 25); sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    const c = sun.shadow.camera; c.left = -140; c.right = 140; c.top = 140; c.bottom = -140; c.far = 420;
    scene.add(sun);
    const hemi = new THREE.HemisphereLight(0xffffff, 0x445, 0.65); scene.add(hemi);
    const worldGroup = new THREE.Group(); scene.add(worldGroup);
    const ctx = { renderer, scene, camera, sun, hemi, worldGroup, moverMeshes: [], anim: [] };
    const resize = () => { renderer.setSize(innerWidth, innerHeight); camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); };
    addEventListener('resize', resize); resize();
    return ctx;
  }

  // ---- scenery props -------------------------------------------------
  function makeDecor(type, accent) {
    const g = new THREE.Group();
    switch (type) {
      case 'tree': {
        const t = box(0.8, 3, 0.8, mat('#7a4a22')); t.position.y = 1.5; g.add(t);
        for (let i = 0; i < 3; i++) { const cone = new THREE.Mesh(new THREE.ConeGeometry(2 - i * 0.4, 2, 8), mat('#3fae53')); cone.castShadow = true; cone.position.y = 3 + i * 1.2; g.add(cone); }
        break;
      }
      case 'bush': { const s = new THREE.Mesh(new THREE.SphereGeometry(1.3, 10, 8), mat('#43a85a')); s.castShadow = true; s.scale.y = 0.7; s.position.y = 0.8; g.add(s); break; }
      case 'rock': { const r = new THREE.Mesh(new THREE.DodecahedronGeometry(1.4), mat('#6b5550', { flatShading: true })); r.castShadow = true; r.position.y = 0.8; g.add(r); break; }
      case 'pillar': { const p = box(1.4, 10, 1.4, mat(lerpColor(accent, 0.5), { emissive: accent, emissiveIntensity: 0.35 })); p.position.y = 5; g.add(p); break; }
      case 'cloud': { for (let i = 0; i < 4; i++) { const s = new THREE.Mesh(new THREE.SphereGeometry(1.6 + Math.random(), 10, 8), mat('#ffffff', { roughness: 1 })); s.position.set((i - 1.5) * 1.6, Math.random() * 0.6, Math.random() * 1.4 - 0.7); s.scale.y = 0.7; g.add(s); } g.userData.drift = true; break; }
      case 'balloon': { const b = new THREE.Mesh(new THREE.SphereGeometry(1, 12, 12), mat(accent, { emissive: accent, emissiveIntensity: 0.25 })); b.castShadow = true; b.scale.y = 1.25; g.add(b); const str = box(0.05, 2.2, 0.05, mat('#ffffff')); str.position.y = -1.6; g.add(str); g.userData.bob = Math.random() * 6; break; }
      case 'crystal': { const cr = new THREE.Mesh(new THREE.OctahedronGeometry(1.2), mat(accent, { emissive: accent, emissiveIntensity: 0.6, metalness: 0.3 })); cr.castShadow = true; cr.position.y = 1.4; g.add(cr); g.userData.spin = true; break; }
      case 'ember': { const e = new THREE.Mesh(new THREE.OctahedronGeometry(0.7), mat('#ff7b2e', { emissive: '#ff5a10', emissiveIntensity: 0.9 })); e.position.y = 1.2; g.add(e); g.userData.ember = e; g.userData.bob = Math.random() * 6; break; }
      case 'ring': { const r = new THREE.Mesh(new THREE.TorusGeometry(1.6, 0.18, 10, 24), mat(accent, { emissive: accent, emissiveIntensity: 0.7 })); r.position.y = 2.2; r.rotation.x = Math.PI / 2; g.add(r); g.userData.spinFlat = r; break; }
    }
    return g;
  }

  function buildWorld(ctx, L) {
    ctx.worldGroup.clear(); ctx.moverMeshes = []; ctx.anim = [];
    const accent = L.accent || '#ffd65d';
    ctx.scene.background = new THREE.Color(L.sky);
    ctx.scene.fog = new THREE.Fog(L.sky, 80, 360);
    ctx.hemi.groundColor = new THREE.Color(L.ground);

    // Void floor far below (depth + atmosphere; lava glows).
    const isLava = L.id === 'volcano';
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(600, 1200),
      mat(L.void || lerpColor(L.ground, 0.5).getStyle(), isLava ? { emissive: L.void, emissiveIntensity: 0.5 } : {}));
    floor.rotation.x = -Math.PI / 2; floor.position.set(0, L.deathY - 2, L.finishZ / 2); floor.receiveShadow = true;
    ctx.worldGroup.add(floor);

    const topCol = lerpColor(L.ground, 1.25);
    for (const p of L.platforms) {
      const body = box(p.w, p.h, p.d, mat(p.c || L.ground)); body.position.set(p.x, p.y, p.z); ctx.worldGroup.add(body);
      const cap = box(p.w + 0.05, 0.35, p.d + 0.05, mat(p.c ? lerpColor(p.c, 1.2) : topCol));
      cap.position.set(p.x, p.y + p.h / 2 + 0.1, p.z); ctx.worldGroup.add(cap);
    }

    for (const mv of L.movers) {
      const m = box(mv.w, mv.h, mv.d, mat('#8a6dff', { emissive: '#5a3df0', emissiveIntensity: 0.4 }));
      m.position.set(mv.x, mv.y, mv.z); ctx.worldGroup.add(m); ctx.moverMeshes.push({ mesh: m, def: mv });
    }

    for (const h of L.hazards) {
      const hz = new THREE.Mesh(new THREE.OctahedronGeometry(1.7),
        mat('#ff3535', { emissive: '#7a0e0e', emissiveIntensity: 0.8, flatShading: true }));
      hz.castShadow = true; hz.position.set(h.x, h.y, h.z); ctx.worldGroup.add(hz);
      const base = h.y;
      ctx.anim.push((t) => { hz.rotation.y = t * 2.4; hz.position.y = base + Math.sin(t * 3) * 0.35; });
    }

    // Checkpoint flags (skip the spawn checkpoint at -999).
    for (const cp of L.checkpoints) {
      if (cp.at < -900) continue;
      const pole = box(0.18, 3.4, 0.18, mat('#ffffff')); pole.position.set(cp.x + 0, cp.y + 1.5, cp.z); ctx.worldGroup.add(pole);
      const flag = box(1.6, 1, 0.08, mat(accent, { emissive: accent, emissiveIntensity: 0.3 }));
      flag.position.set(cp.x + 0.9, cp.y + 2.6, cp.z); ctx.worldGroup.add(flag);
    }

    // Finish arch + banner.
    const fz = L.finishZ;
    for (const sx of [-9, 9]) { const post = box(1, 9, 1, mat('#ffffff')); post.position.set(sx, 4.5, fz); ctx.worldGroup.add(post); }
    const bar = box(20, 1.4, 1, mat(accent, { emissive: accent, emissiveIntensity: 0.5 })); bar.position.set(0, 8.5, fz); ctx.worldGroup.add(bar);
    for (let i = -9; i <= 9; i += 1.5) { const c = box(1.5, 0.2, 1.5, mat((Math.floor(i) % 3 === 0) ? '#222' : '#fff')); c.position.set(i, 0.95, fz); ctx.worldGroup.add(c); }

    // Scenery.
    for (const d of (L.decor || [])) {
      const g = makeDecor(d.type, accent); const s = d.s || 1; g.scale.setScalar(s);
      g.position.set(d.x, d.y, d.z); ctx.worldGroup.add(g);
      const baseX = d.x, baseY = d.y, ph = Math.random() * 6;
      if (g.userData.drift) ctx.anim.push((t) => { g.position.x = baseX + Math.sin(t * 0.15 + ph) * 4; });
      if (g.userData.bob != null) ctx.anim.push((t) => { g.position.y = baseY + Math.sin(t * 1.2 + g.userData.bob) * 0.6; });
      if (g.userData.spin) ctx.anim.push((t) => { g.rotation.y = t * 1.5; });
      if (g.userData.spinFlat) ctx.anim.push((t) => { g.userData.spinFlat.rotation.z = t * 1.2; });
      if (g.userData.ember) ctx.anim.push((t) => { g.userData.ember.material.emissiveIntensity = 0.6 + Math.sin(t * 8 + ph) * 0.4; });
    }
  }

  function makeBean(color) {
    const g = new THREE.Group();
    const bodyMat = mat(color, { roughness: 0.5 });
    const limbMat = mat(lerpColor(color, 0.7).getStyle(), { roughness: 0.6 });
    const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.5, 0.7, 6, 12), bodyMat);
    body.castShadow = true; body.position.y = 0.1; g.add(body);
    const eye = (x) => {
      const e = new THREE.Mesh(new THREE.SphereGeometry(0.12, 12, 12), mat('#fff'));
      const pu = new THREE.Mesh(new THREE.SphereGeometry(0.06, 8, 8), mat('#111')); pu.position.z = 0.09; e.add(pu);
      e.position.set(x, 0.45, 0.42); return e;
    };
    g.add(eye(-0.18), eye(0.18));
    const limb = (px, py, len) => {
      const pivot = new THREE.Group(); pivot.position.set(px, py, 0);
      const m = new THREE.Mesh(new THREE.CapsuleGeometry(0.13, len, 4, 8), limbMat);
      m.position.y = -(len / 2 + 0.13); m.castShadow = true; pivot.add(m); g.add(pivot); return pivot;
    };
    g.userData = { armL: limb(-0.52, 0.2, 0.4), armR: limb(0.52, 0.2, 0.4), legL: limb(-0.22, -0.42, 0.42), legR: limb(0.22, -0.42, 0.42), phase: 0 };
    return g;
  }

  function update(ctx, t) {
    for (const { mesh, def } of ctx.moverMeshes) { mesh.position.set(def.x, def.y, def.z); mesh.position[def.axis] += Math.sin(t * def.speed) * def.range; }
    for (const fn of ctx.anim) fn(t);
  }

  function animateBean(group, vx, vz, ground, diving) {
    const hsp = Math.hypot(vx || 0, vz || 0);
    if (hsp > 0.4) group.rotation.y = Math.atan2(vx, vz);
    group.scale.setScalar(diving ? 1.15 : 1);
    const ud = group.userData; const moving = hsp > 0.6 && ground;
    ud.phase += moving ? hsp * 0.05 : 0;
    const sw = moving ? Math.sin(ud.phase) * 0.9 : 0, air = !ground, k = 0.3;
    const L = (g, tg) => g.rotation.x += (tg - g.rotation.x) * k;
    L(ud.legL, air ? -0.5 : sw); L(ud.legR, air ? 0.5 : -sw); L(ud.armL, air ? -2.2 : -sw); L(ud.armR, air ? -2.2 : sw);
  }

  window.BeanWorld = { create, buildWorld, makeBean, update, animateBean };
})();
