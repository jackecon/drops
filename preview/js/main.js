/*
 * Punctuation Physics — boot, resize/devicePixelRatio, render loop, input glue,
 * and collision -> AudioPalette.play routing.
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
                             // (largest body radius 20 + wall radius 2 = 22px from the wall)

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
  // Tracks the run so the two already-spawned periods can be retired cleanly.
  let dotRun = null;   // { count, bodies[], startX, startY }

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
      penX = MARGIN + LEFT_PAD;
      penY += LINE_H;
      return;
    }
    if (ch === ' ' || ch === '\t' || ch === '\r') {
      dotRun = null;
      penX += window.Glyphs.advance(' ') || 24;
      return;
    }
    if (world.bodies.length >= MAX_BODIES) { dotRun = null; return; }

    if (ch === '.') {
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
    if (res) advancePen(ch);
  }

  let lastValue = '';
  let firstInput = false;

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
    // load. audio.js self-arms its init on the first gesture, so sound still
    // starts exactly when it should.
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

  // ---- render ----------------------------------------------------------

  function drawBody(b) {
    ctx.beginPath();
    ctx.arc(b.x, b.y, b.radius, 0, Math.PI * 2);
    ctx.fillStyle = b.color || '#cccccc';
    ctx.fill();
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = 'rgba(0,0,0,0.25)';
    ctx.stroke();

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = 'rgba(255,255,255,0.94)';

    // A full stop IS a dot — draw it as a heavy filled dot so it reads at a
    // glance (the "." glyph would be a ~2px speck on a 34px disc).
    if (b.char === '.') {
      ctx.beginPath();
      ctx.arc(b.x, b.y + 1, b.radius * 0.4, 0, Math.PI * 2);
      ctx.fill();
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
    const p = Math.min(bu.t / 0.55, 1);
    const m = 14;
    // keep the flash core on-screen; the ring clips naturally at the edges
    const cx = Math.max(m, Math.min(W - m, bu.x));
    const cy = Math.max(m, Math.min(H - m, bu.y));
    const r = bu.r;

    // white-hot core — filled, gone within ~140ms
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

    // expanding shockwave rings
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

    // sparks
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

  function render(dtFrame) {
    ctx.fillStyle = '#12151a';
    ctx.fillRect(0, 0, W, H);

    ctx.save();
    if (world.shake > 0.1) {
      ctx.translate((Math.random() - 0.5) * world.shake, (Math.random() - 0.5) * world.shake);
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

    // bursts (exclaim detonations)
    for (let i = world.bursts.length - 1; i >= 0; i--) {
      const bu = world.bursts[i];
      bu.t += dtFrame;
      if (bu.t > 0.55) {
        world.bursts.splice(i, 1);
        continue;
      }
      drawBurst(bu);
    }

    ctx.restore();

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
