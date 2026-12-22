/*
 * Punctuation Physics — hand-rolled Verlet rigid-body engine.
 * No dependencies. Exposes window.Physics = { Body, World }.
 *
 * Bodies are circles. The static environment (floor + left/right walls) is a set
 * of capsules (line segments with a radius). Collision is therefore
 * circle-circle (body vs body) and circle-capsule (body vs floor/wall).
 *
 * Integration is Verlet (position-based, velocity implicit). Constraints are
 * solved by iterative positional relaxation. Bodies can "sleep" when they come
 * to rest on a support, which is what keeps the scene jitter-free at rest.
 */
(function (global) {
  'use strict';

  function clamp(v, lo, hi) {
    return v < lo ? lo : (v > hi ? hi : v);
  }

  // Safety net: cap velocity so a body can never tunnel through a wall in one
  // substep (max substep travel ~ MAX_SPEED/substeps, kept well under body radius).
  const MAX_SPEED = 2600;

  class Body {
    constructor(x, y, opts) {
      opts = opts || {};
      this.x = x;
      this.y = y;
      this.px = x;               // previous position (Verlet)
      this.py = y;
      this.vx = 0;               // cached velocity (px/s), derived from Verlet
      this.vy = 0;
      this.ax = 0;               // accumulated acceleration, reset each substep
      this.ay = 0;

      this.mass = opts.mass != null ? opts.mass : 1;
      this.invMass = 1 / this.mass;
      this.radius = opts.radius != null ? opts.radius : 16;
      this.kind = opts.kind || 'letter';
      this.char = opts.char || '';
      this.color = opts.color || '#cccccc';

      this.gravityScale = 1;     // per-body gravity multiplier
      this.restitution = opts.restitution != null ? opts.restitution : 0.2;
      this.friction = opts.friction != null ? opts.friction : null;   // null = use world.friction
      this.behaviours = [];      // fn(body, dt, time, world), called each substep

      // rest / sleep
      this.supported = false;
      this.restFrames = 0;
      this.sleeping = false;
      this.neverSleep = false;   // perpetual behaviours (question wobble, ellipsis drift) stay awake
      this.time = 0;             // age in seconds (oscillator phases etc.)
    }

    speed() {
      return Math.hypot(this.vx, this.vy);
    }

    wake() {
      if (this.sleeping) {
        this.sleeping = false;
        this.px = this.x;
        this.py = this.y;
        this.vx = 0;
        this.vy = 0;
        this.restFrames = 0;
      }
    }

    applyVelocityChange(dvx, dvy, dt) {
      // Change velocity by (dvx, dvy) while keeping Verlet prev-position consistent.
      //
      // A sleeping body is un-frozen by any touch; an *awake* body's rest counter is
      // deliberately left alone here. updateSleep() is the single place that resets
      // restFrames (based on speed + support). If this method reset it too, every
      // gravity-vs-floor settling correction (~gravity/substeps px/s every substep)
      // and friction stabilisation would keep a resting body awake forever and sleep
      // would never engage.
      if (this.sleeping) this.wake();
      this.px -= dvx * dt;
      this.py -= dvy * dt;
      this.vx += dvx;
      this.vy += dvy;
    }
  }

  class World {
    constructor(config) {
      config = config || {};
      this.gravity = config.gravity != null ? config.gravity : 1600;
      this.airDrag = config.airDrag != null ? config.airDrag : 0.994;
      this.iterations = config.iterations != null ? config.iterations : 4;
      this.substeps = config.substeps != null ? config.substeps : 3;
      this.impactPopThreshold = config.impactPopThreshold != null ? config.impactPopThreshold : 180;
      this.restSpeed = config.restSpeed != null ? config.restSpeed : 26;
      this.restFrames = config.restFrames != null ? config.restFrames : 20;

      this.restitution = 0.2;
      this.friction = 0.35;

      this.bodies = [];
      this.capsules = [];
      this.bursts = [];          // transient visual events: {x, y, r, t, sparks[]}
      this.shake = 0;            // px — canvas shake amplitude (decays each frame)
      this.floorY = null;        // set by main.js (comma ghost anchors rest here)
      this.time = 0;
      // Must match the per-substep timestep so external kicks (spawn impulses)
      // set prev-position consistently with the next integrate() call.
      this.dt = 1 / (60 * this.substeps);

      this.onImpact = null;      // fn(a, b, impactSpeed) — set by main.js
    }

    addBody(body) {
      this.bodies.push(body);
      return body;
    }

    removeBody(body) {
      const i = this.bodies.indexOf(body);
      if (i >= 0) this.bodies.splice(i, 1);
    }

    // True only when the body rests directly on the floor capsule — the one
    // stable support a period may anchor to. Deliberately ignores body-vs-body
    // contact so a transient mid-air touch can never pin a period.
    onFloor(b) {
      for (let i = 0; i < this.capsules.length; i++) {
        const cap = this.capsules[i];
        if (cap.tag === 'floor' && b.y + b.radius >= cap.ay - cap.r - 1.5) return true;
      }
      return false;
    }

    setBounds(left, top, right, bottom) {
      // Capsules are segments with a radius. A body can slip past an *endpoint*,
      // so the corner gap between floor/left/right/top used to let a fast body
      // escape and free-fall forever. Extend every capsule far beyond the box so
      // no reachable endpoint exists — the crossing segments seal the corners.
      const EXT = 100000;
      this.capsules = [
        { ax: left - EXT, ay: bottom,      bx: right + EXT, by: bottom,      r: 2, tag: 'floor' },
        { ax: left,       ay: top - EXT,   bx: left,        by: bottom + EXT, r: 2, tag: 'left'  },
        { ax: right,      ay: top - EXT,   bx: right,       by: bottom + EXT, r: 2, tag: 'right' },
        { ax: left - EXT, ay: top,         bx: right + EXT, by: top,         r: 2, tag: 'top'   },
      ];
    }

    step(frameDt) {
      if (frameDt <= 0) return;
      frameDt = Math.min(frameDt, 1 / 20);   // clamp tab-switch spikes
      const subDt = frameDt / this.substeps;
      this.dt = subDt;
      for (let s = 0; s < this.substeps; s++) this.substep(subDt);
    }

    substep(dt) {
      this.time += dt;
      const bodies = this.bodies;

      // 1) behaviours + forces
      for (let i = 0; i < bodies.length; i++) {
        const b = bodies[i];
        if (b.sleeping) continue;
        b.time += dt;
        b.ax = 0;
        b.ay = 0;
        b.ay += this.gravity * b.gravityScale;
        const fns = b.behaviours;
        for (let k = 0; k < fns.length; k++) fns[k](b, dt, this.time, this);
        b.supported = false;
      }

      // 2) integrate (Verlet)
      for (let i = 0; i < bodies.length; i++) {
        const b = bodies[i];
        if (b.sleeping) continue;
        this.integrate(b, dt);
      }

      // 3) constraints (collisions), iterated for stability
      for (let it = 0; it < this.iterations; it++) {
        this.solveBodies(dt);
        this.solveCapsules(dt);
      }

      // 4) sleep
      this.updateSleep();
    }

    integrate(b, dt) {
      const drag = this.airDrag;
      let vx = ((b.x - b.px) / dt) * drag;
      let vy = ((b.y - b.py) / dt) * drag;
      const sp = Math.hypot(vx, vy);
      if (sp > MAX_SPEED) {
        const k = MAX_SPEED / sp;
        vx *= k;
        vy *= k;
      }
      b.px = b.x;
      b.py = b.y;
      b.x += vx * dt + b.ax * dt * dt;
      b.y += vy * dt + b.ay * dt * dt;
      b.vx = (b.x - b.px) / dt;
      b.vy = (b.y - b.py) / dt;
    }

    kick(body, dvx, dvy) {
      // Instantaneous velocity change (px/s) — impulses / detonations.
      const dt = this.dt || (1 / 60);
      body.applyVelocityChange(dvx, dvy, dt);
    }

    solveBodies(dt) {
      const bodies = this.bodies;
      for (let i = 0; i < bodies.length; i++) {
        const a = bodies[i];
        for (let j = i + 1; j < bodies.length; j++) {
          const b = bodies[j];
          if (a.sleeping && b.sleeping) continue;
          this.resolvePair(a, b, dt);
        }
      }
    }

    resolvePair(a, b, dt) {
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const minDist = a.radius + b.radius;
      const distSq = dx * dx + dy * dy;
      if (distSq >= minDist * minDist) return;

      let nx, ny, dist;
      if (distSq < 1e-9) {
        nx = 0; ny = -1; dist = 0;         // overlapping centres — nudge up
      } else {
        dist = Math.sqrt(distSq);
        nx = dx / dist;
        ny = dy / dist;
      }

      const overlap = minDist - dist;

      const aInv = a.sleeping ? 0 : a.invMass;
      const bInv = b.sleeping ? 0 : b.invMass;
      const totalInv = aInv + bInv;
      if (totalInv <= 0) return;
      const wA = aInv / totalInv;
      const wB = bInv / totalInv;

      // positional relaxation, split by inverse mass (sleepers = infinite mass)
      a.x -= nx * overlap * wA;
      a.y -= ny * overlap * wA;
      b.x += nx * overlap * wB;
      b.y += ny * overlap * wB;

      // relative normal velocity (b relative to a along n; n points a -> b)
      const rvn = (b.vx - a.vx) * nx + (b.vy - a.vy) * ny;
      if (rvn < 0) {
        const impact = -rvn;
        if (impact >= this.restSpeed) {
          if (a.sleeping) a.wake();
          if (b.sleeping) b.wake();
        }
        // low-speed contacts are inelastic — kills "chatter" so bodies settle
        const e = impact < this.restSpeed * 1.5 ? 0 : (a.restitution + b.restitution) / 2;
        if (!a.sleeping && !b.sleeping) {
          const j = -(1 + e) * rvn / totalInv;
          a.applyVelocityChange(-nx * j * a.invMass, -ny * j * a.invMass, dt);
          b.applyVelocityChange( nx * j * b.invMass,  ny * j * b.invMass, dt);
        } else {
          // exactly one sleeper: reflect only the awake body off it
          const awake = a.sleeping ? b : a;
          const sign = awake === b ? 1 : -1;
          const dv = -(1 + e) * rvn;
          awake.applyVelocityChange(nx * dv * sign, ny * dv * sign, dt);
        }
        this.emitImpact(a, b, impact);
      }

      // mark support: the body on top is supported by the one below
      if (ny < -0.3) b.supported = true;
      else if (ny > 0.3) a.supported = true;
    }

    solveCapsules(dt) {
      const bodies = this.bodies;
      for (let i = 0; i < bodies.length; i++) {
        const b = bodies[i];
        if (b.sleeping) continue;
        for (let c = 0; c < this.capsules.length; c++) {
          this.resolveCapsule(b, this.capsules[c], dt);
        }
      }
    }

    resolveCapsule(b, cap, dt) {
      // closest point on the segment to the body centre
      const abx = cap.bx - cap.ax;
      const aby = cap.by - cap.ay;
      const lenSq = abx * abx + aby * aby;
      let t = 0;
      if (lenSq > 0) {
        t = clamp(((b.x - cap.ax) * abx + (b.y - cap.ay) * aby) / lenSq, 0, 1);
      }
      const cx = cap.ax + abx * t;
      const cy = cap.ay + aby * t;

      const dx = b.x - cx;
      const dy = b.y - cy;
      const minDist = b.radius + cap.r;
      const distSq = dx * dx + dy * dy;
      if (distSq >= minDist * minDist) return;

      let nx, ny, dist;
      if (distSq < 1e-9) {
        nx = 0; ny = -1; dist = 0;
      } else {
        dist = Math.sqrt(distSq);
        nx = dx / dist;
        ny = dy / dist;
      }

      const overlap = minDist - dist;
      b.x += nx * overlap;
      b.y += ny * overlap;

      const rvn = b.vx * nx + b.vy * ny;
      if (rvn < 0) {
        const impact = -rvn;
        const e = impact < this.restSpeed * 1.5 ? 0 : b.restitution;
        b.applyVelocityChange(nx * -(1 + e) * rvn,
                              ny * -(1 + e) * rvn, dt);
        this.applyFriction(b, nx, ny, dt);
        this.emitImpact(b, cap, impact);
      } else {
        // resting contact — damp any sliding
        this.applyFriction(b, nx, ny, dt);
      }

      if (cap.tag === 'floor' && ny < -0.5) b.supported = true;
    }

    applyFriction(b, nx, ny, dt) {
      const friction = b.friction != null ? b.friction : this.friction;
      if (friction <= 0) return;
      const tx = -ny;
      const ty = nx;
      const rvt = b.vx * tx + b.vy * ty;
      if (Math.abs(rvt) > 1) {
        b.applyVelocityChange(-tx * rvt * friction,
                              -ty * rvt * friction, dt);
      }
    }

    emitImpact(a, b, impact) {
      if (!this.onImpact) return;
      if (impact < this.impactPopThreshold) return;
      this.onImpact(a, b, impact);
    }

    updateSleep() {
      const bodies = this.bodies;
      for (let i = 0; i < bodies.length; i++) {
        const b = bodies[i];
        if (b.neverSleep) continue;   // wobbling / drifting marks stay alive by design
        if (b.sleeping) {
          // A sleeper whose support vanished (e.g. knocked away) must wake.
          if (!this.checkSupport(b)) b.wake();
          continue;
        }
        if (b.speed() < this.restSpeed && b.supported) {
          b.restFrames++;
          if (b.restFrames >= this.restFrames) {
            b.sleeping = true;
            b.vx = 0;
            b.vy = 0;
            b.px = b.x;
            b.py = b.y;
          }
        } else {
          b.restFrames = 0;
        }
      }
    }

    checkSupport(b) {
      // floor — account for the floor capsule's own radius: a resting body sits
      // with its bottom at cap.ay - cap.r, not cap.ay.
      for (let i = 0; i < this.capsules.length; i++) {
        const cap = this.capsules[i];
        if (cap.tag === 'floor' && b.y + b.radius >= cap.ay - cap.r - 0.75) return true;
      }
      // another body directly below, within contact reach — but it only counts
      // as support if it is itself stable (floor-settled, sleeping, or a rigid
      // anchor). A falling body can never prop anything up, so a transient
      // mid-air contact can't let a body sleep while floating.
      for (let i = 0; i < this.bodies.length; i++) {
        const o = this.bodies[i];
        if (o === b) continue;
        const dx = b.x - o.x;
        const dy = o.y - b.y;              // o below b => dy > 0
        if (dy < 0) continue;
        const reach = b.radius + o.radius;
        if (Math.abs(dx) < reach * 0.9 && dy < reach + 0.75) {
          if (o.invMass === 0 || o.sleeping || this.onFloor(o)) return true;
        }
      }
      return false;
    }
  }

  global.Physics = { Body: Body, World: World };
})(window);
