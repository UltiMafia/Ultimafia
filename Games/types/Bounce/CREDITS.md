# Bounce credits

Bounce is UltiMafia's recreation of **bonk.io** by **Chaz** (the creator and
primary developer of bonk.io). All credit for the original game concept,
modes (Classic, Arrows, Death Arrows, Grapple) and physics feel belongs to
bonk.io and Chaz.

## Physics reference

- [bonk-io/bonk1-box2d](https://github.com/bonk-io/bonk1-box2d) — the official
  Box2D implementation used by Bonk 1, based on Box2DFlash by **Boris the
  Brave** (and Box2D by Erin Catto). Bounce's server physics model
  (`shared/bouncePhysics.js`) implements a compact deterministic circle/body
  simulation inspired by those Box2D worlds and the gravity, mass, heavy-mode
  and restitution behaviour observed in bonk.io.
- [UnmatchedBracket/DemystifyBonk](https://github.com/UnmatchedBracket/DemystifyBonk)
  — map format documentation (`MAPFORMAT.md`) used to shape the Bounce map
  schema (rectangles, circles, polygons, fixtures, death/grapple flags,
  bounciness, friction, drag, moving bodies).
- [PixelMelt/bonk-map](https://github.com/PixelMelt/bonk-map) — bonk.io map
  encoding/rendering reference.

## Bundled maps

The bundled layouts are simplified adaptations inspired by classic community
maps. They are not byte-for-byte copies of the originals; the original map
creators are credited in the game UI, map browser, map editor and shared map
metadata:

- **Classic**, **Overhead**, **Twin Spin** — original bonk.io maps by **Chaz**
- **Duck and Cover** — original bonk.io map by **JonesReal**
- **Meridian**, **Climb** — original bonk.io maps by **Fantao**
