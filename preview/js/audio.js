/*
 * Punctuation Physics — AudioPalette.
 *
 * A tiny synthesised collision palette built from oscillators, filtered noise
 * and gain envelopes only. No samples, no files, no music. Each punctuation
 * mark gets a short voice with its own temperament:
 *
 *   period   -> "thud"    low, heavy, settling
 *   comma    -> "twang"   springy boing
 *   exclaim  -> "crack"   sharp snap + punch
 *   question -> "blip"    rising, faintly wobbly blip
 *   ellipsis -> "whoosh"  airy swell that drifts off
 *   letter   -> "tick"    light high tick
 *
 * Interface (see CONTRACT.md — keep these exact names):
 *   AudioPalette.init()               lazy AudioContext (first gesture), idempotent
 *   AudioPalette.play(name, velocity) name is a FEEL.audio.* value, velocity 0..1
 *   AudioPalette.setMuted(bool)
 *   AudioPalette.isMuted() -> bool
 *
 * Audio is a garnish: voices run through a compressor and a low master trim,
 * so dense collisions stay quiet and never clip. Every entry point is a no-op
 * when uninitialised or muted and never throws.
 */
(function () {
  'use strict';

  // ---- mix / safety ------------------------------------------------------

  const BUS_LEVEL = 0.75;     // pre-compressor voice bus trim
  const MASTER_LEVEL = 0.55;  // final master trim (mute ramps this to 0)
  const MAX_VOICES = 18;      // concurrent voices before new hits are dropped
  const MIN_VELOCITY = 0.02;  // below this an impact is inaudible -> skip

  // Per-sound retrigger gap (seconds) so a pile-up can't machine-gun.
  const GAPS = {
    tick: 0.03,
    thud: 0.045,
    twang: 0.05,
    crack: 0.045,
    blip: 0.05,
    whoosh: 0.1,
  };

  // Canonical sound names plus glyph-kind aliases -> a known voice.
  // Anything not in here falls back to the letter "tick".
  const ALIASES = Object.create(null);
  ALIASES.tick = 'tick';     ALIASES.letter = 'tick';    ALIASES.default = 'tick';
  ALIASES.thud = 'thud';     ALIASES.period = 'thud';
  ALIASES.twang = 'twang';   ALIASES.comma = 'twang';
  ALIASES.crack = 'crack';   ALIASES.exclaim = 'crack';
  ALIASES.blip = 'blip';     ALIASES.question = 'blip';
  ALIASES.whoosh = 'whoosh'; ALIASES.ellipsis = 'whoosh';

  // ---- state -------------------------------------------------------------

  let ctx = null;
  let bus = null;
  let master = null;
  let noiseBuffer = null;
  let muted = false;

  const voices = [];                       // scheduled end times of live voices
  const lastPlayed = Object.create(null);  // canonical name -> ctx time

  function noop() {}

  // ---- small helpers -----------------------------------------------------

  function gainNode(value) {
    const g = ctx.createGain();
    g.gain.value = value;
    return g;
  }

  // Fast-attack, exponential-decay envelope in place.
  function perc(param, t, peak, attack, decay) {
    const p = Math.max(peak, 0.0005);
    const rise = Math.max(attack, 0.0006);
    param.setValueAtTime(0.0001, t);
    param.exponentialRampToValueAtTime(p, t + rise);
    param.exponentialRampToValueAtTime(0.0001, t + rise + decay);
  }

  // Swell-in / fade-out envelope (for the airy whoosh).
  function swell(param, t, peak, rise, fall) {
    const p = Math.max(peak, 0.0005);
    param.setValueAtTime(0.0001, t);
    param.exponentialRampToValueAtTime(p, t + rise);
    param.exponentialRampToValueAtTime(0.0001, t + rise + fall);
  }

  // Stop every source at the same end time and disconnect the whole voice
  // once the last one has ended, so the nodes can be collected.
  function seal(sources, nodes, endTime) {
    let remaining = sources.length;
    const cleanup = function () {
      remaining -= 1;
      if (remaining > 0) return;
      for (let i = 0; i < nodes.length; i++) {
        try { nodes[i].disconnect(); } catch (_) {}
      }
    };
    for (let i = 0; i < sources.length; i++) {
      const s = sources[i];
      s.onended = cleanup;
      try { s.stop(endTime); } catch (_) {}
    }
  }

  function noiseSource(t) {
    const src = ctx.createBufferSource();
    src.buffer = noiseBuffer;
    src.loop = true;
    src.start(t, Math.random() * (noiseBuffer.duration - 0.05));
    return src;
  }

  // ---- voices ------------------------------------------------------------

  // period -> "thud": low, heavy, settling into the floor.
  function playThud(t, level, pitch) {
    const end = t + 0.34;
    const nodes = [];
    const sources = [];

    // Low body: a triangle dropping quickly in pitch, filtered dark.
    const body = ctx.createOscillator();
    body.type = 'triangle';
    body.frequency.setValueAtTime(132 * pitch, t);
    body.frequency.exponentialRampToValueAtTime(54 * pitch, t + 0.13);
    const bodyLp = ctx.createBiquadFilter();
    bodyLp.type = 'lowpass';
    bodyLp.Q.value = 0.9;
    bodyLp.frequency.setValueAtTime(640, t);
    bodyLp.frequency.exponentialRampToValueAtTime(220, t + 0.16);
    const bodyGain = gainNode(0);
    perc(bodyGain.gain, t, 0.9 * level, 0.006, 0.24);
    body.connect(bodyLp);
    bodyLp.connect(bodyGain);
    bodyGain.connect(bus);
    body.start(t);
    nodes.push(body, bodyLp, bodyGain);
    sources.push(body);

    // Sub weight — the anchor sinking.
    const sub = ctx.createOscillator();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(72 * pitch, t);
    sub.frequency.exponentialRampToValueAtTime(38 * pitch, t + 0.16);
    const subGain = gainNode(0);
    perc(subGain.gain, t, 0.55 * level, 0.008, 0.22);
    sub.connect(subGain);
    subGain.connect(bus);
    sub.start(t);
    nodes.push(sub, subGain);
    sources.push(sub);

    // Soft earth texture.
    const dust = noiseSource(t);
    const dustLp = ctx.createBiquadFilter();
    dustLp.type = 'lowpass';
    dustLp.frequency.value = 340;
    const dustGain = gainNode(0);
    perc(dustGain.gain, t, 0.4 * level, 0.004, 0.05);
    dust.connect(dustLp);
    dustLp.connect(dustGain);
    dustGain.connect(bus);
    nodes.push(dust, dustLp, dustGain);
    sources.push(dust);

    seal(sources, nodes, end);
    return end;
  }

  // comma -> "twang": springy boing with a dying vibrato.
  function playTwang(t, level, pitch) {
    const end = t + 0.36;
    const nodes = [];
    const sources = [];

    const f0 = 250 * pitch * (0.96 + Math.random() * 0.08);

    const osc1 = ctx.createOscillator();
    osc1.type = 'triangle';
    osc1.frequency.setValueAtTime(f0, t);
    osc1.frequency.exponentialRampToValueAtTime(f0 * 0.62, t + 0.24);

    const osc2 = ctx.createOscillator();
    osc2.type = 'sine';
    osc2.frequency.setValueAtTime(f0 * 2.02, t);
    osc2.frequency.exponentialRampToValueAtTime(f0 * 1.3, t + 0.2);

    // Spring vibrato, dying away as the coil settles.
    const lfo = ctx.createOscillator();
    lfo.type = 'sine';
    lfo.frequency.value = 23;
    const lfoDepth = gainNode(0);
    lfoDepth.gain.setValueAtTime(46 * pitch, t);
    lfoDepth.gain.exponentialRampToValueAtTime(6, t + 0.22);
    lfo.connect(lfoDepth);
    lfoDepth.connect(osc1.frequency);
    lfoDepth.connect(osc2.frequency);

    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.Q.value = 4;
    lp.frequency.setValueAtTime(1900, t);
    lp.frequency.exponentialRampToValueAtTime(520, t + 0.26);

    const mainGain = gainNode(0);
    perc(mainGain.gain, t, 0.62 * level, 0.004, 0.3);
    const harmGain = gainNode(0);
    perc(harmGain.gain, t, 0.24 * level, 0.003, 0.14);

    osc1.connect(lp);
    osc2.connect(harmGain);
    harmGain.connect(lp);
    lp.connect(mainGain);
    mainGain.connect(bus);

    osc1.start(t);
    osc2.start(t);
    lfo.start(t);

    nodes.push(osc1, osc2, lfo, lfoDepth, lp, mainGain, harmGain);
    sources.push(osc1, osc2, lfo);

    seal(sources, nodes, end);
    return end;
  }

  // exclaim -> "crack": sharp noise snap, falling click and a small punch.
  function playCrack(t, level, pitch) {
    const end = t + 0.2;
    const nodes = [];
    const sources = [];

    // Crisp noise snap.
    const snap = noiseSource(t);
    const snapBp = ctx.createBiquadFilter();
    snapBp.type = 'bandpass';
    snapBp.Q.value = 0.9;
    snapBp.frequency.setValueAtTime(2300 * pitch, t);
    snapBp.frequency.exponentialRampToValueAtTime(3800 * pitch, t + 0.035);
    const snapHp = ctx.createBiquadFilter();
    snapHp.type = 'highpass';
    snapHp.frequency.value = 520;
    const snapGain = gainNode(0);
    perc(snapGain.gain, t, 0.85 * level, 0.001, 0.055);
    snap.connect(snapBp);
    snapBp.connect(snapHp);
    snapHp.connect(snapGain);
    snapGain.connect(bus);
    nodes.push(snap, snapBp, snapHp, snapGain);
    sources.push(snap);

    // Bright sizzle tail.
    const fizz = noiseSource(t);
    const fizzBp = ctx.createBiquadFilter();
    fizzBp.type = 'bandpass';
    fizzBp.frequency.value = 5200;
    fizzBp.Q.value = 1.4;
    const fizzGain = gainNode(0);
    perc(fizzGain.gain, t, 0.22 * level, 0.002, 0.09);
    fizz.connect(fizzBp);
    fizzBp.connect(fizzGain);
    fizzGain.connect(bus);
    nodes.push(fizz, fizzBp, fizzGain);
    sources.push(fizz);

    // Snap body: quick falling saw click, rounded by a lowpass.
    const click = ctx.createOscillator();
    click.type = 'sawtooth';
    click.frequency.setValueAtTime(1350 * pitch, t);
    click.frequency.exponentialRampToValueAtTime(420 * pitch, t + 0.035);
    const clickLp = ctx.createBiquadFilter();
    clickLp.type = 'lowpass';
    clickLp.frequency.value = 3200;
    const clickGain = gainNode(0);
    perc(clickGain.gain, t, 0.3 * level, 0.001, 0.05);
    click.connect(clickLp);
    clickLp.connect(clickGain);
    clickGain.connect(bus);
    click.start(t);
    nodes.push(click, clickLp, clickGain);
    sources.push(click);

    // Chest punch.
    const punch = ctx.createOscillator();
    punch.type = 'sine';
    punch.frequency.setValueAtTime(165 * pitch, t);
    punch.frequency.exponentialRampToValueAtTime(62 * pitch, t + 0.07);
    const punchGain = gainNode(0);
    perc(punchGain.gain, t, 0.5 * level, 0.003, 0.085);
    punch.connect(punchGain);
    punchGain.connect(bus);
    punch.start(t);
    nodes.push(punch, punchGain);
    sources.push(punch);

    seal(sources, nodes, end);
    return end;
  }

  // question -> "blip": rising "huh?" glide with a small, fading wobble.
  function playBlip(t, level, pitch) {
    const end = t + 0.26;
    const nodes = [];
    const sources = [];

    const f0 = 520 * pitch;

    const tone = ctx.createOscillator();
    tone.type = 'sine';
    tone.frequency.setValueAtTime(f0, t);
    tone.frequency.exponentialRampToValueAtTime(f0 * 1.72, t + 0.075);
    tone.frequency.exponentialRampToValueAtTime(f0 * 1.5, t + 0.17);

    // Never quite settles: a small wobble that fades.
    const waver = ctx.createOscillator();
    waver.type = 'sine';
    waver.frequency.value = 13;
    const waverDepth = gainNode(0);
    waverDepth.gain.setValueAtTime(18, t);
    waverDepth.gain.exponentialRampToValueAtTime(4, t + 0.2);
    waver.connect(waverDepth);
    waverDepth.connect(tone.frequency);

    // Faint bell harmonic for definition.
    const harm = ctx.createOscillator();
    harm.type = 'triangle';
    harm.frequency.setValueAtTime(f0 * 2, t);
    harm.frequency.exponentialRampToValueAtTime(f0 * 3.44, t + 0.075);
    harm.frequency.exponentialRampToValueAtTime(f0 * 3.0, t + 0.17);

    const toneGain = gainNode(0);
    perc(toneGain.gain, t, 0.5 * level, 0.005, 0.19);
    const harmGain = gainNode(0);
    perc(harmGain.gain, t, 0.16 * level, 0.004, 0.07);

    tone.connect(toneGain);
    toneGain.connect(bus);
    harm.connect(harmGain);
    harmGain.connect(bus);

    tone.start(t);
    harm.start(t);
    waver.start(t);

    nodes.push(tone, harm, waver, waverDepth, toneGain, harmGain);
    sources.push(tone, harm, waver);

    seal(sources, nodes, end);
    return end;
  }

  // ellipsis -> "whoosh": airy band of noise swelling up and drifting off.
  function playWhoosh(t, level, pitch) {
    const end = t + 0.52;
    const nodes = [];
    const sources = [];

    const air = noiseSource(t);
    const airHp = ctx.createBiquadFilter();
    airHp.type = 'highpass';
    airHp.frequency.value = 180;
    const airBp = ctx.createBiquadFilter();
    airBp.type = 'bandpass';
    airBp.Q.value = 1.3;
    airBp.frequency.setValueAtTime(380 * pitch, t);
    airBp.frequency.exponentialRampToValueAtTime(1500 * pitch, t + 0.2);
    airBp.frequency.exponentialRampToValueAtTime(560 * pitch, t + 0.46);
    const airGain = gainNode(0);
    swell(airGain.gain, t, 0.9 * level, 0.08, 0.4);
    air.connect(airHp);
    airHp.connect(airBp);
    airBp.connect(airGain);
    airGain.connect(bus);
    nodes.push(air, airHp, airBp, airGain);
    sources.push(air);

    // Barely-there voice underneath, drifting upward.
    const ghost = ctx.createOscillator();
    ghost.type = 'sine';
    ghost.frequency.setValueAtTime(220 * pitch, t);
    ghost.frequency.exponentialRampToValueAtTime(330 * pitch, t + 0.3);
    const ghostGain = gainNode(0);
    swell(ghostGain.gain, t, 0.07 * level, 0.1, 0.28);
    ghost.connect(ghostGain);
    ghostGain.connect(bus);
    ghost.start(t);
    nodes.push(ghost, ghostGain);
    sources.push(ghost);

    seal(sources, nodes, end);
    return end;
  }

  // letter (and unknown names) -> "tick": light high tsk with a tiny ping.
  function playTick(t, level, pitch) {
    const end = t + 0.08;
    const nodes = [];
    const sources = [];

    const f = 3300 * pitch * (0.96 + Math.random() * 0.08);

    const tck = noiseSource(t);
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = f;
    bp.Q.value = 1.1;
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 1500;
    const tckGain = gainNode(0);
    perc(tckGain.gain, t, 0.55 * level, 0.001, 0.022);
    tck.connect(bp);
    bp.connect(hp);
    hp.connect(tckGain);
    tckGain.connect(bus);
    nodes.push(tck, bp, hp, tckGain);
    sources.push(tck);

    // Barely-there tonal ping so the tick has a pitch.
    const ping = ctx.createOscillator();
    ping.type = 'sine';
    ping.frequency.setValueAtTime(1500 * pitch, t);
    ping.frequency.exponentialRampToValueAtTime(1050 * pitch, t + 0.02);
    const pingGain = gainNode(0);
    perc(pingGain.gain, t, 0.2 * level, 0.001, 0.026);
    ping.connect(pingGain);
    pingGain.connect(bus);
    ping.start(t);
    nodes.push(ping, pingGain);
    sources.push(ping);

    seal(sources, nodes, end);
    return end;
  }

  const VOICES = Object.create(null);
  VOICES.thud = playThud;
  VOICES.twang = playTwang;
  VOICES.crack = playCrack;
  VOICES.blip = playBlip;
  VOICES.whoosh = playWhoosh;
  VOICES.tick = playTick;

  function resolveName(name) {
    if (typeof name === 'string' && ALIASES[name]) return ALIASES[name];
    return 'tick';
  }

  // ---- engine / mix graph -------------------------------------------------

  function setParam(param, value) {
    try { param.value = value; } catch (_) {}
  }

  function resumeContext() {
    if (!ctx || ctx.state === 'running') return;
    try {
      const p = ctx.resume();
      if (p && typeof p.catch === 'function') p.catch(noop);
    } catch (_) {}
  }

  function init() {
    try {
      if (ctx) {
        resumeContext();
        return;
      }
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;

      let c = null;
      try {
        try {
          c = new AC({ latencyHint: 'interactive' });
        } catch (_) {
          c = new AC();
        }

        // One second and a half of white noise, reused by every noisy voice.
        const buf = c.createBuffer(1, Math.floor(c.sampleRate * 1.5), c.sampleRate);
        const data = buf.getChannelData(0);
        for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;

        const b = c.createGain();
        b.gain.value = BUS_LEVEL;

        // Gentle brick wall for pile-ups: voices -> bus -> comp -> master -> out.
        const comp = c.createDynamicsCompressor();
        setParam(comp.threshold, -12);
        setParam(comp.knee, 12);
        setParam(comp.ratio, 8);
        setParam(comp.attack, 0.002);
        setParam(comp.release, 0.12);

        const m = c.createGain();
        m.gain.value = muted ? 0 : MASTER_LEVEL;

        b.connect(comp);
        comp.connect(m);
        m.connect(c.destination);

        ctx = c;
        noiseBuffer = buf;
        bus = b;
        master = m;
      } catch (_) {
        if (c) { try { c.close(); } catch (__) {} }
        ctx = null;
        noiseBuffer = null;
        bus = null;
        master = null;
        return;
      }

      resumeContext();
    } catch (_) {}
  }

  function playInner(name, velocity) {
    if (muted || !ctx || !bus) return;

    resumeContext();

    let v = typeof velocity === 'number' ? velocity : Number(velocity);
    if (!isFinite(v)) v = 0.5;
    v = v < 0 ? 0 : (v > 1 ? 1 : v);
    if (v < MIN_VELOCITY) return;

    const key = resolveName(name);
    const now = ctx.currentTime;

    // Per-sound retrigger gap keeps rapid collisions from machine-gunning.
    const gap = GAPS[key] || 0.04;
    const prev = lastPlayed[key];
    if (prev !== undefined && now - prev < gap) return;

    // Prune finished voices; drop the hit if the palette is saturated.
    let alive = 0;
    for (let i = 0; i < voices.length; i++) {
      if (voices[i] > now) voices[alive++] = voices[i];
    }
    voices.length = alive;
    if (voices.length >= MAX_VOICES) return;

    const voice = VOICES[key];
    if (!voice) return;

    const t = now + 0.003;
    const level = 0.12 + 0.88 * Math.pow(v, 1.35);
    const pitch = (0.94 + 0.12 * v) * (0.98 + Math.random() * 0.04);

    lastPlayed[key] = now;

    const end = voice(t, level, pitch);
    if (end > now) voices.push(end);
  }

  function play(name, velocity) {
    try {
      playInner(name, velocity);
    } catch (_) {}
  }

  function setMuted(m) {
    muted = !!m;
    if (!ctx || !master) return;
    const now = ctx.currentTime;
    try {
      master.gain.cancelScheduledValues(now);
      master.gain.setTargetAtTime(muted ? 0 : MASTER_LEVEL, now, 0.012);
    } catch (_) {
      try { master.gain.value = muted ? 0 : MASTER_LEVEL; } catch (__) {}
    }
  }

  function isMuted() {
    return muted;
  }

  // ---- lazy gesture init --------------------------------------------------

  // Create/resume the context on the first real gesture even if the host
  // never calls init() itself. Calling init() from inside the gesture keeps
  // browser autoplay policies happy; init() stays idempotent either way.
  (function armGestureInit() {
    const events = ['pointerdown', 'keydown', 'touchstart'];
    let armed = true;

    function disarm() {
      if (!armed) return;
      armed = false;
      for (let i = 0; i < events.length; i++) {
        try { window.removeEventListener(events[i], onGesture, true); } catch (_) {}
      }
    }

    function onGesture() {
      try {
        init();
        if (ctx && ctx.state === 'running') disarm();
        else if (!(window.AudioContext || window.webkitAudioContext)) disarm();
      } catch (_) {}
    }

    for (let i = 0; i < events.length; i++) {
      try {
        window.addEventListener(events[i], onGesture, { capture: true, passive: true });
      } catch (_) {
        try { window.addEventListener(events[i], onGesture, true); } catch (__) {}
      }
    }
  })();

  // ---- public interface (exact names — see CONTRACT.md) -------------------

  window.AudioPalette = {
    init: init,
    play: play,
    setMuted: setMuted,
    isMuted: isMuted,
  };
})();
