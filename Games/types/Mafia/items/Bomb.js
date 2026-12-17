const Item = require("../Item");
const Action = require("../Action");

module.exports = class Bomb extends Item {
  constructor(lifespan) {
    super("Bomb");

    this.lifespan = lifespan || Infinity;
    this.listeners = {
      mafiaKillPrevented: function (player, killer) {
        if (player === this.holder) this.explode(killer);
      },
      death: function (player, killer, deathType, instant) {
        if (player === this.holder && deathType !== "condemn")
          this.explode(killer, instant);
      },
    };
  }

  explode(killer, instant) {
    if (!killer || killer.role.name === "Ninja") return;

    const action = new Action({
      actor: this.holder,
      target: killer,
      game: this.game,
      labels: ["kill", "bomb"],
      run: function () {
        if (this.dominates()) this.target.kill("bomb", this.actor, instant);
      },
    });
    action.do();
  }
};
