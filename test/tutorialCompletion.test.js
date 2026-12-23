const assert = require("node:assert/strict");
const TutorialController = require("../Games/core/tutorial/TutorialController");

function controller() {
  const c = Object.create(TutorialController.prototype);
  c.failed = false;
  c.done = false;
  c.log = [];
  c.story = {};
  c.timeouts = new Set();
  c.cancelPending = () => {};
  c.setContinue = () => {};
  c.guide = () => {};
  return c;
}

describe("Tutorial completion callback", function () {
  it("does not mark completion when the run failed", function () {
    const c = controller();
    let calls = 0;
    c.onComplete = () => { calls += 1; };
    c.failed = true;
    c.onFinish();
    assert.equal(calls, 0);
  });

  it("marks completion only once the tutorial actually finishes", function () {
    const c = controller();
    const completions = [];
    c.onComplete = () => completions.push("complete");
    c.onFinish();
    assert.deepEqual(completions, ["complete"]);
    assert.equal(c.done, true);
  });
});
