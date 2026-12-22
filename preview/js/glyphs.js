/*
 * Punctuation Physics — character -> glyph mapping + spawn + per-mark temperament.
 * Depends on window.Physics (physics.js) and window.FEEL (feel.js).
 *
 * Letters are light, shoveable bodies with no behaviour. Punctuation carries a
 * distinct temperament, wired here as a per-body behaviour (or a one-shot event):
 *
 *   period   — sinks (high gravity), then anchors (pins) once settled
 *   comma    — a spring to a free-falling "ghost" anchor: coils/bobs
 *   exclaim  — detonates on arrival (radial impulse) + a visual burst
 *   question — continuous lateral wobble
 *   ellipsis — low gravity + constant drift + gentle wander
 */
(function (global) {
  'use strict';

  const TAU = Math.PI * 2;

  const state = {
    world: null,
    playSound: null,
  };

  function defFor(char) {
    const g = global.FEEL && global.FEEL.glyphs;
    if (!g) return null;
    return g[char] || g.letter || null;
  }

  // ---- behaviours -----------------------------------------------------

  // period: sinks (via gravityScale), then anchors (pins) once it rests ON THE
  // FLOOR. It never anchors on a transient mid-air body contact — a full stop is
  // only ever dead weight that lands and pins the line to the ground.
  function periodBehaviour(b, dt, time, world) {
    if (!b.anchorSet) {
      if (world && world.onFloor(b)) {
        b.anchorSet = true;
        b.anchorX = b.x;
        b.anchorY = b.y;
        b.gravityScale = 0;
      }
      return;
    }
    const k = b.anchorStrength;
    if (k >= 0.999) {
      // rigid pin: act as a static anchor (infinite mass in collisions)
      b.x = b.anchorX; b.y = b.anchorY;
      b.px = b.anchorX; b.py = b.anchorY;
      b.vx = 0; b.vy = 0;
      b.invMass = 0;
    } else {
      b.x += (b.anchorX - b.x) * k;
      b.y += (b.anchorY - b.y) * k;
    }
  }

  // comma: a spring to a free-falling ghost anchor — coils/bobs.
  function commaBehaviour(b, dt, time, world) {
    b.ghostVY += world.gravity * dt;
    b.ghostX += b.ghostVX * dt;
    b.ghostY += b.ghostVY * dt;
    const floorY = world.floorY;
    if (floorY != null && b.ghostY > floorY) {
      b.ghostY = floorY;
      b.ghostVY = 0;
      b.ghostVX = 0;
    }
    const dx = b.x - b.ghostX;
    const dy = b.y - b.ghostY;
    b.ax -= dx * b.springRate;
    b.ay -= dy * b.springRate;
    b.ax -= b.vx * b.springDamping;
    b.ay -= b.vy * b.springDamping;
  }

  // question: continuous lateral wobble.
  function questionBehaviour(b, dt, time) {
    const s = Math.sin(time * b.wobbleHz * TAU + b.wobblePhase);
    if (b.wobbleAxis === 'y') b.ay += s * b.wobbleAmp;
    else b.ax += s * b.wobbleAmp;
  }

  // ellipsis: low gravity + constant drift + gentle wander.
  function ellipsisBehaviour(b, dt, time) {
    b.ax += b.driftVx;
    b.ay += Math.sin(time * 1.6 + b.driftPhase) * (b.driftWander || 0);
  }

  // exclaim: waits to arrive (lands on the floor or the pile), then detonates —
  // at the point of impact, where the letters actually are, not at its spawn
  // corner. A short fuse guarantees it always goes off.
  function exclaimBehaviour(b, dt, time, world) {
    if (b.detonated) return;
    b.fuse -= dt;
    if (b.supported || b.fuse <= 0) {
      b.detonated = true;
      detonate(b, b.x, b.y);
    }
  }

  // ---- one-shot: exclaim detonation -----------------------------------

  function detonate(body, x, y) {
    const world = state.world;
    if (!world) return;
    const impulse = body.impulse;
    const radius = body.impulseRadius;
    const bodies = world.bodies;
    for (let i = 0; i < bodies.length; i++) {
      const o = bodies[i];
      if (o === body) continue;
      const dx = o.x - x;
      const dy = o.y - y;
      const d = Math.hypot(dx, dy);
      if (d > radius || d < 0.001) continue;
      const falloff = 1 - d / radius;
      const mag = impulse * falloff;
      const nx = dx / d;
      const ny = dy / d;
      world.kick(o, nx * mag, ny * mag);
    }
    // a little self-kick so the mark itself visibly reacts
    world.kick(body, (Math.random() - 0.5) * 120, -impulse * 0.35);

    // visual burst: a few sparks radiate out from the detonation
    const sparks = [];
    const n = 16;
    for (let i = 0; i < n; i++) {
      const angle = (i / n) * TAU + (Math.random() - 0.5) * 0.5;
      sparks.push({
        angle: angle,
        speed: radius * (0.75 + Math.random() * 0.6),   // px/s outward
        size: 1.5 + Math.random() * 2,
      });
    }
    if (world.bursts) world.bursts.push({ x: x, y: y, r: radius, t: 0, sparks: sparks });

    // shake the canvas a touch — makes the hit land
    world.shake = Math.max(world.shake || 0, 15);

    // sound: the detonation itself
    if (state.playSound) {
      const audio = global.FEEL && global.FEEL.audio;
      const name = (audio && audio[body.kind]) || (audio && audio.default) || 'crack';
      state.playSound(name, 1);
    }
  }

  // ---- spawn ----------------------------------------------------------

  function spawn(char, x, y) {
    const def = defFor(char);
    if (!def) return null;

    // tiny jitter so a row never stacks perfectly
    const jx = (Math.random() - 0.5) * 4;
    const jy = (Math.random() - 0.5) * 4;

    const body = new global.Physics.Body(x + jx, y + jy, {
      mass: def.mass,
      radius: def.radius,
      kind: def.kind || 'letter',
      color: def.color,
      char: char,
    });

    const kind = body.kind;

    if (kind === 'period') {
      body.gravityScale = def.sinkBoost || 1;
      body.anchorStrength = def.anchorStrength != null ? def.anchorStrength : 1;
      body.restitution = 0.05;   // dead weight — barely bounces
      body.behaviours.push(periodBehaviour);
    } else if (kind === 'comma') {
      body.springRate = def.springRate || 60;
      body.springDamping = def.springDamping != null ? def.springDamping : 3;
      body.ghostX = x;
      body.ghostY = y;
      body.ghostVX = 0;
      body.ghostVY = 0;
      // initial stretch starts the coil
      body.x += def.springTravel || 0;
      body.px = body.x;
      body.behaviours.push(commaBehaviour);
    } else if (kind === 'exclaim') {
      body.impulse = def.impulse || 400;
      body.impulseRadius = def.impulseRadius || 160;
      body.fuse = 1.2;              // max seconds before it must detonate
      body.detonated = false;
      body.behaviours.push(exclaimBehaviour);
    } else if (kind === 'question') {
      body.wobbleAmp = def.wobbleAmp || 120;
      body.wobbleHz = def.wobbleHz || 4;
      body.wobbleAxis = def.wobbleAxis || 'x';
      body.wobblePhase = Math.random() * TAU;
      body.behaviours.push(questionBehaviour);
      body.neverSleep = true;   // perpetual wobble
      body.friction = 0.02;     // near-frictionless so the wobble reads at full amplitude
    } else if (kind === 'ellipsis') {
      body.gravityScale = def.gravityScale != null ? def.gravityScale : 0.1;
      body.driftVx = def.driftVx || 40;
      body.driftWander = def.driftWander || 0;
      body.driftPhase = Math.random() * TAU;
      body.behaviours.push(ellipsisBehaviour);
      body.neverSleep = true;   // perpetual drift
      body.friction = 0.02;     // slides away freely, not gripped by the floor
    }
    // letter: no behaviour — light and shoveable.

    state.world.addBody(body);

    // exclaim detonates on arrival (one-shot), triggered by exclaimBehaviour
    // once it lands — not here at the spawn corner.

    return { body: body, advance: (def.radius || 16) * 1.55 + 5 };
  }

  // ---- public API -----------------------------------------------------

  global.Glyphs = {
    init(opts) {
      opts = opts || {};
      state.world = opts.world || null;
      state.playSound = opts.playSound || null;
    },
    spawn: spawn,
    // advance width for a char without spawning (used for spaces / layout)
    advance(char) {
      const def = defFor(char);
      if (!def) return 24;
      return (def.radius || 16) * 1.55 + 5;
    },
    isGlyph(char) {
      return !!defFor(char);
    },
  };
})(window);
