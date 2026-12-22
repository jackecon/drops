/*
 * Punctuation Physics — FEEL (temperament + palette).
 *
 * Owned by the feel-designer. Tune the VALUES, keep the KEYS (see CONTRACT.md).
 * The engine reads every key below; renaming one breaks the toy. Adding keys is fine.
 *
 * Temperament summary (each must read in one glance):
 *   letter   — light, no behaviour; gets shoved around (the victim)
 *   period   — dead weight: sinks fast, then pins rigid and anchors the line
 *   comma    — a spring to a free-falling ghost: coils and bobs as it lands
 *   exclaim  — detonates on arrival with a radial impulse + burst ring
 *   question — nervous lateral wobble that never quite settles
 *   ellipsis — near-zero gravity, drifts sideways and wanders off unfinished
 *
 * Palette note: the engine draws each glyph's character in near-white on top of
 * its disc, so letters are a muted dark slate (the victims) while punctuation
 * carries one vivid jewel-tone each. The dark stroke in main.js then separates
 * every disc from the dark stage.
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

    glyphs: {
      // Letters are the victims: light, muted and SMALLER than every punctuation
      // mark. Punctuation is the star — larger, heavier, one vivid jewel-tone each.
      letter: { kind: 'letter', mass: 1, radius: 14, color: '#343b46' },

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
    },

    audio: {
      // Maps glyph kind -> sound name. `default` is the fallback.
      letter: 'tick',
      period: 'thud',
      comma: 'twang',
      exclaim: 'crack',
      question: 'blip',
      ellipsis: 'whoosh',
      default: 'tick',
    },
  };
})();
