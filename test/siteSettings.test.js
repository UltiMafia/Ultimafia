const assert = require("node:assert/strict");
const { loadModule } = require("./helpers/vmModuleLoader");

function loadSettings(findOne) {
  return loadModule("modules/siteSettings.js", {
    "../db/models": { SiteSetting: { findOne } },
  });
}

function docResult(document) {
  return {
    select() {
      return { async lean() { return document; } };
    },
  };
}

describe("siteSettings guest sign-up switch", function () {
  it("reads the stored switch and defaults to enabled when unset", async function () {
    let document = null;
    const settings = loadSettings(() => docResult(document));
    assert.equal(await settings.guestSignupsEnabled(), true);
    document = { value: true };
    assert.equal(await settings.guestSignupsEnabled(), true);
    document = { value: false };
    assert.equal(await settings.guestSignupsEnabled(), false);
  });

  it("fails closed when the settings read errors, including after an admin disables sign-ups", async function () {
    let fail = false;
    let value = true;
    const settings = loadSettings(() => ({
      select() {
        return {
          async lean() {
            if (fail) throw new Error("settings database unavailable");
            return { value };
          },
        };
      },
    }));
    assert.equal(await settings.guestSignupsEnabled(), true);
    value = false;
    assert.equal(await settings.guestSignupsEnabled(), false);
    fail = true;
    assert.equal(await settings.guestSignupsEnabled(), false);
  });
});
