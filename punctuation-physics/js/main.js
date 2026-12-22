/*
 * Punctuation Physics — boot, resize/devicePixelRatio, render loop, input glue,
 * collision -> AudioPalette.play routing, clear/reset, and easter-egg triggers.
 *
 * Easter eggs (hidden, additive, inert unless triggered):
 *   Konami  — ↑ ↑ ↓ ↓ ← → ← → B A  → detonate-all celebration
 *   "42"    — typed digits fuse in a golden flash + warm stage glow
 *   "xyzzy" — glitch + scramble + pen teleports to the far side
 * The egg *visual* styling classes (`.egg-42`, `.egg-xyzzy`, `.egg-konami`) are
 * the feel-designer's (style.css); the engine-level payoffs live here.
 */
(function () {
  'use strict';

  const canvas = document.getElementById('stage');
  const ctx = canvas.getContext('2d');
  const inputEl = document.getElementById('input');
  const hintEl = document.getElementById('hint');

  const FEEL = window.FEEL;
  const AudioPalette = window.AudioPalette;

  // ---- world + sound routing ------------------------------------------

  const world = new window.Physics.World(FEEL.physics);

  function clamp01(v) {
    return v < 0 ? 0 : (v > 1 ? 1 : v);
  }
  function clamp(v, lo, hi) {
    return v < lo ? lo : (v > hi ? hi : v);
  }

  function playSound(name, velocity) {
    AudioPalette.play(name, velocity);
  }

  world.onImpact = function (a, b, impact) {
    // Pick the "actor" to key the sound off its kind:
    // body-body -> the faster of the two; body-capsule -> the body.
    let body = a;
    if (b && !b.tag) {
      body = (a.speed() >= b.speed()) ? a : b;
    }
    const kind = body.kind || 'letter';
    const name = FEEL.audio[kind] || FEEL.audio.default;
    const velocity = clamp01(impact / 1100);
    AudioPalette.play(name, velocity);
  };

  window.Glyphs.init({ world: world, playSound: playSound });

  // ---- layout / pen ----------------------------------------------------

  const MARGIN = 22;
  const FLOOR_GAP = 56;      // floor space at the bottom (px)
  const LINE_H = 54;
  const MAX_BODIES = 260;
  const LEFT_PAD = 24;       // pen start inset so the first body clears the left wall

  let W = 0;
  let H = 0;
  let penX = 0;
  let penY = 0;

  function resize() {
    const dpr = window.devicePixelRatio || 1;
    W = window.innerWidth;
    H = window.innerHeight;
    canvas.width = Math.round(W * dpr);
    canvas.height = Math.round(H * dpr);
    canvas.style.width = W + 'px';
    canvas.style.height = H + 'px';
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const left = MARGIN;
    const top = MARGIN;
    const right = W - MARGIN;
    const bottom = H - FLOOR_GAP;
    world.setBounds(left, top, right, bottom);
    world.floorY = bottom - 4;

    penX = left + LEFT_PAD;
    penY = top + 44;
  }

  // ---- input -----------------------------------------------------------

  // Coalesce three consecutive full stops into one drifting ellipsis ("…").
  let dotRun = null;   // { count, bodies[], startX, startY }
  let lastValue = '';
  let firstInput = false;

  // ---- easter-egg state ------------------------------------------------
  let typedSeq = '';        // rolling buffer of typed alphanumerics (lowercased)
  let konamiIdx = 0;
  let recentSpawns = [];    // { ch, body } — last few letter/digit bodies (for 42)
  let eggGlow = null;       // { kind, t, dur } — active egg overlay

  const KONAMI = [
    'ArrowUp', 'ArrowUp', 'ArrowDown', 'ArrowDown',
    'ArrowLeft', 'ArrowRight', 'ArrowLeft', 'ArrowRight', 'b', 'a',
  ];

  function advancePen(ch) {
    penX += window.Glyphs.advance(ch) || 24;
    if (penX > W - MARGIN - 30) {
      penX = MARGIN + LEFT_PAD;
      penY += LINE_H;
    }
  }

  function typeChar(ch) {
    if (ch === '\n') {
      dotRun = null;
      typedSeq = '';
      penX = MARGIN + LEFT_PAD;
      penY += LINE_H;
      return;
    }
    if (ch === ' ' || ch === '\t' || ch === '\r') {
      dotRun = null;
      typedSeq = '';
      penX += window.Glyphs.advance(' ') || 24;
      return;
    }
    if (world.bodies.length >= MAX_BODIES) { dotRun = null; return; }

    if (ch === '.') {
      typedSeq = '';
      if (!dotRun) dotRun = { count: 0, bodies: [], startX: penX, startY: penY };
      dotRun.count += 1;
      if (dotRun.count < 3) {
        const res = window.Glyphs.spawn('.', penX, penY);
        if (res) dotRun.bodies.push(res.body);
        advancePen('.');
      } else {
        // third full stop: retire the two periods, spawn one drifting ellipsis
        for (let i = 0; i < dotRun.bodies.length; i++) world.removeBody(dotRun.bodies[i]);
        const sx = dotRun.startX;
        const sy = dotRun.startY;
        dotRun = null;
        const res = window.Glyphs.spawn('\u2026', sx, sy);
        if (res) advancePen('\u2026');
      }
      return;
    }

    dotRun = null;
    const res = window.Glyphs.spawn(ch, penX, penY);
    if (res) {
      advancePen(ch);
      if (/^[0-9a-zA-Z]$/.test(ch)) {
        typedSeq = (typedSeq + ch.toLowerCase()).slice(-8);
        recentSpawns.push({ ch: ch.toLowerCase(), body: res.body });
        if (recentSpawns.length > 8) recentSpawns.shift();
        checkTypedEggs();
      } else {
        typedSeq = '';
      }
    }
  }

  function checkTypedEggs() {
    if (typedSeq.endsWith('xyzzy')) { typedSeq = ''; fireXyzzy(); }
    else if (typedSeq.endsWith('42')) { typedSeq = ''; fire42(); }
  }

  // ---- easter-egg payoffs (engine-level) -------------------------------

  function makeSparks(n, radius) {
    const sparks = [];
    for (let i = 0; i < n; i++) {
      const angle = (i / n) * Math.PI * 2 + (Math.random() - 0.5) * 0.5;
      sparks.push({ angle: angle, speed: radius * (0.75 + Math.random() * 0.6), size: 1.5 + Math.random() * 2 });
    }
    return sparks;
  }

  function fire42() {
    const n = recentSpawns.length;
    const a = recentSpawns[n - 2];
    const b = recentSpawns[n - 1];
    let fx = W / 2, fy = H / 2;
    if (a && b && a.ch === '4' && b.ch === '2') {
      fx = (a.body.x + b.body.x) / 2;
      fy = (a.body.y + b.body.y) / 2;
      world.removeBody(a.body);
      world.removeBody(b.body);
      recentSpawns.length = 0;
    }
    world.bursts.push({ kind: 'golden', x: fx, y: fy, r: 90, t: 0, sparks: [] });
    eggGlow = { kind: '42', t: 0, dur: 1.1 };
    document.body.classList.add('egg-42');
    setTimeout(function () { document.body.classList.remove('egg-42'); }, 1200);
    AudioPalette.play('egg-42', 1);
  }

  function fireXyzzy() {
    const bodies = world.bodies;
    for (let i = 0; i < bodies.length; i++) {
      const b = bodies[i];
      world.kick(b, (Math.random() - 0.5) * 700, (Math.random() - 0.5) * 700 - 120);
    }
    world.shake = Math.max(world.shake || 0, 18);
    penX = W - MARGIN - LEFT_PAD;   // teleport the pen to the far side
    eggGlow = { kind: 'xyzzy', t: 0, dur: 1.0 };
    document.body.classList.add('egg-xyzzy');
    setTimeout(function () { document.body.classList.remove('egg-xyzzy'); }, 1100);
    AudioPalette.play('egg-xyzzy', 1);
  }

  function fireKonami() {
    const cx = W / 2, cy = H / 2;
    const bodies = world.bodies;
    for (let i = 0; i < bodies.length; i++) {
      const b = bodies[i];
      const dx = b.x - cx, dy = b.y - cy;
      const d = Math.hypot(dx, dy) || 1;
      const nx = dx / d, ny = dy / d;
      world.kick(b, nx * (300 + Math.random() * 320), ny * (220 + Math.random() * 280) - 220);
      world.bursts.push({ x: b.x, y: b.y, r: 26, t: 0, sparks: makeSparks(6, 26) });
    }
    world.shake = 26;
    eggGlow = { kind: 'konami', t: 0, dur: 1.6 };
    document.body.classList.add('egg-konami');
    setTimeout(function () { document.body.classList.remove('egg-konami'); }, 1700);
    AudioPalette.play('egg-konami', 1);
  }

  // Konami key-sequence detection (arrow keys + b + a).
  window.addEventListener('keydown', function (e) {
    const key = e.key && e.key.length === 1 ? e.key.toLowerCase() : e.key;
    if (key === KONAMI[konamiIdx]) {
      konamiIdx += 1;
      // Swallow the keystroke so the arrow keys don't move the hidden caret and
      // the trailing B / A don't leak "ba" bodies into the scene mid-celebration.
      e.preventDefault();
      if (konamiIdx === KONAMI.length) {
        konamiIdx = 0;
        fireKonami();
      }
    } else {
      konamiIdx = (key === KONAMI[0]) ? 1 : 0;
    }
  });

  inputEl.addEventListener('input', function () {
    const text = inputEl.textContent || '';
    if (!firstInput) {
      firstInput = true;
      hintEl.classList.add('gone');
    }
    if (text.startsWith(lastValue)) {
      const added = text.slice(lastValue.length);
      for (let i = 0; i < added.length; i++) typeChar(added[i]);
      lastValue = text;
    } else {
      // user edited (backspace etc.) — resync, don't spawn
      lastValue = text;
    }
  });

  inputEl.addEventListener('keydown', function (e) {
    if (e.key === 'Enter') {
      e.preventDefault();
      typeChar('\n');
      inputEl.textContent = '';
      lastValue = '';
    }
  });

  function focusInput() {
    inputEl.focus({ preventScroll: true });
    // AudioPalette.init() is NOT called here: it must run only inside a real
    // user gesture to avoid the browser's deterministic autoplay warning on
    // load. audio.js self-arms its init on the first gesture.
  }
  window.addEventListener('pointerdown', focusInput);
  window.addEventListener('touchstart', focusInput, { passive: true });
  window.addEventListener('keydown', function () {
    if (document.activeElement !== inputEl) focusInput();
  });

  // ---- sound toggle -----------------------------------------------------

  const muteBtn = document.getElementById('mute');
  function renderMute() {
    const muted = AudioPalette.isMuted();
    muteBtn.classList.toggle('muted', muted);
    muteBtn.setAttribute('aria-label', muted ? 'Sound off' : 'Sound on');
    muteBtn.setAttribute('title', muted ? 'Unmute sound' : 'Mute sound');
  }
  muteBtn.addEventListener('click', function (e) {
    e.stopPropagation();
    AudioPalette.setMuted(!AudioPalette.isMuted());
    renderMute();
    focusInput();
  });
  renderMute();

  // ---- clear / reset ----------------------------------------------------

  const clearBtn = document.getElementById('clear');

  function resetAll() {
    world.reset();
    window.Glyphs.reset();
    dotRun = null;
    typedSeq = '';
    konamiIdx = 0;
    recentSpawns.length = 0;
    eggGlow = null;
    lastValue = '';
    inputEl.textContent = '';
    penX = MARGIN + LEFT_PAD;
    penY = MARGIN + 44;
    document.body.classList.remove('egg-42', 'egg-xyzzy', 'egg-konami');
  }

  clearBtn.addEventListener('click', function (e) {
    e.stopPropagation();
    resetAll();
    focusInput();
  });

  // ---- render ----------------------------------------------------------

  // Pale discs (`, `;`, `'`, `,`, `-` …) wash out a white glyph. Compute each
  // disc's relative luminance and draw its glyph near-black on pale discs /
  // near-white on dark discs, so every mark clears ~4.5:1 contrast without
  // touching the feel-designer's palette.
  function hexRgb(color) {
    let c = typeof color === 'string' ? color : '';
    if (c[0] === '#') c = c.slice(1);
    if (c.length === 3) c = c[0] + c[0] + c[1] + c[1] + c[2] + c[2];
    const n = parseInt(c, 16);
    if (!isFinite(n)) return [204, 204, 204];
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }
  function luminance(rgb) {
    const lin = rgb.map(function (v) {
      const s = v / 255;
      return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
    });
    return 0.2126 * lin[0] + 0.7152 * lin[1] + 0.0722 * lin[2];
  }
  function glyphInk(color) {
    const L = luminance(hexRgb(color));
    const cWhite = 1.05 / (L + 0.05);   // near-white glyph vs disc
    const cBlack = (L + 0.05) / 0.05;   // disc vs pure-black glyph
    return cWhite >= cBlack ? 'rgba(255,255,255,0.96)' : '#000000';
  }

  function drawBody(b) {
    ctx.beginPath();
    ctx.arc(b.x, b.y, b.radius, 0, Math.PI * 2);
    ctx.fillStyle = b.color || '#cccccc';
    ctx.fill();
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = 'rgba(0,0,0,0.25)';
    ctx.stroke();

    const ink = glyphInk(b.color);

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = ink;

    // A full stop IS a dot — draw it as a heavy filled dot so it reads at a
    // glance (the "." glyph would be a ~2px speck on a 34px disc).
    if (b.char === '.') {
      ctx.beginPath();
      ctx.arc(b.x, b.y + 1, b.radius * 0.4, 0, Math.PI * 2);
      ctx.fill();
      return;
    }

    // An underscore lays flat: draw it as a wide bar at the base of the disc.
    if (b.char === '_') {
      const w = b.radius * 1.1;
      ctx.beginPath();
      ctx.moveTo(b.x - w, b.y + b.radius * 0.3);
      ctx.lineTo(b.x + w, b.y + b.radius * 0.3);
      ctx.lineWidth = Math.max(3, b.radius * 0.32);
      ctx.lineCap = 'round';
      ctx.strokeStyle = ink;
      ctx.stroke();
      ctx.lineCap = 'butt';
      return;
    }

    // A barrier is a rigid vertical bar: draw it tall, not as a small glyph.
    if (b.char === '|') {
      const h = b.radius * 1.5;
      const w = Math.max(3, b.radius * 0.28);
      ctx.fillStyle = ink;
      ctx.fillRect(b.x - w / 2, b.y - h / 2, w, h);
      return;
    }

    // Punctuation is the star: bigger and bolder than the light, small letters.
    const isPunct = b.kind !== 'letter';
    const scale = b.char === '\u2026' ? 1.25 : (isPunct ? 1.45 : 1.1);
    const size = Math.round(b.radius * scale);
    ctx.font = (isPunct ? '700 ' : '400 ') + size +
      'px system-ui, -apple-system, "Segoe UI", sans-serif';
    ctx.fillText(b.char, b.x, b.y + 1);
  }

  // An exclaim detonation: a white-hot filled flash core, a bright expanding
  // shockwave ring, and a handful of sparks — brief and unmissable.
  function drawBurst(bu) {
    if (bu.kind === 'golden') { drawGolden(bu); return; }
    const p = Math.min(bu.t / 0.55, 1);
    const m = 14;
    const cx = Math.max(m, Math.min(W - m, bu.x));
    const cy = Math.max(m, Math.min(H - m, bu.y));
    const r = bu.r;

    const flash = Math.max(0, 1 - p * 4);
    if (flash > 0) {
      const coreR = Math.max(r * (0.22 + 0.5 * Math.min(1, p * 4)), 6);
      const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, coreR);
      g.addColorStop(0, 'rgba(255,255,255,' + (0.95 * flash).toFixed(3) + ')');
      g.addColorStop(0.4, 'rgba(255,225,190,' + (0.8 * flash).toFixed(3) + ')');
      g.addColorStop(0.75, 'rgba(255,150,80,' + (0.4 * flash).toFixed(3) + ')');
      g.addColorStop(1, 'rgba(255,90,40,0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(cx, cy, coreR, 0, Math.PI * 2);
      ctx.fill();
    }

    const fade = 1 - p;
    ctx.beginPath();
    ctx.arc(cx, cy, r * (0.25 + 0.75 * p), 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(255,190,150,' + (0.9 * fade).toFixed(3) + ')';
    ctx.lineWidth = 6 * fade + 1.5;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(cx, cy, r * (0.16 + 0.6 * p), 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(255,255,255,' + (0.55 * fade).toFixed(3) + ')';
    ctx.lineWidth = 2.5 * fade + 0.5;
    ctx.stroke();

    for (let i = 0; i < bu.sparks.length; i++) {
      const sp = bu.sparks[i];
      const d = sp.speed * bu.t;
      const x0 = cx + Math.cos(sp.angle) * d * 0.5;
      const y0 = cy + Math.sin(sp.angle) * d * 0.5;
      const x1 = cx + Math.cos(sp.angle) * d;
      const y1 = cy + Math.sin(sp.angle) * d;
      ctx.strokeStyle = 'rgba(255,240,215,' + (0.9 * fade).toFixed(3) + ')';
      ctx.lineWidth = Math.max(0.5, sp.size * fade);
      ctx.beginPath();
      ctx.moveTo(x0, y0);
      ctx.lineTo(x1, y1);
      ctx.stroke();
    }
  }

  // The "42" egg: a brief golden fusion flash.
  function drawGolden(bu) {
    const p = Math.min(bu.t / 0.9, 1);
    const cx = clamp(bu.x, 14, W - 14);
    const cy = clamp(bu.y, 14, H - 14);
    const fade = 1 - p;
    const r = bu.r * (0.3 + 0.7 * p);
    const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, r);
    g.addColorStop(0, 'rgba(255,224,140,' + (0.9 * fade).toFixed(3) + ')');
    g.addColorStop(0.5, 'rgba(255,180,60,' + (0.5 * fade).toFixed(3) + ')');
    g.addColorStop(1, 'rgba(255,140,40,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fill();
  }

  // Full-screen egg overlays (warm 42 glow, xyzzy glitch tears, konami flash).
  function drawEggOverlay() {
    if (!eggGlow) return;
    const p = clamp01(1 - eggGlow.t / eggGlow.dur);
    if (eggGlow.kind === '42') {
      const g = ctx.createRadialGradient(W / 2, H / 2, 0, W / 2, H / 2, Math.max(W, H) * 0.7);
      g.addColorStop(0, 'rgba(255,208,116,' + (0.18 * p).toFixed(3) + ')');
      g.addColorStop(1, 'rgba(255,180,80,0)');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, W, H);
    } else if (eggGlow.kind === 'konami') {
      ctx.fillStyle = 'rgba(255,255,255,' + (0.10 * p).toFixed(3) + ')';
      ctx.fillRect(0, 0, W, H);
    } else if (eggGlow.kind === 'xyzzy') {
      ctx.fillStyle = 'rgba(140,255,220,' + (0.10 * p).toFixed(3) + ')';
      for (let i = 0; i < 5; i++) {
        const yy = (Math.random() * H) | 0;
        ctx.fillRect(0, yy, W, 2 + Math.random() * 3);
      }
    }
  }

  function render(dtFrame) {
    if (eggGlow) {
      eggGlow.t += dtFrame;
      if (eggGlow.t >= eggGlow.dur) eggGlow = null;
    }

    const glitching = !!(eggGlow && eggGlow.kind === 'xyzzy');
    const glitchP = glitching ? clamp01(1 - eggGlow.t / eggGlow.dur) : 0;

    ctx.fillStyle = '#12151a';
    ctx.fillRect(0, 0, W, H);

    ctx.save();
    if (world.shake > 0.1) {
      ctx.translate((Math.random() - 0.5) * world.shake, (Math.random() - 0.5) * world.shake);
    }
    if (glitching && glitchP > 0) {
      ctx.translate((Math.random() - 0.5) * 10 * glitchP, (Math.random() - 0.5) * 6 * glitchP);
    }

    // floor line
    const floorY = H - FLOOR_GAP + 2;
    ctx.strokeStyle = 'rgba(255,255,255,0.14)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(MARGIN, floorY);
    ctx.lineTo(W - MARGIN, floorY);
    ctx.stroke();

    // bodies
    const bodies = world.bodies;
    for (let i = 0; i < bodies.length; i++) drawBody(bodies[i]);

    // quote glow rings (wrapped clusters) — tinted by the pair's own family hue
    // (lavender double-quote vs rose single-quote) so the ring reads against the
    // two-tone quote palette instead of a single hardcoded lilac.
    for (let i = 0; i < bodies.length; i++) {
      const g = bodies[i].glow;
      if (!g) continue;
      const glowColor = g.color || '#d0b0e8';
      ctx.beginPath();
      ctx.arc(g.x, g.y, g.r, 0, Math.PI * 2);
      ctx.strokeStyle = glowColor;
      ctx.globalAlpha = 0.28;
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(g.x, g.y, g.r * 0.85, 0, Math.PI * 2);
      ctx.globalAlpha = 0.14;
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.globalAlpha = 1;
    }

    // ripple sonar rings
    for (let i = world.rings.length - 1; i >= 0; i--) {
      const rg = world.rings[i];
      rg.t += dtFrame;
      if (rg.t > rg.dur) { world.rings.splice(i, 1); continue; }
      const p = Math.min(rg.t / rg.dur, 1);
      const r = rg.r0 + (rg.r1 - rg.r0) * p;
      ctx.beginPath();
      ctx.arc(rg.x, rg.y, r, 0, Math.PI * 2);
      ctx.strokeStyle = 'rgba(67,201,184,' + (0.5 * (1 - p)).toFixed(3) + ')';
      ctx.lineWidth = 3 * (1 - p) + 0.75;
      ctx.stroke();
    }

    // bursts (exclaim detonations, konami pops, golden flash)
    for (let i = world.bursts.length - 1; i >= 0; i--) {
      const bu = world.bursts[i];
      bu.t += dtFrame;
      if (bu.t > 0.55 && bu.kind !== 'golden') {
        world.bursts.splice(i, 1);
        continue;
      }
      if (bu.t > 0.9 && bu.kind === 'golden') {
        world.bursts.splice(i, 1);
        continue;
      }
      drawBurst(bu);
    }

    ctx.restore();

    // full-screen egg overlay (not shaken)
    if (eggGlow) drawEggOverlay();

    // decay the canvas shake
    if (world.shake > 0) world.shake = Math.max(0, world.shake - 60 * dtFrame);
  }

  // ---- main loop -------------------------------------------------------

  let last = performance.now();
  function frame(now) {
    const dt = Math.min((now - last) / 1000, 1 / 15);
    last = now;
    world.step(dt);
    render(dt);
    requestAnimationFrame(frame);
  }

  resize();
  window.addEventListener('resize', resize);
  window.addEventListener('orientationchange', resize);
  focusInput();
  requestAnimationFrame(frame);
})();
