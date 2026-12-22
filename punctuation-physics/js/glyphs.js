/*
 * Punctuation Physics — character -> glyph mapping + spawn + per-symbol
 * temperament and cross-body reactions.
 * Depends on window.Physics (physics.js) and window.FEEL (feel.js).
 *
 * Letters/digits are light, shoveable bodies (the victims). Every one of the
 * printable symbols carries a distinct temperament, wired as a per-body
 * behaviour, a collision-driven reaction, or a one-shot event:
 *
 *   self-only temperaments (no neighbour action):
 *     period/anchors, comma/spring, exclaim/detonate, question/wobble,
 *     ellipsis/drift, anchor/pin, shrink/drain, glue/cling, pause/freeze,
 *     mirror/bounce, underline/flat, barrier/block, flow/slither, accent/fleck
 *
 *   cross-body reactions (read knobs from FEEL.reactions):
 *     attract ($), ripple (@), chain (;), conjunction (&), capture (()[]{}),
 *     echo (*), launch (^), shove (<>), quote ("')   — per-substep behaviours
 *     merge (+), split (/\)                              — world.onCollide hooks
 *
 * Kind vocabulary is fixed (see CONTRACT.md). A `reaction` field on a glyph
 * entry is documentation for the feel-designer; the engine branches on `kind`.
 */
