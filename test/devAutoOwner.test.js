const chai = require("chai");
chai.should();
const {
  shouldAutoGrantOwner,
  isProductionEnv,
} = require("../modules/devAutoOwner");

describe("modules/devAutoOwner shouldAutoGrantOwner", function () {
  const savedEnv = process.env.NODE_ENV;
  const savedFlag = process.env.DEV_AUTO_OWNER;

  afterEach(function () {
    if (savedEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = savedEnv;
    if (savedFlag === undefined) delete process.env.DEV_AUTO_OWNER;
    else process.env.DEV_AUTO_OWNER = savedFlag;
  });

  it("is off by default, including when NODE_ENV contains development", function () {
    delete process.env.DEV_AUTO_OWNER;
    shouldAutoGrantOwner("development").should.equal(false);
    shouldAutoGrantOwner("development_docker").should.equal(false);
    shouldAutoGrantOwner("production").should.equal(false);
    shouldAutoGrantOwner("").should.equal(false);
  });

  it("is on only when DEV_AUTO_OWNER is an explicit truthy value and NODE_ENV is not production", function () {
    process.env.DEV_AUTO_OWNER = "1";
    shouldAutoGrantOwner("development").should.equal(true);
    shouldAutoGrantOwner("development_docker").should.equal(true);
    shouldAutoGrantOwner("test").should.equal(true);
    process.env.DEV_AUTO_OWNER = "true";
    shouldAutoGrantOwner("development").should.equal(true);
    process.env.DEV_AUTO_OWNER = "yes";
    shouldAutoGrantOwner("development").should.equal(true);
    process.env.DEV_AUTO_OWNER = "on";
    shouldAutoGrantOwner("development").should.equal(true);
  });

  it("ignores other flag values", function () {
    process.env.DEV_AUTO_OWNER = "0";
    shouldAutoGrantOwner("development").should.equal(false);
    process.env.DEV_AUTO_OWNER = "false";
    shouldAutoGrantOwner("development").should.equal(false);
    process.env.DEV_AUTO_OWNER = "production";
    shouldAutoGrantOwner("development").should.equal(false);
  });

  it("never grants Owner when NODE_ENV is production, even if the flag is on", function () {
    process.env.DEV_AUTO_OWNER = "1";
    shouldAutoGrantOwner("production").should.equal(false);
    isProductionEnv("production").should.equal(true);
    isProductionEnv("development_docker").should.equal(false);
  });
});
