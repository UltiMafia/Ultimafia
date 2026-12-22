# Bounce credits

Bounce is UltiMafia's recreation of **bonk.io** by **Chaz** (the creator and
primary developer of bonk.io). All credit for the original game concept,
modes (Classic, Arrows, Death Arrows, Grapple), maps and physics feel belongs
to bonk.io and Chaz.

## Physics and map format reference

- [bonk-io/bonk1-box2d](https://github.com/bonk-io/bonk1-box2d) — the official
  Box2D implementation used by Bonk 1, based on Box2DFlash by **Boris the
  Brave** (and Box2D by Erin Catto). Bounce's server physics model
  (`shared/bouncePhysics.js`) implements a compact deterministic circle/body
  simulation tuned to bonk.io's gravity, speed, heavy-mode, grip/slide and
  restitution behaviour, including rotating and moving platforms.
- [UnmatchedBracket/DemystifyBonk](https://github.com/UnmatchedBracket/DemystifyBonk)
  — map format documentation (`MAPFORMAT.md`) used to shape the Bounce map
  schema (rectangles, circles, polygons, fixtures, death/grapple flags,
  bounciness, friction, drag, moving bodies, joints).
- [PixelMelt/bonk-map](https://github.com/PixelMelt/bonk-map) — bonk.io map
  encoding/rendering reference.
- [Varuu-0/bonk-rl-env](https://github.com/Varuu-0/bonk-rl-env) — legacy
  Flash map codec and map structure reference used to reconstruct the
  original built-in bonk.io layouts.

## Bundled maps

The bundled layouts are reconstructed from the original bonk.io maps (decoded
legacy map data and the original map previews). Original map creators are
credited on every map in the game UI, map browser, map editor and shared map
metadata:

- **Classic** — original bonk.io map by **Chaz**
- **Overhead** — original bonk.io map by **Official / Chaz**
- **Twin Spin** — original bonk.io map by **Chaz**
- **Duck and Cover** — original bonk.io map by **JonesReal**
- **Meridian** — original bonk.io map by **Fantao**
- **Climb** — original bonk.io map by **Fantao**
