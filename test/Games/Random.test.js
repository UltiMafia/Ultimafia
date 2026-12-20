const { assert } = require("chai");
const Random = require("../../lib/Random");

function sourceFrom(...values) {
  let index = 0;
  return function () {
    if (index >= values.length) {
      throw new Error("Deterministic random source was read too many times");
    }
    return values[index++];
  };
}

describe("Games/Random", function () {
  describe("Random float", function () {
    it("returns values from the active deterministic source", function () {
      const values = [0, 0.25, 0.999999];
      const result = Random.withSource(sourceFrom(...values), () =>
        values.map(() => Random.randFloat())
      );
      assert.deepEqual(result, values);
    });
  });

  describe("Random integer", function () {
    it("maps float values to inclusive integers", function () {
      const values = Random.withSource(sourceFrom(0, 0.5, 0.999999), () => [
        Random.randInt(1, 9),
        Random.randInt(1, 9),
        Random.randInt(1, 9),
      ]);
      assert.deepEqual(values, [1, 5, 9]);
    });
  });

  describe("Random array value", function () {
    it("selects the array value at the random index", function () {
      const arr = [1, 2, 3, 4, 5];
      const result = Random.withSource(sourceFrom(0.5, 0.99), () => ({
        first: Random.randArrayVal(arr),
        second: Random.randArrayVal(arr, true),
        arr,
      }));
      assert.equal(result.first, 3);
      assert.equal(result.second, 5);
      assert.deepEqual(result.arr, [1, 2, 3, 4]);
    });
  });

  describe("Randomize array", function () {
    it("produces a deterministic permutation without mutating the input", function () {
      const input = [1, 2, 3, 4, 5];
      const result = Random.withSource(
        sourceFrom(0, 0, 0, 0),
        () => Random.randomizeArray(input)
      );
      assert.deepEqual(result, [2, 3, 4, 5, 1]);
      assert.lengthOf(result, input.length);
      assert.deepEqual(input, [1, 2, 3, 4, 5]);
    });

    it("keeps the order when the source selects each current index", function () {
      const input = [1, 2, 3, 4, 5];
      const result = Random.withSource(
        sourceFrom(0.999999, 0.999999, 0.999999, 0.999999),
        () => Random.randomizeArray(input)
      );
      assert.deepEqual(result, [1, 2, 3, 4, 5]);
    });
  });
});
