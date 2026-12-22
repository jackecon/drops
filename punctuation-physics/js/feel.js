/*
 * Punctuation Physics — FEEL (temperament + palette + reaction knobs).
 *
 * Owned by the feel-designer. Tune the VALUES, keep the KEYS (see CONTRACT.md).
 * The engine reads every key below; renaming one breaks the toy. Adding keys is fine.
 *
 * This is the full 34-key shape (letter + 33 printable symbols, 26 kinds).
 * The five v1 marks (`. , ! ? …`) and `letter` keep their shipped tuned values;
 * the 28 new symbols carry a distinct, legible temperament + colour.
 *
 * Palette note: the engine draws each glyph's character in near-white on top of
 * its disc, so letters are a muted dark slate (the victims) while punctuation
 * carries one vivid jewel-tone each. The dark stage is #12151a. Colours are
 * balanced so no two kinds read the same at a glance; a handful of multi-glyph
 * kinds share a hue on purpose (split /\, shove <>, and the quote pair) because
 * the glyph shape already disambiguates direction / role. The three bracket
 * families get THREE distinct hues so a cage's identity is obvious from colour.
 */
(function () {
  'use strict';

  window.FEEL = {
    physics: {
      gravity: 1600,            // px/s^2 — base gravity (letters fall with intent)
      airDrag: 0.994,           // 0..1 — velocity retained per substep (sets terminal speed)
      iterations: 4,            // constraint-solve iterations per substep
      substeps: 3,              // physics substeps per animation frame
      impactPopThreshold: 180,  // px/s — min impact speed that triggers a sound
      restSpeed: 26,            // px/s — below this (and supported) a body may sleep
      restFrames: 20,           // consecutive frames below restSpeed before sleep
    },

    reactions: {
      // Shared cross-body knobs (lead-builder reads these; feel-designer tunes).
      // Tuned so every reaction reads in one glance and settles cleanly:
      // capture + quote holds are near-critically damped (no jitter inside a cage),
      // while the constant-force pulls (& join, $ attract, <> shove) stay gentle.
      merge:       { maxTier: 3, radiusGrowth: 1.35, massGrowth: 2.0 },
      split:       { minRadius: 7, impulse: 230 },
      capture:     { gap: 130, holdStrength: 600, holdDamping: 48 },
      conjunction: { force: 440, range: 260 },
      attract:     { force: 260, range: 220 },     // $ magnet (softer than &)
      echo:        { count: 2, jitter: 120 },
      launch:      { impulse: 920, range: 240 },
      shove:       { force: 300, range: 200 },
      quote:       { gap: 150, holdStrength: 450, holdDamping: 40 },
      ripple:      { interval: 1.4, force: 170, range: 240 },
    },

    glyphs: {
      // Letters are the victims: light, muted and SMALLER than every punctuation
      // mark. Digits map here too (no digit key -> `letter` fallback).
      letter: { kind: 'letter', mass: 1, radius: 14, color: '#343b46' },

      // ---- v1 temperaments (tuned, shipped) ----
      '.': {
        kind: 'period', mass: 7, radius: 17, color: '#4b5fd8',
        anchorStrength: 1,      // 0..1 (1 = rigid pin once settled)
        sinkBoost: 1.7,         // gravity multiplier while sinking — drops like a stone
      },

      ',': {
        kind: 'comma', mass: 1.1, radius: 17, color: '#d9771f',
        springRate: 100,        // spring stiffness (1/s^2) — a snappy coil
        springDamping: 3.2,     // damping (1/s) — a couple of bounces, then settle
        springTravel: 34,       // px — initial stretch that starts the coil
      },

      '!': {
        kind: 'exclaim', mass: 1.4, radius: 20, color: '#ff4757',
        impulse: 760,           // px/s — peak outward velocity change at the centre
        impulseRadius: 230,     // px — blast radius (also the visible burst ring)
      },

      '?': {
        kind: 'question', mass: 1.3, radius: 20, color: '#9a4cd8',
        wobbleAmp: 3000,        // px/s^2 — force amplitude (≈ ±9px shake at 3 Hz)
        wobbleHz: 3.0,          // Hz — oscillation frequency (a nervous head-shake)
        wobbleAxis: 'x',        // 'x' | 'y'
      },

      '…': {
        kind: 'ellipsis', mass: 0.5, radius: 22, color: '#39b585',
        gravityScale: 0.08,     // gravity multiplier (near zero = floats)
        driftVx: 42,            // px/s^2 — horizontal drift acceleration (slides away)
        driftWander: 500,       // px/s^2 — vertical wander amplitude (≈ ±5px bob)
      },

      // ---- self-only temperaments (new) ----
      // Heavy anchor: drops like a stone, then pins flat on landing. Iron-grey so
      // it reads as dead weight, not a character with an opinion.
      '#': {
        kind: 'anchor', mass: 12, radius: 20, color: '#6b7480',
        gravityScale: 2.2, restitution: 0.01,
      },

      // Money magnet: a soft gravity well pulling neighbours to itself. Gold.
      '$': {
        kind: 'attract', mass: 1.6, radius: 19, color: '#e6c23c', reaction: 'attract',
      },

      // Draining: steadily shrinks until it winks out. A hot, deflating pink.
      '%': {
        kind: 'shrink', mass: 1, radius: 19, color: '#f05ca0',
        shrinkRate: 7, minRadius: 3,
      },

      // Sticky: clings to whatever it touches, near-zero bounce. Khaki tack.
      '-': {
        kind: 'glue', mass: 1.2, radius: 16, color: '#a8884f',
        friction: 0.98, restitution: 0,
      },

      // Pause: lands, freezes hard, holds a beat. Cool steel (a held breath).
      ':': {
        kind: 'pause', mass: 1.4, radius: 18, color: '#6d90b8',
        pauseDuration: 0.6, damping: 0.9,
      },

      // Chain: springs itself to the nearest body and dangles off it. Silver link.
      ';': {
        kind: 'chain', mass: 0.9, radius: 18, color: '#c3cad4',
        springRate: 90, springDamping: 3,
      },

      // Mirror: perfectly elastic — reflects velocity. Bright cyan.
      '=': {
        kind: 'mirror', mass: 0.8, radius: 18, color: '#45d0e6', restitution: 1.0,
      },

      // Sonar: pulsed expanding rings that nudge bodies outward. Deep teal.
      '@': {
        kind: 'ripple', mass: 1.5, radius: 21, color: '#1f9e95', reaction: 'ripple',
      },

      // Baseline: drops and lays flat along the floor. Understated olive.
      '_': {
        kind: 'underline', mass: 1.1, radius: 16, color: '#a89a4a',
      },

      // Barrier: a rigid vertical wall that blocks falling bodies. Stone slate.
      '|': {
        kind: 'barrier', mass: 8, radius: 17, color: '#8a93a5', rigid: true,
      },

      // Flow: low gravity, slithers downward into gaps. Mint, a moving current.
      '~': {
        kind: 'flow', mass: 0.7, radius: 19, color: '#6fd2b0',
        gravityScale: 0.5, flowVx: 60,
      },

      // Backtick: a light fleck that floats down slowly and taps on landing.
      // Pale taupe — quiet, but clearly its own mark (a warm counter to the
      // cool greys) and never a dead keystroke.
      '`': {
        kind: 'accent', mass: 0.4, radius: 14, color: '#c8b8a0',
        gravityScale: 0.3, restitution: 0.5,
      },

      // ---- cross-body reactions ----
      // Fusion: two same-tier + collide -> one bigger, heavier +. Vivid coral.
      '+': {
        kind: 'merge', mass: 1.6, radius: 19, color: '#f2603c', reaction: 'merge',
      },

      // "This & that": joins its two nearest neighbours. Copper, a joining clasp.
      '&': {
        kind: 'conjunction', mass: 1.2, radius: 19, color: '#c07a3a', reaction: 'conjunction',
      },

      // Capture cages — three families, three hues so a cage's identity reads at
      // a glance: round = magenta, square = periwinkle, curly = spring green.
      '(': { kind: 'capture', mass: 1.5, radius: 18, color: '#d45fd0', reaction: 'capture', family: 'round',  side: 'open' },
      ')': { kind: 'capture', mass: 1.5, radius: 18, color: '#d45fd0', reaction: 'capture', family: 'round',  side: 'close' },
      '[': { kind: 'capture', mass: 1.5, radius: 18, color: '#7f8cf5', reaction: 'capture', family: 'square', side: 'open' },
      ']': { kind: 'capture', mass: 1.5, radius: 18, color: '#7f8cf5', reaction: 'capture', family: 'square', side: 'close' },
      '{': { kind: 'capture', mass: 1.5, radius: 18, color: '#5fd07a', reaction: 'capture', family: 'curly',  side: 'open' },
      '}': { kind: 'capture', mass: 1.5, radius: 18, color: '#5fd07a', reaction: 'capture', family: 'curly',  side: 'close' },

      // Blades: cleave a struck body in two. Deep crimson (darker than exclaim's
      // bright red — a blade is cold and serious, a tantrum is hot).
      '/':  { kind: 'split', mass: 1.3, radius: 18, color: '#d23f4f', reaction: 'split' },
      '\\': { kind: 'split', mass: 1.3, radius: 18, color: '#d23f4f', reaction: 'split' },

      // Copy machine: spawns copies of a nearby body. Lime, a fresh duplicate.
      '*': {
        kind: 'echo', mass: 1.1, radius: 18, color: '#b7d94a', reaction: 'echo',
      },

      // Springboard: fires the nearest body above it upward. Tangerine flame.
      '^': {
        kind: 'launch', mass: 1.2, radius: 18, color: '#ef8a2e', reaction: 'launch',
      },

      // Conveyor: a one-way wind (left / right). Sky blue, direction in the glyph.
      '<': { kind: 'shove', mass: 0.9, radius: 18, color: '#5aa0d8', reaction: 'shove', dir: -1 },
      '>': { kind: 'shove', mass: 0.9, radius: 18, color: '#5aa0d8', reaction: 'shove', dir: +1 },

      // Quotation: pairs up and wraps/glows the bodies between. Two soft related
      // hues — lavender (double) vs rose (single) — so a pair reads as one family.
      '"': { kind: 'quote', mass: 0.9, radius: 17, color: '#b98ee0', reaction: 'quote', family: 'double' },
      "'": { kind: 'quote', mass: 0.9, radius: 17, color: '#e094c4', reaction: 'quote', family: 'single' },
    },

    audio: {
      // Maps glyph kind -> canonical sound name (24 voices + fallback). The
      // sound-designer implements each name in audio.js; see CONTRACT.md.
      letter: 'tick',          // also the default for unknown kinds
      period: 'thud',
      comma: 'twang',
      exclaim: 'crack',
      question: 'blip',
      ellipsis: 'whoosh',
      anchor: 'thunk',
      attract: 'hum',
      shrink: 'sip',
      glue: 'squelch',
      pause: 'tap',
      chain: 'jangle',
      mirror: 'boing',
      ripple: 'pulse',
      underline: 'scrape',
      barrier: 'clank',
      flow: 'slither',
      accent: 'tap',
      merge: 'pop',
      conjunction: 'chime',
      capture: 'clack',
      split: 'slice',
      echo: 'echo',
      launch: 'whoop',
      shove: 'swoosh',
      quote: 'chime',
      default: 'tick',
    },
  };
})();
