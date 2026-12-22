# Punctuation Physics — interface contracts

The engine (`physics.js`, `glyphs.js`, `main.js`) reads two globals. **Tune the
values, keep the keys.** Adding new keys is fine; renaming an existing key breaks
the engine.

## `window.FEEL` — `js/feel.js` (feel-designer owns)

### `FEEL.physics`

| key | meaning |
|---|---|
| `gravity` | px/s² — base gravity |
| `airDrag` | 0..1 — velocity retained per substep (multiplicative damping) |
| `iterations` | int — constraint-solve iterations per substep (collision relaxation) |
| `substeps` | int — physics substeps per animation frame (stability) |
| `impactPopThreshold` | px/s — minimum impact speed that triggers a sound |
| `restSpeed` | px/s — below this (and supported) a body may sleep |
| `restFrames` | int — consecutive frames below `restSpeed` before sleep |

### `FEEL.glyphs`

Keyed by character (`"."`, `","`, `"!"`, `"?"`, `"…"`) plus a `letter` fallback
(used for any char not in the map). Common fields:

- `kind` — behaviour + audio key: `letter | period | comma | exclaim | question | ellipsis`
- `mass`, `radius` (px), `color` (CSS color)

Per-kind params (all optional; engine has defaults):

- `period` — `anchorStrength` (0..1, 1 = rigid pin once settled), `sinkBoost` (gravity multiplier while sinking)
- `comma` — `springRate` (stiffness 1/s²), `springDamping` (1/s), `springTravel` (px initial stretch that starts the coil)
- `exclaim` — `impulse` (px/s peak velocity change at centre), `impulseRadius` (px blast radius)
- `question` — `wobbleAmp` (px/s² force amplitude), `wobbleHz` (Hz), `wobbleAxis` (`"x"` | `"y"`)
- `ellipsis` — `gravityScale` (gravity multiplier, near 0 = floats), `driftVx` (px/s² horizontal drift), `driftWander` (px/s² vertical wander)

### `FEEL.audio`

Maps glyph kind → sound name, plus `default`:

```
letter → "tick", period → "thud", comma → "twang",
exclaim → "crack", question → "blip", ellipsis → "whoosh", default → "tick"
```

## `window.AudioPalette` — `js/audio.js` (sound-designer owns)

- `init()` — lazy `AudioContext` on the first gesture, idempotent, never throws.
- `play(name, velocity)` — `name` is one of `FEEL.audio.*` values; `velocity` is 0..1. No-op if muted or uninitiated.
- `setMuted(bool)` / `isMuted() → bool`.

## Collision → sound routing

`main.js` sets `world.onImpact(a, b, impactSpeed)`. When `impactSpeed >=
FEEL.physics.impactPopThreshold` it calls:

```
AudioPalette.play(FEEL.audio[actor.kind] ?? FEEL.audio.default, clamp(impact/1100, 0, 1))
```

The actor is the faster of the two bodies (body–body) or the body (body–capsule).
The exclaim detonation additionally fires its `crack` once on arrival.

## Notes for the specialists

- Bodies are circles; the floor + walls are capsules (segments with a radius).
- `index.html` already links `style.css` (feel-designer's file) — a harmless 404
  until you ship it.
- Keep the `glyphs` keys (`"."`, `","`, `"!"`, `"?"`, `"…"`, `letter`) and the
  `audio` sound-name values, or `main.js` routing will fall back to `default`.
