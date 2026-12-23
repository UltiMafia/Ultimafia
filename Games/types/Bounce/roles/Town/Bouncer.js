const Role = require("../../Role");
const { BOUNCE_MODES } = require("../../../../../shared/bounceMaps");

module.exports = class Bouncer extends Role {
  constructor(player, data) {
    super("Bouncer", player, data);
    this.alignment = "Town";
    this.cards = ["TownCore", "WinIfMostRounds"];
  }
};

// Keep the mode list reachable from the role module for setup/UI tooling.
module.exports.BOUNCE_MODES = BOUNCE_MODES;
