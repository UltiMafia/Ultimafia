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

  it("does not override a password in the REDIS_URL query string", function () {
    const options = buildRedisOptions({
      REDIS_URL: "redis://127.0.0.1:6379?password=fromurl",
      REDIS_PASSWORD: "other",
    });
    options.should.deep.equal({
      url: "redis://127.0.0.1:6379?password=fromurl",
    });
  });

  it("lets node_redis accept a query-string password when REDIS_PASSWORD is also set", function (done) {
    const options = buildRedisOptions({
      REDIS_URL: "redis://127.0.0.1:1?password=fromurl",
      REDIS_PASSWORD: "other",
    });
    const client = redisLib.createClient(options);
    client.on("error", () => {});
    client.auth_pass.should.equal("fromurl");
    client.end(true);
    done();
  });

  it("treats an encoded query password and extra query params as URL-provided", function () {
    buildRedisOptions({
      REDIS_URL: "redis://127.0.0.1:6379?db=1&password=s3cret%21%23",
      REDIS_PASSWORD: "other",
    }).should.deep.equal({
      url: "redis://127.0.0.1:6379?db=1&password=s3cret%21%23",
    });

    const client = redisLib.createClient(
      buildRedisOptions({
        REDIS_URL: "redis://127.0.0.1:1?db=1&password=s3cret%21%23",
        REDIS_PASSWORD: "other",
      })
    );
    client.on("error", () => {});
    client.auth_pass.should.equal("s3cret!#");
    client.end(true);
  });

  it("still adds REDIS_PASSWORD when the URL query has no password", function () {
    buildRedisOptions({
      REDIS_URL: "redis://127.0.0.1:6379?db=1",
      REDIS_PASSWORD: "s3cret!#",
    }).should.deep.equal({
      url: "redis://127.0.0.1:6379?db=1",
      password: "s3cret!#",
    });
  });
});