(function (global) {
  'use strict';

  const TAU = Math.PI * 2;
  const MAX_ACCEL = 14000;   // clamp reaction forces (px/s^2) so far-away pulls don't explode

  const state = {
    world: null,
    playSound: null,
    openQuote: { double: null, single: null },   // first quote of a family = the open half
  };

  function reactions() {
    const r = global.FEEL && global.FEEL.reactions;
    return r || {};
  }

  function defFor(char) {
    const g = global.FEEL && global.FEEL.glyphs;
    if (!g) return null;
    return g[char] || g.letter || null;
  }

  function clamp(v, lo, hi) { return v < lo ? lo : (v > hi ? hi : v); }

  function clampAccel(ax, ay) {
    const m = Math.hypot(ax, ay);
    if (m > MAX_ACCEL) { const k = MAX_ACCEL / m; return [ax * k, ay * k]; }
    return [ax, ay];
  }

  // "first rest" — the moment a reaction becomes active (on landing).
  function atRest(world, b) {
    return !!(b.supported || (world && world.onFloor(b)));
  }

  function playReaction(kind, velocity) {
    if (!state.playSound) return;
    const audio = global.FEEL && global.FEEL.audio;
    const name = (audio && audio[kind]) || (audio && audio.default) || 'tick';
    state.playSound(name, velocity == null ? 0.8 : velocity);
  }

  // ---- v1 behaviours (preserved) --------------------------------------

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

  // ---- new self-only temperaments -------------------------------------

  // anchor (#): very heavy + high gravity (set at spawn); pins flat on landing.
  function anchorBehaviour(b, dt, time, world) {
    if (!b.pinned && world && world.onFloor(b)) {
      b.pinned = true;
      b.anchorX = b.x; b.anchorY = b.y;
    }
    if (b.pinned) {
      b.x = b.anchorX; b.y = b.anchorY;
      b.px = b.anchorX; b.py = b.anchorY;
      b.vx = 0; b.vy = 0;
      b.invMass = 0;
    }
  }

  // shrink (%): drains until it winks out.
  function shrinkBehaviour(b, dt, time, world) {
    b.radius -= b.shrinkRate * dt;
    if (b.radius <= b.minRadius) {
      b.retired = true;
      if (world) world.enqueue(function () { world.removeBody(b); });
    }
  }

  // pause (:): lands, freezes hard, holds a beat, then releases.
  function pauseBehaviour(b, dt, time, world) {
    if (!b.armed) {
      if (atRest(world, b)) {
        b.armed = true;
        b.pauseUntil = time + b.pauseDuration;
      }
      return;
    }
    if (time < b.pauseUntil) {
      b.vx = 0; b.vy = 0;
      b.px = b.x; b.py = b.y;
    }
  }

  // barrier (|): heavy; pins rigid on landing so it blocks falling bodies.
  function barrierBehaviour(b, dt, time, world) {
    if (!b.pinned && world && world.onFloor(b)) {
      b.pinned = true;
      b.anchorX = b.x; b.anchorY = b.y;
    }
    if (b.pinned) {
      b.x = b.anchorX; b.y = b.anchorY;
      b.px = b.anchorX; b.py = b.anchorY;
      b.vx = 0; b.vy = 0;
      b.invMass = 0;
    }
  }

  // flow (~): low gravity + a side-to-side slither so it slips into gaps.
  function flowBehaviour(b, dt, time, world) {
    b.ax += Math.sin(time * 1.7 + b.flowPhase) * b.flowVx;
  }

  // ---- cross-body reactions (per-substep behaviours) ------------------

  // attract ($): a soft gravity well pulling nearby bodies toward itself.
  function attractBehaviour(b, dt, time, world) {
    const k = reactions().attract || {};
    const range = k.range != null ? k.range : 220;
    const force = k.force != null ? k.force : 260;
    const near = world.bodiesWithinRadius(b.x, b.y, range, { exclude: b });
    let pulling = false;
    for (let i = 0; i < near.length; i++) {
      const o = near[i];
      if (o.sleeping) o.wake();
      const dx = b.x - o.x, dy = b.y - o.y;
      const d = Math.hypot(dx, dy) || 1;
      // Already touching the magnet: let contact + friction hold it. Pulling a
      // body that is pressed against $ would fight the collision solver and
      // keep the pile churning forever.
      if (d < b.radius + o.radius + 1) continue;
      const falloff = 1 - d / range;
      const mag = force * falloff;
      const acc = clampAccel(dx / d * mag, dy / d * mag);
      o.ax += acc[0]; o.ay += acc[1];
      pulling = true;
    }
    if (pulling) {
      if (!b._humAt || time - b._humAt > 0.4) {
        b._humAt = time;
        playReaction('attract', 0.18);
      }
    }
  }

  // ripple (@): every interval, emit an expanding ring that pushes bodies outward.
  function rippleBehaviour(b, dt, time, world) {
    const k = reactions().ripple || {};
    const interval = k.interval != null ? k.interval : 1.4;
    const range = k.range != null ? k.range : 240;
    const force = k.force != null ? k.force : 160;
    if (b.nextPulse == null) b.nextPulse = time + interval * 0.5;
    if (time >= b.nextPulse) {
      b.nextPulse = time + interval;
      const near = world.bodiesWithinRadius(b.x, b.y, range, { exclude: b });
      for (let i = 0; i < near.length; i++) {
        const o = near[i];
        const dx = o.x - b.x, dy = o.y - b.y;
        const d = Math.hypot(dx, dy) || 1;
        const falloff = 1 - d / range;
        world.kick(o, dx / d * force * falloff, dy / d * force * falloff);
      }
      if (world.rings) world.rings.push({ x: b.x, y: b.y, r0: b.radius, r1: range, t: 0, dur: 0.55 });
      playReaction('ripple', 0.7);
    }
  }

  // chain (;): on first rest, springs itself to the nearest body and dangles.
  function chainBehaviour(b, dt, time, world) {
    if (!b.armed) {
      if (atRest(world, b)) {
        b.armed = true;
        const target = world.nearestBody(b.x, b.y, { exclude: b });
        if (target) {
          b.chainTarget = target;
          playReaction('chain', 0.7);
        }
      }
      return;
    }
    const t = b.chainTarget;
    if (!t) return;
    const dx = b.x - t.x, dy = b.y - t.y;
    b.ax -= dx * b.springRate;
    b.ay -= dy * b.springRate;
    b.ax -= b.vx * b.springDamping;
    b.ay -= b.vy * b.springDamping;
  }

  // conjunction (&): on first rest, locks its two nearest non-& neighbours and
  // draws them toward their shared midpoint ("this & that").
  function conjunctionBehaviour(b, dt, time, world) {
    const k = reactions().conjunction || {};
    const range = k.range != null ? k.range : 260;
    const force = k.force != null ? k.force : 420;
    if (!b.armed) {
      if (atRest(world, b)) {
        b.armed = true;
        const a = world.nearestBody(b.x, b.y, { exclude: b, excludeKinds: 'conjunction', maxDist: range });
        const c = world.nearestBody(b.x, b.y, { exclude: [b, a], excludeKinds: 'conjunction', maxDist: range });
        if (a) b.lockA = a;
        if (c) b.lockB = c;
        if (a || c) playReaction('conjunction', 0.8);
      }
      return;
    }
    const targets = [];
    if (b.lockA) targets.push(b.lockA);
    if (b.lockB) targets.push(b.lockB);
    if (!targets.length) return;
    let mx = 0, my = 0;
    for (let i = 0; i < targets.length; i++) { mx += targets[i].x; my += targets[i].y; }
    mx /= targets.length; my /= targets.length;
    for (let i = 0; i < targets.length; i++) {
      const o = targets[i];
      if (o.sleeping) o.wake();
      const dx = mx - o.x, dy = my - o.y;
      const d = Math.hypot(dx, dy);
      if (d < 2) continue;
      const acc = clampAccel(dx / d * force, dy / d * force);
      o.ax += acc[0]; o.ay += acc[1];
    }
  }

  // echo (*): on first rest, spawns copies of its nearest neighbour. One-shot.
  function echoBehaviour(b, dt, time, world) {
    const k = reactions().echo || {};
    const count = k.count != null ? k.count : 2;
    const jitter = k.jitter != null ? k.jitter : 120;
    if (!b.armed) {
      if (atRest(world, b)) {
        b.armed = true;
        const target = world.nearestBody(b.x, b.y, { exclude: b, excludeKinds: 'echo' });
        if (target) {
          for (let i = 0; i < count; i++) {
            const jx = (Math.random() - 0.5) * jitter;
            const jy = (Math.random() - 0.5) * jitter;
            const vx = (Math.random() - 0.5) * 120;
            const vy = -40 - Math.random() * 80;
            const src = target, tx = target.x + jx, ty = target.y + jy;
            world.enqueue(function () { world.spawnCopy(src, tx, ty, vx, vy); });
          }
          playReaction('echo', 0.8);
        }
      }
    }
  }

  // launch (^): fires the nearest body that comes to rest on (or just above) it
  // straight upward. One-shot. It scans continuously (the springboard never
  // sleeps) so a body landing on it *after* the board has settled still fires —
  // which is how a springboard is actually encountered in normal typing.
  function launchBehaviour(b, dt, time, world) {
    if (b.fired) return;
    const k = reactions().launch || {};
    const impulse = k.impulse != null ? k.impulse : 900;
    const range = k.range != null ? k.range : 240;
    const near = world.bodiesWithinRadius(b.x, b.y, range, { exclude: b, excludeKinds: 'launch' });
    for (let i = 0; i < near.length; i++) {
      const o = near[i];
      if (o.y >= b.y - 6) continue;                  // must be above the board
      if (!(o.supported || o.speed() < 40)) continue; // must have come to rest
      b.fired = true;
      world.kick(o, 0, -impulse);
      world.kick(b, 0, -impulse * 0.15);             // the board recoils a touch
      playReaction('launch', 0.9);
      break;
    }
  }

  // shove (<>): continuous one-way wind. dir = -1 (left) / +1 (right).
  function shoveBehaviour(b, dt, time, world) {
    const k = reactions().shove || {};
    const range = k.range != null ? k.range : 200;
    const force = k.force != null ? k.force : 300;
    const dir = b.shoveDir != null ? b.shoveDir : -1;
    const near = world.bodiesWithinRadius(b.x, b.y, range, { exclude: b });
    let strong = false;
    for (let i = 0; i < near.length; i++) {
      const o = near[i];
      if (o.sleeping) o.wake();
      o.ax += dir * force;
      strong = true;
    }
    // the arrow rides its own wake: a faint backward drift
    b.ax -= dir * force * 0.05;
    if (strong) {
      if (!b._swooshAt || time - b._swooshAt > 0.45) {
        b._swooshAt = time;
        playReaction('shove', 0.35);
      }
    }
  }

  // capture ( ( ) [ ] { } ): a matched open+close of the same family becomes a
  // cage — the pair drifts together to `gap`, then holds whatever fell between.
  function captureBehaviour(b, dt, time, world) {
    const k = reactions().capture || {};
    const gap = k.gap != null ? k.gap : 120;
    const hold = k.holdStrength != null ? k.holdStrength : 900;
    const damp = k.holdDamping != null ? k.holdDamping : 6;
    if (!b.partner) {
      // pair with the first unpaired opposite-side bracket of the same family
      const bodies = world.bodies;
      for (let i = 0; i < bodies.length; i++) {
        const o = bodies[i];
        if (o === b || o.kind !== 'capture' || o.family !== b.family || o.side === b.side) continue;
        if (o.partner) continue;
        b.partner = o; o.partner = b;
        break;
      }
    }
    if (!b.partner) return;
    const p = b.partner;
    // converge to the target gap
    const dx = p.x - b.x, dy = p.y - b.y;
    const d = Math.hypot(dx, dy);
    if (d > 1) {
      const nx = dx / d, ny = dy / d;
      const diff = clamp(d - gap, -400, 400);
      b.ax += nx * diff * hold * 0.5;
      b.ay += ny * diff * hold * 0.5;
      b.ax -= b.vx * damp * 0.5;
      b.ay -= b.vy * damp * 0.5;
    }
    // only the open side holds the wrapped bodies + announces the cage
    if (b.side === 'open') {
      const mx = (b.x + p.x) / 2, my = (b.y + p.y) / 2;
      const wrapped = world.bodiesWithinSpan(b.x, b.y, p.x, p.y, gap * 0.6, { exclude: [b, p], excludeKinds: 'capture' });
      if (wrapped.length && !b.closed) {
        b.closed = true;
        playReaction('capture', 0.85);
      }
      for (let i = 0; i < wrapped.length; i++) {
        const o = wrapped[i];
        if (o.sleeping) o.wake();
        const ox = mx - o.x, oy = my - o.y;
        const acc = clampAccel(ox * hold, oy * hold);
        o.ax += acc[0]; o.ay += acc[1];
        o.ax -= o.vx * damp;
        o.ay -= o.vy * damp;
      }
    }
  }

  // quote ( " ' ): a matched pair wraps + softly highlights the bodies between.
  // The first quote of a family opens, the next closes.
  function quoteBehaviour(b, dt, time, world) {
    const k = reactions().quote || {};
    const gap = k.gap != null ? k.gap : 160;
    const hold = k.holdStrength != null ? k.holdStrength : 600;
    const damp = k.holdDamping != null ? k.holdDamping : 5;
    if (!b.partner || b.quoteRole !== 'open') return;
    const p = b.partner;
    // open drives both halves toward `gap`
    const dx = p.x - b.x, dy = p.y - b.y;
    const d = Math.hypot(dx, dy);
    if (d > 1) {
      const nx = dx / d, ny = dy / d;
      const diff = clamp(d - gap, -400, 400);
      const fx = nx * diff * hold * 0.5;
      const fy = ny * diff * hold * 0.5;
      b.ax += fx; b.ay += fy;
      p.ax -= fx; p.ay -= fy;
      b.ax -= b.vx * damp * 0.5; b.ay -= b.vy * damp * 0.5;
      p.ax -= p.vx * damp * 0.5; p.ay -= p.vy * damp * 0.5;
    }
    const mx = (b.x + p.x) / 2, my = (b.y + p.y) / 2;
    const wrapped = world.bodiesWithinSpan(b.x, b.y, p.x, p.y, gap * 0.6, { exclude: [b, p], excludeKinds: 'quote' });
    if (wrapped.length && !b.closed) {
      b.closed = true;
      playReaction('quote', 0.85);   // chime on close
    }
    for (let i = 0; i < wrapped.length; i++) {
      const o = wrapped[i];
      if (o.sleeping) o.wake();
      const ox = mx - o.x, oy = my - o.y;
      const acc = clampAccel(ox * hold, oy * hold);
      o.ax += acc[0]; o.ay += acc[1];
      o.ax -= o.vx * damp;
      o.ay -= o.vy * damp;
    }
    // soft glow ring around the wrapped cluster (drawn by main.js). The colour
    // rides the open quote's own hue so the ring tracks the two-tone quote
    // palette (lavender double / rose single) instead of a hardcoded lilac.
    b.glow = { x: mx, y: my, r: (d > 1 ? d : 1) * 0.5 + b.radius, color: b.color };
  }

  // ---- collision-driven reactions (merge + split) ---------------------

  // split: a blade (/ or \) cleaves a struck body into two halves.
  function trySplit(blade, victim) {
    if (victim.retired) return;
    const k = reactions().split || {};
    const minRadius = k.minRadius != null ? k.minRadius : 7;
    const impulse = k.impulse != null ? k.impulse : 220;
    if (victim.radius < minRadius) return;
    // strike normal: from blade toward victim
    const dx = victim.x - blade.x, dy = victim.y - blade.y;
    const d = Math.hypot(dx, dy) || 1;
    const nx = dx / d, ny = dy / d;
    victim.retired = true;
    const wx = victim.x, wy = victim.y, w = state.world;
    w.enqueue(function () {
      w.splitBody(victim, wx, wy, nx, ny, impulse);
      playReaction('split', 0.9);
    });
  }

  // merge: a per-substep behaviour — two same-tier + that overlap fuse into one
  // bigger, heavier + (tier-capped). Detected by overlap (not approach velocity)
  // so two adjacent + type right next to each other still fuse.
  function mergeBehaviour(b, dt, time, world) {
    if (b.retired) return;
    const k = reactions().merge || {};
    const maxTier = k.maxTier != null ? k.maxTier : 3;
    const tier = b.tier != null ? b.tier : 0;
    if (tier >= maxTier) return;
    const bodies = world.bodies;
    for (let i = 0; i < bodies.length; i++) {
      const o = bodies[i];
      if (o === b || o.retired || o.kind !== 'merge') continue;
      if ((o.tier != null ? o.tier : 0) !== tier) continue;
      const dx = o.x - b.x, dy = o.y - b.y;
      const d = Math.hypot(dx, dy);
      // Widen the fuse window past contact (radius+radius) so two adjacent +
      // that settle a hair apart still merge — a pair must never strand at
      // 38–39px when the pen advances only ~34.5px.
      if (d < b.radius + o.radius + 2) {
        tryMerge(b, o);
        break;
      }
    }
  }

  // merge: two same-tier + fuse into one bigger, heavier + (tier-capped).
  function tryMerge(a, b) {
    if (a.retired || b.retired) return;
    const k = reactions().merge || {};
    const maxTier = k.maxTier != null ? k.maxTier : 3;
    const tier = (a.tier != null ? a.tier : 0);
    if (tier >= maxTier) return;   // at the cap, same-tier + just bounce
    const radius = a.radius * (k.radiusGrowth != null ? k.radiusGrowth : 1.35);
    const mass = a.mass * (k.massGrowth != null ? k.massGrowth : 2.0);
    const color = a.color;
    a.retired = true; b.retired = true;
    const ax = (a.x + b.x) / 2, ay = (a.y + b.y) / 2, w = state.world;
    w.enqueue(function () {
      const m = w.mergeBodies(a, b, { mass: mass, radius: radius, kind: 'merge', char: '+', color: color });
      if (m) {
        m.tier = tier + 1;
        m.behaviours.push(mergeBehaviour);
      }
      if (w.rings) w.rings.push({ x: ax, y: ay, r0: radius * 0.4, r1: radius * 1.3, t: 0, dur: 0.3 });
      playReaction('merge', 0.85);
    });
  }

  function setupCollide(world) {
    // split is the only collision-driven reaction: a blade cleaves the body it
    // strikes — and only on a real strike (impact above the pop threshold).
    const threshold = (global.FEEL && global.FEEL.physics && global.FEEL.physics.impactPopThreshold != null)
      ? global.FEEL.physics.impactPopThreshold : 180;
    world.onCollide = function (a, b, impact) {
      if (impact < threshold) return;
      const aBlade = a.kind === 'split' && !a.retired;
      const bBlade = b.kind === 'split' && !b.retired;
      if (aBlade && !bBlade) trySplit(a, b);
      else if (bBlade && !aBlade) trySplit(b, a);
      else if (aBlade && bBlade) trySplit(a, b);   // both blades: split b
    };
  }

  // ---- spawn ----------------------------------------------------------

  function spawn(char, x, y) {
    const def = defFor(char);
    if (!def) return null;

    // Tiny jitter so a row never stacks perfectly. `+` is exempt: two adjacent
    // pluses must overlap to fuse, and jitter was pushing ~1-in-6 pairs just
    // past the merge threshold (pen advance ≈ 34.5px vs 2×radius = 38px).
    const jitterAmt = def.kind === 'merge' ? 0 : 4;
    const jx = (Math.random() - 0.5) * jitterAmt;
    const jy = (Math.random() - 0.5) * jitterAmt;

    const body = new global.Physics.Body(x + jx, y + jy, {
      mass: def.mass,
      radius: def.radius,
      kind: def.kind || 'letter',
      color: def.color,
      char: char,
    });

    const kind = body.kind;

    // ---- v1 temperaments (preserved) ----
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
      body.x += def.springTravel || 0;
      body.px = body.x;
      body.behaviours.push(commaBehaviour);
    } else if (kind === 'exclaim') {
      body.impulse = def.impulse || 400;
      body.impulseRadius = def.impulseRadius || 160;
      body.fuse = 1.2;
      body.detonated = false;
      body.behaviours.push(exclaimBehaviour);
    } else if (kind === 'question') {
      body.wobbleAmp = def.wobbleAmp || 120;
      body.wobbleHz = def.wobbleHz || 4;
      body.wobbleAxis = def.wobbleAxis || 'x';
      body.wobblePhase = Math.random() * TAU;
      body.behaviours.push(questionBehaviour);
      body.neverSleep = true;
      body.friction = 0.02;
    } else if (kind === 'ellipsis') {
      body.gravityScale = def.gravityScale != null ? def.gravityScale : 0.1;
      body.driftVx = def.driftVx || 40;
      body.driftWander = def.driftWander || 0;
      body.driftPhase = Math.random() * TAU;
      body.behaviours.push(ellipsisBehaviour);
      body.neverSleep = true;
      body.friction = 0.02;
    }

    // ---- new self-only temperaments ----
    else if (kind === 'anchor') {
      body.gravityScale = def.gravityScale != null ? def.gravityScale : 2.2;
      body.restitution = def.restitution != null ? def.restitution : 0.02;
      body.friction = 0.9;
      body.behaviours.push(anchorBehaviour);
    } else if (kind === 'shrink') {
      body.shrinkRate = def.shrinkRate != null ? def.shrinkRate : 6;
      body.minRadius = def.minRadius != null ? def.minRadius : 3;
      body.behaviours.push(shrinkBehaviour);
    } else if (kind === 'glue') {
      body.restitution = def.restitution != null ? def.restitution : 0;
      body.friction = def.friction != null ? def.friction : 0.98;
    } else if (kind === 'pause') {
      body.pauseDuration = def.pauseDuration != null ? def.pauseDuration : 0.6;
      body.behaviours.push(pauseBehaviour);
    } else if (kind === 'mirror') {
      body.restitution = def.restitution != null ? def.restitution : 1.0;
    } else if (kind === 'underline') {
      // passive: draws as a flat bar (no behaviour)
    } else if (kind === 'barrier') {
      body.restitution = 0.02;
      body.friction = 0.9;
      body.behaviours.push(barrierBehaviour);
    } else if (kind === 'flow') {
      body.gravityScale = def.gravityScale != null ? def.gravityScale : 0.5;
      body.flowVx = def.flowVx != null ? def.flowVx : 60;
      body.flowPhase = Math.random() * TAU;
      body.friction = 0.05;
      body.behaviours.push(flowBehaviour);
    } else if (kind === 'accent') {
      // backtick (`): a light fleck that floats down slowly and taps on landing.
      body.gravityScale = def.gravityScale != null ? def.gravityScale : 0.3;
      body.restitution = def.restitution != null ? def.restitution : 0.5;
      body.friction = 0.3;
    }

    // ---- cross-body reactions ----
    else if (kind === 'attract') {
      body.behaviours.push(attractBehaviour);
      body.neverSleep = true;   // the magnet keeps pulling while "resting"
      body.friction = 0.02;
    } else if (kind === 'ripple') {
      body.behaviours.push(rippleBehaviour);
      body.neverSleep = true;   // sonar keeps pulsing after it lands
      body.friction = 0.02;
    } else if (kind === 'chain') {
      body.springRate = def.springRate != null ? def.springRate : 90;
      body.springDamping = def.springDamping != null ? def.springDamping : 3;
      body.behaviours.push(chainBehaviour);
    } else if (kind === 'conjunction') {
      body.behaviours.push(conjunctionBehaviour);
    } else if (kind === 'capture') {
      body.family = def.family || 'round';
      body.side = def.side || 'open';
      body.behaviours.push(captureBehaviour);
    } else if (kind === 'split') {
      body.restitution = 0.3;   // the blade itself bounces a touch; splits via onCollide
    } else if (kind === 'echo') {
      body.behaviours.push(echoBehaviour);
    } else if (kind === 'launch') {
      body.behaviours.push(launchBehaviour);
      body.neverSleep = true;   // the springboard stays armed for a later landing
      body.friction = 0.05;
    } else if (kind === 'shove') {
      body.shoveDir = def.dir != null ? def.dir : -1;
      body.behaviours.push(shoveBehaviour);
      body.neverSleep = true;   // the conveyor keeps shoving while "resting"
      body.friction = 0.02;
    } else if (kind === 'quote') {
      body.family = def.family || 'double';
      // pair by order of appearance: first opens, next closes
      const fam = state.openQuote;
      if (fam[body.family]) {
        body.quoteRole = 'close';
        body.partner = fam[body.family];
        fam[body.family].partner = body;
        fam[body.family] = null;
      } else {
        body.quoteRole = 'open';
        fam[body.family] = body;
      }
      body.behaviours.push(quoteBehaviour);
    } else if (kind === 'merge') {
      body.tier = 0;   // merge is a per-substep overlap behaviour
      body.behaviours.push(mergeBehaviour);
    }
    // letter / digit: no behaviour — light and shoveable.

    state.world.addBody(body);

    return { body: body, advance: (def.radius || 16) * 1.55 + 5 };
  }

  // ---- public API -----------------------------------------------------

  global.Glyphs = {
    init(opts) {
      opts = opts || {};
      state.world = opts.world || null;
      state.playSound = opts.playSound || null;
      if (state.world) setupCollide(state.world);
    },
    reset() {
      state.openQuote.double = null;
      state.openQuote.single = null;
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
