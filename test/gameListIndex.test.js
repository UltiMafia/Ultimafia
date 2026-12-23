const { expect } = require("chai");
const schemas = require("../db/schemas");

describe("game list index", function () {
  it("indexes the finished game list sort in order", function () {
    const index = schemas.Game.indexes().find(([keys]) =>
      JSON.stringify(Object.entries(keys)) ===
      JSON.stringify([["endTime", -1], ["_id", -1]])
    );

    expect(index).to.exist;
  });
});
