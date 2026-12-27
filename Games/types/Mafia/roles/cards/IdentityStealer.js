const Card = require("../../Card");
const {
  PRIORITY_IDENTITY_STEALER,
  PRIORITY_IDENTITY_STEALER_BLOCK,
} = require("../../const/Priority");

module.exports = class IdentityStealer extends Card {
  constructor(role) {
    super(role);

    this.meetings = {
      "Steal Identity": {
        actionName: "Disguise as Target?",
        states: ["Night"],
        flags: ["voting"],
        inputType: "boolean",
        action: {
          labels: ["stealIdentity"],
          priority: PRIORITY_IDENTITY_STEALER,
          run: function () {
            if (this.target == "No") return;

            for (const action of this.game.actions[0]) {
              if (
                action.hasLabels(["kill", "mafia"]) &&
                action.target?.alive &&
                !action.disguiser &&
                action.target !== this.actor &&
                action.dominates(action.target, false)
              ) {
                action.disguiser = this.actor;
                // Visits refer to the selected seat, but the victim moves to ours.
                action.visitTarget = action.target;
                stealIdentity(this.actor, action.target);
                action.target = this.actor;
                break;
              }
            }
          },
        },
      },
    };

    this.passiveActions = [
      {
        ability: ["OnlyWhenAlive"],
        // The role can occupy a different seat on subsequent nights.
        get actor() {
          return role.player;
        },
        state: "Night",
        game: role.game,
        role: role,
        priority: PRIORITY_IDENTITY_STEALER_BLOCK,
        run: function () {
          var stealing = false;
          var killing = false;

          for (let action of this.game.actions[0]) {
            if (
              action.actor === this.actor &&
              action.hasLabel("stealIdentity") &&
              action.target === "Yes"
            )
              stealing = true;
            else if (action.hasLabels(["kill", "mafia"])) killing = true;
          }

          if (stealing && killing)
            for (let action of this.game.actions[0])
              if (
                action.target === this.actor &&
                !action.hasLabel("investigate") &&
                !action.hasLabel("save")
              )
                action.cancel(true);
        },
      },
    ];
  }
};

function stealIdentity(disguiser, target) {
  const game = disguiser.game;
  if (!game.swaps) game.swaps = [];

  target.queueAlert(":anon: Someone has stolen your identity!");
  game.swaps.unshift([disguiser, target]);

  // Reports resolve after the kill, but describe the identities selected at night.
  const appearance = disguiser.getAppearance("investigate");
  const targetAppearance = target.getAppearance("investigate");
  disguiser.swapIdentity(target);
  // swapIdentity moves existing alerts. Pending reports still address the
  // victim's old seat, either directly or through a shared meeting.
  for (const action of game.actions[0]) {
    if (action.actors.includes(target) || action.meeting?.hasJoined(target)) {
      action.reportRecipients ??= new Map();
      action.reportRecipients.set(target, disguiser);
    }
  }

  disguiser.setTempAppearance("investigate", appearance);
  target.setTempAppearance("investigate", targetAppearance);

  // Doctor protection follows the player, including against Bomb retaliation.
  [disguiser.tempImmunity, target.tempImmunity] = [
    target.tempImmunity,
    disguiser.tempImmunity,
  ];
  [disguiser.docImmunity, target.docImmunity] = [
    target.docImmunity,
    disguiser.docImmunity,
  ];
}
