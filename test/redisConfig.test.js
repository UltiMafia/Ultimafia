const chai = require("chai");
chai.should();
const redisLib = require("redis");
const { buildRedisOptions } = require("../modules/redisConfig");

describe("modules/redisConfig buildRedisOptions", function () {
  it("keeps the previous behavior when only REDIS_URL is set", function () {
    buildRedisOptions({ REDIS_URL: "redis://127.0.0.1:6379" }).should.deep.equal({
      url: "redis://127.0.0.1:6379",
    });
  });

  it("falls back to the docker service name when REDIS_URL is unset or empty", function () {
    buildRedisOptions({}).should.deep.equal({ url: "redis://redis:6379" });
    buildRedisOptions({ REDIS_URL: "" }).should.deep.equal({
      url: "redis://redis:6379",
    });
  });

  it("ignores an empty REDIS_PASSWORD", function () {
    buildRedisOptions({ REDIS_PASSWORD: "" }).should.deep.equal({
      url: "redis://redis:6379",
    });
  });

  it("adds REDIS_PASSWORD when the URL has no credentials", function () {
    buildRedisOptions({
      REDIS_URL: "redis://127.0.0.1:6379",
      REDIS_PASSWORD: "s3cret!#",
    }).should.deep.equal({
      url: "redis://127.0.0.1:6379",
      password: "s3cret!#",
    });
  });

  it("does not override a password already present in REDIS_URL", function () {
    const options = buildRedisOptions({
      REDIS_URL: "redis://:fromurl@127.0.0.1:6379",
      REDIS_PASSWORD: "other",
    });
    options.should.deep.equal({ url: "redis://:fromurl@127.0.0.1:6379" });
  });

  it("is accepted by node_redis as the client password", function (done) {
    const client = redisLib.createClient(
      buildRedisOptions({
        REDIS_URL: "redis://127.0.0.1:1",
        REDIS_PASSWORD: "s3cret!#",
      })
    );
    client.on("error", () => {});
    client.auth_pass.should.equal("s3cret!#");
    client.end(true);
    done();
  });
});
