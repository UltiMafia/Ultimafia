const chai = require("chai");
const fs = require("fs");
const path = require("path");
chai.should();

const img = (n) => path.join(__dirname, "../react_main/src/images", n);
function ihdr(file) {
  const b = fs.readFileSync(file);
  return { w: b.readUInt32BE(16), h: b.readUInt32BE(20), colorType: b[25] };
}

describe("Liar's Dice sprites", function () {
  for (const name of ["diceset.png", "diceset-mask.png", "diceset-light-pips.png"]) {
    it(`${name} keeps the 256x64 sheet size and has an alpha channel`, function () {
      const h = ihdr(img(name));
      h.w.should.equal(256);
      h.h.should.equal(64);
      h.colorType.should.equal(6); // RGBA
    });
  }
});
