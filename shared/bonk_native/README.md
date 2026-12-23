# Native bonk.io physics core (vendored)

This directory contains the actual Box2D fork and Classic physics implementation
used by bonk.io, packaged as CommonJS for the UltiMafia Bounce server. The source
is the reverse-engineered native core from
[Varuu-0/bonk-rl-env](https://github.com/Varuu-0/bonk-rl-env) (MIT, Copyright (c)
2024 SneezingCactus), itself derived from the bonk.io client's
`Box2DModuleGJMod.js`:

- `vendor/box2d.js` — modified Box2D solver from
  `https://bonk.io/js/physics/box2dweb/Box2DModuleGJMod.js`
  (source SHA-256 `0f7645c88f53b51b731819c2f8ee3d9af5040c3c741371f8b1ff82c2074f3a83`).
  Original Box2D/Box2DFlash license notice retained at the top of the file.
- `core/safe-trig.js` — bonk.io SafeTrig rounding contract (1e-7).
- `core/backend.js` — isolated Box2D instance factory.
- `core/native-map-state.js` — bonk.io authored map → world-unit normalization
  (ppm conversion, body/fixture/shape/joint/force-zone/shrink state).
- `core/native-world.js` — bonk.io single-world Box2D stepping and map body/joint
  construction (30 Hz, gravity 20, no warm starting, 2/6 or 15/15 iterations).
- `core/native-classic-world.js` — bonk.io discs, movement force (12, or 20 when
  map fly is enabled), jump, heavy mode density/force, arrows, death arrows,
  grapple, lethal fixtures, radial out-of-bounds, force zones and shrink shapes.
- `core/native-spawns.js` — bonk.io spawn dealing helpers.
- `shared/units.js` — the native 30 TPS tick constant.

The original TypeScript modules were compiled to CommonJS. Bounce extends the
two world constructors with optional arena dimensions and gravity for the map
editor and exposes the arrow recharge rate to the HUD. The defaults are
unchanged. The server and editor playtest both use `shared/bouncePhysics.js`.
