const chai = require("chai");
chai.should();
const { resolveDiscordCallbackUrl } = require("../modules/discordCallback");

describe("modules/discordCallback resolveDiscordCallbackUrl", function () {
  it("uses BASE_URL outside development, as before", function () {
    resolveDiscordCallbackUrl({
      NODE_ENV: "production",
      BASE_URL: "https://example.com",
    }).should.equal("https://example.com/auth/discord/redirect");
  });

  it("uses the fixed local address when NODE_ENV contains development, as before", function () {
    resolveDiscordCallbackUrl({
      NODE_ENV: "development_docker",
      BASE_URL: "https://example.com",
    }).should.equal("http://127.0.0.1:3000/auth/discord/redirect");
  });

  it("prefers DISCORD_CALLBACK_URL when set, in any environment", function () {
    const url = "https://login.example.com/auth/discord/redirect";
    resolveDiscordCallbackUrl({
      NODE_ENV: "production",
      BASE_URL: "https://example.com",
      DISCORD_CALLBACK_URL: url,
    }).should.equal(url);
    resolveDiscordCallbackUrl({
      NODE_ENV: "development",
      DISCORD_CALLBACK_URL: url,
    }).should.equal(url);
  });

  it("ignores a blank DISCORD_CALLBACK_URL", function () {
    resolveDiscordCallbackUrl({
      NODE_ENV: "production",
      BASE_URL: "https://example.com",
      DISCORD_CALLBACK_URL: "  ",
    }).should.equal("https://example.com/auth/discord/redirect");
  });
});
