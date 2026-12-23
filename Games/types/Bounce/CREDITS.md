# Bounce credits

Bounce is UltiMafia's recreation of **bonk.io** by **Chaz** (the creator and
primary developer of bonk.io). All credit for the original game concept,
modes (Classic, Arrows, Death Arrows, Grapple), maps and physics feel belongs
to bonk.io and Chaz.

## Physics engine (vendored native core)

`shared/bonk_native/` contains the actual bonk.io physics implementation,
reverse-engineered and packaged by
[Varuu-0/bonk-rl-env](https://github.com/Varuu-0/bonk-rl-env) (MIT, Copyright
(c) 2024 SneezingCactus):

- [bonk-io/bonk1-box2d](https://github.com/bonk-io/bonk1-box2d): bonk.io's
  modified Box2D fork (`Box2DModuleGJMod.js`, based on Box2DFlash by **Boris the
  Brave** and Box2D by **Erin Catto**; zlib-style license retained in
  `shared/bonk_native/vendor/box2d.js`).
- bonk.io native constants: gravity 20, 30 Hz fixed tick, warm starting off,
  2/6 or 15/15 solver iterations, movement force 12 (20 when a map enables fly),
  jump velocity -10, heavy density `1/pi + 3.7*(energy/1000)/pi` with force
  x0.7, disc friction 0.001337/restitution 0.95, linear damping 0.01, angular
  damping 3.4, arrow and grapple mechanics, lethal fixtures, radial out-of-bounds
  and shrink shapes.

The Bounce adapter allows custom map dimensions and gravity. Bundled maps use
the native world defaults. The map editor playtest runs the same solver locally.

## Map format and map provenance

- [UnmatchedBracket/DemystifyBonk](https://github.com/UnmatchedBracket/DemystifyBonk)
 : bonk.io map format/mechanics documentation.
- [PixelMelt/bonk-map](https://github.com/PixelMelt/bonk-map): bonk.io map
  encoding/decoding reference.
- [Varuu-0/bonk-rl-env](https://github.com/Varuu-0/bonk-rl-env): legacy Flash
  map codec and exact decoded bonk.io map records.

Bundled maps (decoded from original bonk.io map records):

- **Duck and Cover**: original bonk.io map by **JonesReal**
- **Climb**: original bonk.io map by **Fantao**
- **Bonk Prisons**: original bonk.io map by **GudStrat**
- **Gang Grounds 2.0**: original bonk.io map by **billioninjoe**
- **Snipers' Spot**: original bonk.io map by **not pro**
- **Parkour Floors 2**: original bonk.io map by **kklkkj**
- **Weird Death Ball**: original bonk.io map by **jin0412**
- **Battle for the Swing**: original bonk.io map by **Grapple 1v1 Pr0**
- **Classic**: bonk.io Classic layout by **Chaz**
