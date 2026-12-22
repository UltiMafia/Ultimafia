const Player = require("../../core/Player");

module.exports = class BouncePlayer extends Player {
  constructor(user, game, isBot) {
    super(user, game, isBot);
  }

  socketListeners() {
    super.socketListeners();

    this.socket.on("bounceInput", (payload) => {
      try {
        this.game.setPlayerInput(this, payload);
      } catch (e) {
        this.handleError(e);
      }
    });

    this.socket.on("bounceSetMap", (payload) => {
      try {
        this.game.setLobbyMap(this, payload);
      } catch (e) {
        this.handleError(e);
      }
    });
  }
};
