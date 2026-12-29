const assert = require("node:assert/strict");
const { recap, countReports, bannerYear } = require("../modules/wrapped");

describe("Wrapped", () => {
  it("promotes only existing recaps during the two-week launch window", () => {
    const data = { year: 2026, players: { a: {} } };
    const launch = Date.UTC(2026, 11, 25);
    assert.equal(bannerYear(data, "a", launch, launch - 1), null);
    assert.equal(bannerYear(data, "b", launch, launch), null);
    assert.equal(bannerYear(data, "a", launch, launch), 2026);
    assert.equal(bannerYear(data, "a", launch, Date.UTC(2027, 0, 7)), 2026);
    assert.equal(bannerYear(data, "a", launch, Date.UTC(2027, 0, 8)), null);
  });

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
