const Player = require("../../core/Player");

module.exports = class BouncePlayer extends Player {
  constructor(user, game, isBot) {
    super(user, game, isBot);
  }

  socketListeners() {
    super.socketListeners();
    const socket = this.socket;
    // A reconnect replaces the socket without replacing the seat.
    this.game.world?.clearInput(this.id);
    socket.on("disconnected", () => {
      if (this.socket === socket) this.game.world?.clearInput(this.id);
    });

    socket.on("bounceInput", (payload) => {
      try {
        if (this.socket === socket) this.game.setPlayerInput(this, payload);
      } catch (e) {
        this.handleError(e);
      }
    });

    socket.on("bounceAim", (angle) => {
      try {
        if (this.socket === socket) this.game.setPlayerAim(this, angle);
      } catch (e) {
        this.handleError(e);
      }
    });

    socket.on("bounceSetMap", async (payload) => {
      try {
        if (this.socket === socket) await this.game.setLobbyMap(this, payload);
      } catch (e) {
        this.handleError(e);
      }
    });
  }
};
