const assert = require("node:assert/strict");
const { recap, countReports } = require("../modules/wrapped");

describe("Wrapped", () => {
  it("only returns the requested account and public coverage", () => {
    const snapshot = { year: 2026, players: { a: { wins: 1 }, b: { wins: 8 } } };
    assert.deepEqual(recap(snapshot, "a"), { year: 2026, wins: 1 });
    assert.equal(recap(snapshot, "toString"), null);
  });
  it("dates merged submissions individually and counts legacy reports once", () => {
    const reports = [
      { reporterId: "a", reportedUserId: "b", createdAt: 2 },
      { reporterId: "b", reportedUserId: "a", createdAt: 1,
        reporters: [{ userId: "b", submittedAt: 1 }, { userId: "c", submittedAt: 2 }] },
      { reporterId: "a", createdAt: 3, reporters: [] },
    ];
    assert.deepEqual(countReports(reports, "a", 2, 3), { filed: 1, received: 1 });
  });
});
