const Role = require("../../core/Role");

module.exports = class BounceRole extends Role {
  constructor(name, player, data) {
    super(name, player, data);
  }
};
