import test from "node:test";
import assert from "node:assert/strict";
import physics from "../../shared/bouncePhysics.js";
import maps from "../../shared/bounceMaps.js";
import {
  createImpactShake, renderImpactShake,
} from "../src/pages/Game/components/bounceShake.js";

function makeWorld(t, id) {
  const world = new physics.BounceWorld({
    seed: 0, map: maps.DEFAULT_MAPS.find((map) => map.id === id),
    mode: "Classic", roundsToWin: 1, roundTime: 0,
    players: [{ id: "a", name: "A" }, { id: "b", name: "B" }],
  });
  t.after(() => world.dispose());
  return world;
}

test("Gang Grounds landing and support replace the tween before every draw", (t) => {
  for (const heavy of [false, true]) {
    const world = makeWorld(t, "gang-grounds-2-billioninjoe");
    for (let i = 0; i < 150; i++) world.step();
    world.setInput("a", { up: true, heavy });
    world.step();
    world.setInput("a", { heavy });
    const camera = createImpactShake();
    let peak = 0;
    for (let tick = 0; tick < 90; tick++) {
      world.step();
      const { shake } = world.snapshot();
      peak = Math.max(peak, shake.y);
      for (let frame = 0; frame < 2; frame++) {
        renderImpactShake(camera, shake, (tick * 2 + frame) * 1000 / 60);
        assert.equal(camera.x, 0);
        assert.equal(camera.y, 0);
      }
    }
    assert.ok(peak > 0);
    if (heavy) assert.equal(peak, 0.872);
  }
});

test("Duck and Cover bus hit moves the camera when contact ends", (t) => {
  const world = makeWorld(t, "duck-and-cover-jonesreal");
  for (const [id, x, y] of [["a", 600, 610], ["b", 900, 300]]) {
    const disc = world.discs[world.getPlayer(id).numericId];
    disc.x = disc.sx = ((x - maps.DISPLAY_CX) / maps.DISPLAY_SCALE + 365) / world.ppm;
    disc.y = disc.sy = ((y - maps.DISPLAY_CY) / maps.DISPLAY_SCALE + 250) / world.ppm;
    disc.xv = 0;
    disc.yv = id === "a" ? -5 : 0;
  }
  const camera = createImpactShake();
  world.step();
  const hit = world.snapshot().shake;
  assert.equal(hit.x, -40);
  renderImpactShake(camera, hit, 0);
  renderImpactShake(camera, hit, 1000 / 60);
  assert.equal(camera.x, 0);
  world.step();
  const free = world.snapshot().shake;
  renderImpactShake(camera, free, 2000 / 60);
  assert.ok(Math.abs(camera.x - hit.x * (1 - (2 / 3) ** 3)) < 1e-10);
  renderImpactShake(camera, free, 70);
  assert.equal(camera.x, hit.x);
  assert.equal(camera.y, hit.y);
  renderImpactShake(camera, free, 230);
  assert.equal(camera.x, 10);
  renderImpactShake(camera, free, 870);
  assert.ok(camera.x === 0 && camera.y === 0);
  assert.equal(camera.active, false);
});

test("a replacement starts at the last displayed offset, even for small impulses", () => {
  const camera = createImpactShake();
  renderImpactShake(camera, { x: 8, y: 0 }, 0);
  renderImpactShake(camera, null, 25);
  assert.equal(camera.x, 7);
  renderImpactShake(camera, { x: 0, y: 0.073 }, 40);
  assert.equal(camera.x, 7);
  renderImpactShake(camera, { x: 0, y: 0 }, 90);
  assert.equal(camera.y, 0.073);
  assert.equal(camera.x, 0);
});
