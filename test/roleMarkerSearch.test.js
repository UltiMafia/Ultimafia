const fs = require("fs");
const path = require("path");
const { expect } = require("chai");

const src = fs
  .readFileSync(path.join(__dirname, "../react_main/src/lib/roleMarkerSetup.js"), "utf8")
  .replace(/export (const|function) /g, "$1 ");
const { roleMatchesSearch } = new Function(src + "\nreturn { roleMatchesSearch };")();

const keys = ["Guard:", "Bodyguard:", "Lifeguard:", "Bounty Hunter:", "Hunter:", "Cop:Insane", "Cop:"];
const search = (q) => keys.filter((k) => roleMatchesSearch(k, q));

describe("Role marker search", function () {
  it("plain text still matches any part of the role", function () {
    expect(search("guard")).to.deep.equal(["Guard:", "Bodyguard:", "Lifeguard:"]);
    expect(search("hunt")).to.deep.equal(["Bounty Hunter:", "Hunter:"]);
  });

  it("a quoted name matches only that role", function () {
    expect(search('"guard"')).to.deep.equal(["Guard:"]);
    expect(search('"bounty hunter"')).to.deep.equal(["Bounty Hunter:"]);
    expect(search('"hunter"')).to.deep.equal(["Hunter:"]);
  });

  it("a quoted name covers every modifier variant, and a quoted full key picks one", function () {
    expect(search('"cop"')).to.deep.equal(["Cop:Insane", "Cop:"]);
    expect(search('"cop:insane"')).to.deep.equal(["Cop:Insane"]);
    expect(search('"cop:"')).to.deep.equal(["Cop:"]);
  });

  it("an unfinished quote behaves like plain text", function () {
    expect(search('"guard')).to.deep.equal(["Guard:", "Bodyguard:", "Lifeguard:"]);
    expect(search('"')).to.have.length(keys.length);
  });
});
