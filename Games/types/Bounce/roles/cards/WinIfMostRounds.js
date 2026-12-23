const Card = require("../../Card");

module.exports = class WinIfMostRounds extends Card {
  constructor(role) {
    super(role);

    this.winCheck = {
      priority: 0,
      check: function (counts, winners) {
        const game = this.game;
        if (game && game.type === "Bounce" && game.world) {
          const leaders = game.world.getLeaderIds();
          if (leaders.includes(this.player.id)) {
            winners.addPlayer(this.player, this.player.name);
          }
        }
      },
    };
  }
};
