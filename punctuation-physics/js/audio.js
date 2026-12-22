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
    thunk: 0.06,
    hum: 0.14,
    sip: 0.05,
    squelch: 0.06,
    tap: 0.05,
    jangle: 0.07,
    boing: 0.06,
    pulse: 0.08,
    scrape: 0.09,
    clank: 0.06,
    slither: 0.1,
    pop: 0.04,
    chime: 0.08,
    clack: 0.05,
    slice: 0.05,
    echo: 0.1,
    whoop: 0.07,
    swoosh: 0.08,
    'egg-42': 0.2,
    'egg-xyzzy': 0.2,
    'egg-konami': 0.2,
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
  ALIASES.thunk = 'thunk';     ALIASES.anchor = 'thunk';
  ALIASES.hum = 'hum';         ALIASES.attract = 'hum';
  ALIASES.sip = 'sip';         ALIASES.shrink = 'sip';
  ALIASES.squelch = 'squelch'; ALIASES.glue = 'squelch';
  ALIASES.tap = 'tap';         ALIASES.pause = 'tap';
  ALIASES.jangle = 'jangle';   ALIASES.chain = 'jangle';
  ALIASES.boing = 'boing';     ALIASES.mirror = 'boing';
  ALIASES.pulse = 'pulse';     ALIASES.ripple = 'pulse';
  ALIASES.scrape = 'scrape';   ALIASES.underline = 'scrape';
  ALIASES.clank = 'clank';     ALIASES.barrier = 'clank';
  ALIASES.slither = 'slither'; ALIASES.flow = 'slither';
  ALIASES.pop = 'pop';         ALIASES.merge = 'pop';
  ALIASES.chime = 'chime';     ALIASES.conjunction = 'chime'; ALIASES.quote = 'chime';
  ALIASES.clack = 'clack';     ALIASES.capture = 'clack';
  ALIASES.slice = 'slice';     ALIASES.split = 'slice';
  ALIASES.echo = 'echo';
  ALIASES.whoop = 'whoop';     ALIASES.launch = 'whoop';
  ALIASES.swoosh = 'swoosh';   ALIASES.shove = 'swoosh';
  ALIASES['egg-42'] = 'egg-42';
  ALIASES['egg-xyzzy'] = 'egg-xyzzy';
  ALIASES['egg-konami'] = 'egg-konami';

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

  // anchor -> "thunk": deeper and duller than thud — a stone pinning flat.
  function playThunk(t, level, pitch) {
    const end = t + 0.3;
    const nodes = [];
    const sources = [];

    const body = ctx.createOscillator();
    body.type = 'sine';
    body.frequency.setValueAtTime(96 * pitch, t);
    body.frequency.exponentialRampToValueAtTime(42 * pitch, t + 0.12);
    const bodyGain = gainNode(0);
    perc(bodyGain.gain, t, 0.95 * level, 0.005, 0.22);
    body.connect(bodyGain);
    bodyGain.connect(bus);
    body.start(t);
    nodes.push(body, bodyGain);
    sources.push(body);

    // Dull wooden knock.
    const knock = noiseSource(t);
    const knockLp = ctx.createBiquadFilter();
    knockLp.type = 'lowpass';
    knockLp.Q.value = 0.8;
    knockLp.frequency.setValueAtTime(420, t);
    knockLp.frequency.exponentialRampToValueAtTime(120, t + 0.09);
    const knockGain = gainNode(0);
    perc(knockGain.gain, t, 0.5 * level, 0.002, 0.07);
    knock.connect(knockLp);
    knockLp.connect(knockGain);
    knockGain.connect(bus);
    nodes.push(knock, knockLp, knockGain);
    sources.push(knock);

    // Sub floor thud.
    const sub = ctx.createOscillator();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(60 * pitch, t);
    sub.frequency.exponentialRampToValueAtTime(30 * pitch, t + 0.12);
    const subGain = gainNode(0);
    perc(subGain.gain, t, 0.5 * level, 0.008, 0.16);
    sub.connect(subGain);
    subGain.connect(bus);
    sub.start(t);
    nodes.push(sub, subGain);
    sources.push(sub);

    seal(sources, nodes, end);
    return end;
  }

  // attract -> "hum": a soft sustained magnet drone with a slow beat.
  function playHum(t, level, pitch) {
    const end = t + 0.6;
    const nodes = [];
    const sources = [];

    const f = 118 * pitch;

    const a = ctx.createOscillator();
    a.type = 'sine';
    a.frequency.setValueAtTime(f, t);
    const b = ctx.createOscillator();
    b.type = 'sine';
    b.frequency.setValueAtTime(f * 1.006, t); // slow beating
    const c = ctx.createOscillator();
    c.type = 'triangle';
    c.frequency.setValueAtTime(f * 2.01, t);
    c.frequency.exponentialRampToValueAtTime(f * 2.4, t + 0.4);

    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.Q.value = 1.1;
    lp.frequency.value = 480;

    const g = gainNode(0);
    swell(g.gain, t, 0.34 * level, 0.06, 0.5);
    const hGain = gainNode(0);
    swell(hGain.gain, t, 0.07 * level, 0.1, 0.4);

    a.connect(lp);
    b.connect(lp);
    c.connect(hGain);
    hGain.connect(lp);
    lp.connect(g);
    g.connect(bus);

    a.start(t); b.start(t); c.start(t);
    nodes.push(a, b, c, lp, g, hGain);
    sources.push(a, b, c);

    seal(sources, nodes, end);
    return end;
  }

  // shrink -> "sip": a draining, descending suck of air.
  function playSip(t, level, pitch) {
    const end = t + 0.22;
    const nodes = [];
    const sources = [];

    const tone = ctx.createOscillator();
    tone.type = 'sine';
    tone.frequency.setValueAtTime(760 * pitch, t);
    tone.frequency.exponentialRampToValueAtTime(180 * pitch, t + 0.16);
    const toneGain = gainNode(0);
    perc(toneGain.gain, t, 0.5 * level, 0.01, 0.16);
    tone.connect(toneGain);
    toneGain.connect(bus);
    tone.start(t);
    nodes.push(tone, toneGain);
    sources.push(tone);

    // Inward air.
    const air = noiseSource(t);
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.Q.value = 2;
    bp.frequency.setValueAtTime(2400, t);
    bp.frequency.exponentialRampToValueAtTime(500, t + 0.16);
    const airGain = gainNode(0);
    perc(airGain.gain, t, 0.3 * level, 0.01, 0.14);
    air.connect(bp);
    bp.connect(airGain);
    airGain.connect(bus);
    nodes.push(air, bp, airGain);
    sources.push(air);

    seal(sources, nodes, end);
    return end;
  }

  // glue -> "squelch": a wet, sticky squash.
  function playSquelch(t, level, pitch) {
    const end = t + 0.26;
    const nodes = [];
    const sources = [];

    const wet = noiseSource(t);
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.Q.value = 1.2;
    lp.frequency.setValueAtTime(820 * pitch, t);
    lp.frequency.exponentialRampToValueAtTime(160, t + 0.18);
    const wetGain = gainNode(0);
    perc(wetGain.gain, t, 0.7 * level, 0.006, 0.16);
    wet.connect(lp);
    lp.connect(wetGain);
    wetGain.connect(bus);
    nodes.push(wet, lp, wetGain);
    sources.push(wet);

    // A gooey pitch dip underneath.
    const blob = ctx.createOscillator();
    blob.type = 'triangle';
    blob.frequency.setValueAtTime(180 * pitch, t);
    blob.frequency.exponentialRampToValueAtTime(80 * pitch, t + 0.14);
    const blobGain = gainNode(0);
    perc(blobGain.gain, t, 0.5 * level, 0.008, 0.14);
    blob.connect(blobGain);
    blobGain.connect(bus);
    blob.start(t);
    nodes.push(blob, blobGain);
    sources.push(blob);

    seal(sources, nodes, end);
    return end;
  }

  // pause -> "tap": a dry mid "tock" that holds a beat.
  function playTap(t, level, pitch) {
    const end = t + 0.12;
    const nodes = [];
    const sources = [];

    const f = 820 * pitch;

    const tock = ctx.createOscillator();
    tock.type = 'triangle';
    tock.frequency.setValueAtTime(f, t);
    tock.frequency.exponentialRampToValueAtTime(f * 0.55, t + 0.06);
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 2600;
    const tockGain = gainNode(0);
    perc(tockGain.gain, t, 0.6 * level, 0.003, 0.08);
    tock.connect(lp);
    lp.connect(tockGain);
    tockGain.connect(bus);
    tock.start(t);
    nodes.push(tock, lp, tockGain);
    sources.push(tock);

    // Dry click transient.
    const click = noiseSource(t);
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 2200;
    const clickGain = gainNode(0);
    perc(clickGain.gain, t, 0.3 * level, 0.001, 0.02);
    click.connect(hp);
    hp.connect(clickGain);
    clickGain.connect(bus);
    nodes.push(click, hp, clickGain);
    sources.push(click);

    seal(sources, nodes, end);
    return end;
  }

  // chain -> "jangle": a little metal jingle of bright inharmonic partials.
  function playJangle(t, level, pitch) {
    const end = t + 0.34;
    const nodes = [];
    const sources = [];

    const partials = [1.0, 1.34, 1.93, 2.71, 3.5];
    const base = 1150 * pitch;

    for (let i = 0; i < partials.length; i++) {
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(base * partials[i], t);
      const g = gainNode(0);
      perc(g.gain, t, 0.5 * level / (i + 1.4), 0.002, 0.16 + i * 0.03);
      osc.connect(g);
      g.connect(bus);
      osc.start(t);
      nodes.push(osc, g);
      sources.push(osc);
    }

    seal(sources, nodes, end);
    return end;
  }

  // mirror -> "boing": an elastic cartoon spring sweep.
  function playBoing(t, level, pitch) {
    const end = t + 0.4;
    const nodes = [];
    const sources = [];

    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(520 * pitch, t);
    osc.frequency.exponentialRampToValueAtTime(170 * pitch, t + 0.1);
    osc.frequency.exponentialRampToValueAtTime(360 * pitch, t + 0.22);
    osc.frequency.exponentialRampToValueAtTime(210 * pitch, t + 0.34);

    // Wobble as it settles.
    const lfo = ctx.createOscillator();
    lfo.type = 'sine';
    lfo.frequency.value = 18;
    const lfoDepth = gainNode(0);
    lfoDepth.gain.setValueAtTime(40 * pitch, t);
    lfoDepth.gain.exponentialRampToValueAtTime(6, t + 0.3);
    lfo.connect(lfoDepth);
    lfoDepth.connect(osc.frequency);

    const g = gainNode(0);
    perc(g.gain, t, 0.62 * level, 0.004, 0.32);

    osc.connect(g);
    g.connect(bus);
    osc.start(t);
    lfo.start(t);
    nodes.push(osc, lfo, lfoDepth, g);
    sources.push(osc, lfo);

    seal(sources, nodes, end);
    return end;
  }

  // ripple -> "pulse": a sonar ping with a faint second echo.
  function playPulse(t, level, pitch) {
    const end = t + 0.34;
    const nodes = [];
    const sources = [];

    function ping(offset, amp) {
      const f0 = 640 * pitch;
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(f0 * 0.85, t + offset);
      osc.frequency.exponentialRampToValueAtTime(f0 * 1.35, t + offset + 0.06);
      const g = gainNode(0);
      perc(g.gain, t + offset, amp, 0.006, 0.14);
      osc.connect(g);
      g.connect(bus);
      osc.start(t + offset);
      nodes.push(osc, g);
      sources.push(osc);
    }

    ping(0, 0.55 * level);
    ping(0.16, 0.22 * level);

    seal(sources, nodes, end);
    return end;
  }

  // underline -> "scrape": a rough friction drag along the floor.
  function playScrape(t, level, pitch) {
    const end = t + 0.4;
    const nodes = [];
    const sources = [];

    const grit = noiseSource(t);
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.Q.value = 1.6;
    bp.frequency.setValueAtTime(520 * pitch, t);
    bp.frequency.exponentialRampToValueAtTime(1500, t + 0.16);
    bp.frequency.exponentialRampToValueAtTime(700, t + 0.32);
    const gritGain = gainNode(0);
    swell(gritGain.gain, t, 0.6 * level, 0.03, 0.32);
    grit.connect(bp);
    bp.connect(gritGain);
    gritGain.connect(bus);
    nodes.push(grit, bp, gritGain);
    sources.push(grit);

    // Low rumble.
    const rumble = ctx.createOscillator();
    rumble.type = 'sine';
    rumble.frequency.setValueAtTime(90, t);
    rumble.frequency.exponentialRampToValueAtTime(55, t + 0.3);
    const rumbleGain = gainNode(0);
    swell(rumbleGain.gain, t, 0.4 * level, 0.04, 0.28);
    rumble.connect(rumbleGain);
    rumbleGain.connect(bus);
    rumble.start(t);
    nodes.push(rumble, rumbleGain);
    sources.push(rumble);

    seal(sources, nodes, end);
    return end;
  }

  // barrier -> "clank": a single struck metal bar, inharmonic and dark.
  function playClank(t, level, pitch) {
    const end = t + 0.28;
    const nodes = [];
    const sources = [];

    const ratios = [1.0, 2.76, 5.4, 8.9];
    const base = 640 * pitch;

    for (let i = 0; i < ratios.length; i++) {
      const osc = ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(base * ratios[i], t);
      const g = gainNode(0);
      perc(g.gain, t, 0.5 * level / (i + 1.6), 0.002, 0.1 + i * 0.05);
      osc.connect(g);
      g.connect(bus);
      osc.start(t);
      nodes.push(osc, g);
      sources.push(osc);
    }

    // Sharp metallic click.
    const click = noiseSource(t);
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.Q.value = 2.2;
    bp.frequency.value = 2600;
    const clickGain = gainNode(0);
    perc(clickGain.gain, t, 0.4 * level, 0.001, 0.03);
    click.connect(bp);
    bp.connect(clickGain);
    clickGain.connect(bus);
    nodes.push(click, bp, clickGain);
    sources.push(click);

    seal(sources, nodes, end);
    return end;
  }

  // flow -> "slither": a low, undulating air current.
  function playSlither(t, level, pitch) {
    const end = t + 0.46;
    const nodes = [];
    const sources = [];

    const air = noiseSource(t);
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.Q.value = 1.2;
    bp.frequency.setValueAtTime(340 * pitch, t);
    bp.frequency.exponentialRampToValueAtTime(820, t + 0.2);
    bp.frequency.exponentialRampToValueAtTime(300, t + 0.4);

    // Serpentine wobble of the filter.
    const lfo = ctx.createOscillator();
    lfo.type = 'sine';
    lfo.frequency.value = 9;
    const lfoDepth = gainNode(0);
    lfoDepth.gain.value = 180;
    lfo.connect(lfoDepth);
    lfoDepth.connect(bp.frequency);

    const g = gainNode(0);
    swell(g.gain, t, 0.6 * level, 0.07, 0.34);
    air.connect(bp);
    bp.connect(g);
    g.connect(bus);
    air.start(t);
    lfo.start(t);
    nodes.push(air, bp, g, lfo, lfoDepth);
    sources.push(air, lfo);

    seal(sources, nodes, end);
    return end;
  }

  // merge -> "pop": a bright, satisfying bubble pop.
  function playPop(t, level, pitch) {
    const end = t + 0.14;
    const nodes = [];
    const sources = [];

    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(980 * pitch, t);
    osc.frequency.exponentialRampToValueAtTime(300 * pitch, t + 0.08);
    const g = gainNode(0);
    perc(g.gain, t, 0.7 * level, 0.002, 0.09);
    osc.connect(g);
    g.connect(bus);
    osc.start(t);
    nodes.push(osc, g);
    sources.push(osc);

    // Little lip-smack click.
    const click = noiseSource(t);
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 1800;
    const clickGain = gainNode(0);
    perc(clickGain.gain, t, 0.35 * level, 0.001, 0.025);
    click.connect(hp);
    hp.connect(clickGain);
    clickGain.connect(bus);
    nodes.push(click, hp, clickGain);
    sources.push(click);

    seal(sources, nodes, end);
    return end;
  }

  // conjunction + quote -> "chime": a clean, warm bell.
  function playChime(t, level, pitch) {
    const end = t + 0.55;
    const nodes = [];
    const sources = [];

    const ratios = [1.0, 2.76, 5.4, 8.0];
    const base = 720 * pitch;

    for (let i = 0; i < ratios.length; i++) {
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(base * ratios[i], t);
      const g = gainNode(0);
      perc(g.gain, t, 0.42 * level / (i + 1.8), 0.004, 0.3 + i * 0.1);
      osc.connect(g);
      g.connect(bus);
      osc.start(t);
      nodes.push(osc, g);
      sources.push(osc);
    }

    seal(sources, nodes, end);
    return end;
  }

  // capture -> "clack": a cage snapping shut (two quick clicks).
  function playClack(t, level, pitch) {
    const end = t + 0.16;
    const nodes = [];
    const sources = [];

    function click(offset, amp) {
      const noise = noiseSource(t + offset);
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.Q.value = 2.4;
      bp.frequency.value = 2100 * pitch;
      const g = gainNode(0);
      perc(g.gain, t + offset, amp, 0.001, 0.03);
      noise.connect(bp);
      bp.connect(g);
      g.connect(bus);
      nodes.push(noise, bp, g);
      sources.push(noise);

      const tick = ctx.createOscillator();
      tick.type = 'triangle';
      tick.frequency.setValueAtTime(1600 * pitch, t + offset);
      tick.frequency.exponentialRampToValueAtTime(900 * pitch, t + offset + 0.02);
      const tg = gainNode(0);
      perc(tg.gain, t + offset, amp * 0.5, 0.001, 0.03);
      tick.connect(tg);
      tg.connect(bus);
      tick.start(t + offset);
      nodes.push(tick, tg);
      sources.push(tick);
    }

    click(0, 0.6 * level);
    click(0.045, 0.42 * level);

    seal(sources, nodes, end);
    return end;
  }

  // split -> "slice": a fast bright "shing" cleave with a ting at the end.
  function playSlice(t, level, pitch) {
    const end = t + 0.24;
    const nodes = [];
    const sources = [];

    const blade = noiseSource(t);
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.Q.value = 1.8;
    bp.frequency.setValueAtTime(1400 * pitch, t);
    bp.frequency.exponentialRampToValueAtTime(6200, t + 0.06);
    bp.frequency.exponentialRampToValueAtTime(2400, t + 0.16);
    const bladeGain = gainNode(0);
    perc(bladeGain.gain, t, 0.7 * level, 0.002, 0.14);
    blade.connect(bp);
    bp.connect(bladeGain);
    bladeGain.connect(bus);
    nodes.push(blade, bp, bladeGain);
    sources.push(blade);

    // The "ting" at the end of the cut.
    const ting = ctx.createOscillator();
    ting.type = 'sine';
    ting.frequency.setValueAtTime(1900 * pitch, t + 0.06);
    ting.frequency.exponentialRampToValueAtTime(1200 * pitch, t + 0.18);
    const tingGain = gainNode(0);
    perc(tingGain.gain, t + 0.06, 0.3 * level, 0.003, 0.12);
    ting.connect(tingGain);
    tingGain.connect(bus);
    ting.start(t + 0.06);
    nodes.push(ting, tingGain);
    sources.push(ting);

    seal(sources, nodes, end);
    return end;
  }

  // echo -> "echo": a ping with fading repeats.
  function playEcho(t, level, pitch) {
    const end = t + 0.5;
    const nodes = [];
    const sources = [];

    const f0 = 700 * pitch;
    const repeats = [0, 0.14, 0.28];
    const amps = [0.6, 0.34, 0.18];

    for (let i = 0; i < repeats.length; i++) {
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(f0, t + repeats[i]);
      osc.frequency.exponentialRampToValueAtTime(f0 * 1.2, t + repeats[i] + 0.05);
      const g = gainNode(0);
      perc(g.gain, t + repeats[i], amps[i] * level, 0.004, 0.12);
      osc.connect(g);
      g.connect(bus);
      osc.start(t + repeats[i]);
      nodes.push(osc, g);
      sources.push(osc);
    }

    seal(sources, nodes, end);
    return end;
  }

  // launch -> "whoop": a fast upward springboard whee.
  function playWhoop(t, level, pitch) {
    const end = t + 0.3;
    const nodes = [];
    const sources = [];

    const osc = ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(260 * pitch, t);
    osc.frequency.exponentialRampToValueAtTime(920 * pitch, t + 0.12);
    osc.frequency.exponentialRampToValueAtTime(740 * pitch, t + 0.2);

    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 2400;

    const g = gainNode(0);
    perc(g.gain, t, 0.6 * level, 0.01, 0.2);

    osc.connect(lp);
    lp.connect(g);
    g.connect(bus);
    osc.start(t);
    nodes.push(osc, lp, g);
    sources.push(osc);

    // A little launch air.
    const air = noiseSource(t);
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 400;
    const airGain = gainNode(0);
    swell(airGain.gain, t, 0.3 * level, 0.05, 0.18);
    air.connect(hp);
    hp.connect(airGain);
    airGain.connect(bus);
    nodes.push(air, hp, airGain);
    sources.push(air);

    seal(sources, nodes, end);
    return end;
  }

  // shove -> "swoosh": a directional gust of air.
  function playSwoosh(t, level, pitch) {
    const end = t + 0.3;
    const nodes = [];
    const sources = [];

    const air = noiseSource(t);
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.Q.value = 0.9;
    bp.frequency.setValueAtTime(360 * pitch, t);
    bp.frequency.exponentialRampToValueAtTime(1800, t + 0.14);
    bp.frequency.exponentialRampToValueAtTime(320, t + 0.24);
    const g = gainNode(0);
    swell(g.gain, t, 0.7 * level, 0.03, 0.22);
    air.connect(bp);
    bp.connect(g);
    g.connect(bus);
    nodes.push(air, bp, g);
    sources.push(air);

    seal(sources, nodes, end);
    return end;
  }

  // egg-42 -> a brief golden chime (warm, a touch of "the answer").
  function playEgg42(t, level, pitch) {
    const end = t + 0.7;
    const nodes = [];
    const sources = [];

    const base = 660 * pitch;
    const ratios = [1.0, 1.5, 2.0, 2.76];

    for (let i = 0; i < ratios.length; i++) {
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(base * ratios[i], t);
      const g = gainNode(0);
      perc(g.gain, t, 0.4 * level / (i + 1.7), 0.006, 0.4 + i * 0.08);
      osc.connect(g);
      g.connect(bus);
      osc.start(t);
      nodes.push(osc, g);
      sources.push(osc);
    }

    // A soft warm low bloom.
    const low = ctx.createOscillator();
    low.type = 'sine';
    low.frequency.setValueAtTime(base * 0.5, t);
    const lowGain = gainNode(0);
    swell(lowGain.gain, t, 0.3 * level, 0.05, 0.5);
    low.connect(lowGain);
    lowGain.connect(bus);
    low.start(t);
    nodes.push(low, lowGain);
    sources.push(low);

    seal(sources, nodes, end);
    return end;
  }

  // egg-xyzzy -> glitchy bit-crush teleport zap.
  function playEggXyzzy(t, level, pitch) {
    const end = t + 0.42;
    const nodes = [];
    const sources = [];

    // Square carrier with stepped, randomised frequency (sample-and-hold feel).
    const zap = ctx.createOscillator();
    zap.type = 'square';
    zap.frequency.setValueAtTime(520, t);
    const steps = 10;
    for (let i = 0; i < steps; i++) {
      const tt = t + i * 0.036;
      const f = (140 + Math.random() * 1300) * pitch * (1 - i / (steps * 1.6));
      zap.frequency.setValueAtTime(f, tt);
    }
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.Q.value = 2;
    lp.frequency.setValueAtTime(3600, t);
    lp.frequency.exponentialRampToValueAtTime(900, t + 0.36);
    const g = gainNode(0);
    perc(g.gain, t, 0.5 * level, 0.004, 0.34);
    zap.connect(lp);
    lp.connect(g);
    g.connect(bus);
    zap.start(t);
    nodes.push(zap, lp, g);
    sources.push(zap);

    // Static burst.
    const stat = noiseSource(t);
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 900;
    const statGain = gainNode(0);
    perc(statGain.gain, t, 0.4 * level, 0.002, 0.14);
    stat.connect(hp);
    hp.connect(statGain);
    statGain.connect(bus);
    nodes.push(stat, hp, statGain);
    sources.push(stat);

    seal(sources, nodes, end);
    return end;
  }

  // egg-konami -> a tiny celebratory rising fanfare.
  function playEggKonami(t, level, pitch) {
    const end = t + 0.5;
    const nodes = [];
    const sources = [];

    const scale = [523.25, 659.25, 783.99, 1046.5, 1318.5]; // C5 E5 G5 C6 E6
    const step = 0.08;

    for (let i = 0; i < scale.length; i++) {
      const tt = t + i * step;
      const osc = ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(scale[i] * pitch, tt);
      const g = gainNode(0);
      const hold = i === scale.length - 1 ? 0.16 : 0.07;
      perc(g.gain, tt, 0.5 * level / (1 + i * 0.06), 0.003, hold);
      osc.connect(g);
      g.connect(bus);
      osc.start(tt);
      nodes.push(osc, g);
      sources.push(osc);

      // Soft octave shimmer.
      const shimmer = ctx.createOscillator();
      shimmer.type = 'sine';
      shimmer.frequency.setValueAtTime(scale[i] * 2 * pitch, tt);
      const sg = gainNode(0);
      perc(sg.gain, tt, 0.16 * level / (1 + i * 0.06), 0.003, hold * 0.7);
      shimmer.connect(sg);
      sg.connect(bus);
      shimmer.start(tt);
      nodes.push(shimmer, sg);
      sources.push(shimmer);
    }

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
  VOICES.thunk = playThunk;
  VOICES.hum = playHum;
  VOICES.sip = playSip;
  VOICES.squelch = playSquelch;
  VOICES.tap = playTap;
  VOICES.jangle = playJangle;
  VOICES.boing = playBoing;
  VOICES.pulse = playPulse;
  VOICES.scrape = playScrape;
  VOICES.clank = playClank;
  VOICES.slither = playSlither;
  VOICES.pop = playPop;
  VOICES.chime = playChime;
  VOICES.clack = playClack;
  VOICES.slice = playSlice;
  VOICES.echo = playEcho;
  VOICES.whoop = playWhoop;
  VOICES.swoosh = playSwoosh;
  VOICES['egg-42'] = playEgg42;
  VOICES['egg-xyzzy'] = playEggXyzzy;
  VOICES['egg-konami'] = playEggKonami;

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
