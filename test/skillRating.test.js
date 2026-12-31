const chai = require("chai");
const should = chai.should();
const {
  DEFAULT_MU,
  DEFAULT_SIGMA,
  MIN_RATED_GAMES,
  RANK_SIGMA_MULTIPLIER,
  AspectSkillRating,
  FactionPrior,
  aspectSkillTwoTeams,
  expectedScoreTwoTeams,
  buildContest,
  buildObservations,
  priorIncrementsForObservations,
  predictTeams,
  rateTeams,
  decaySkillRating,
  getEffectiveSkillRating,
  computeStandings,
  conservativeRankOf,
  getTier,
} = require("../modules/skillRating");

const CONFIG = { beta: 18, dynamicsFactor: 0.02 };

function makeGame(overrides = {}) {
  return {
    id: "game1",
    type: "Mafia",
    ranked: true,
    startTime: 1000,
    endTime: 2000,
    setupId: "setup1",
    playerIdMap: JSON.stringify({ u1: "p1", u2: "p2", u3: "p3", u4: "p4" }),
    playerAlignmentMap: JSON.stringify({
      u1: "Mafia",
      u2: "Mafia",
      u3: "Village",
      u4: "Village",
    }),
    winners: ["p1", "p2"],
    players: ["p1", "p2", "p3", "p4"],
    ...overrides,
  };
}

describe("modules/skillRating", function () {
  describe("AspectSkillRating", function () {
    it("should initialize with default parameters", function () {
      const rating = new AspectSkillRating();
      rating.rating.should.equal(25.0);
      rating.uncertainty.should.equal(25.0 / 3.0);
    });

    it("should compute the ranking score at 0.5 sigma below mu", function () {
      const rating = new AspectSkillRating(25.0, 8.333333333333334);
      rating.getRank().should.be.closeTo(20.833333, 0.0001);
      RANK_SIGMA_MULTIPLIER.should.equal(0.5);
    });
  });

  describe("decaySkillRating", function () {
    it("leaves ratings unchanged within the inactivity grace period", function () {
      const decayed = decaySkillRating(35, 5, 29 * 24 * 3600 * 1000);
      decayed.mu.should.equal(35);
      decayed.sigma.should.equal(5);
    });

    it("mean-reverts mu and regrows sigma after the grace period", function () {
      const day = 24 * 3600 * 1000;
      // 30 grace + 90 half-life days => mu edge halves, sigma gap halves.
      const decayed = decaySkillRating(35, 5, 120 * day);
      decayed.mu.should.be.closeTo(30, 0.001);
      const expectedSigma = Math.sqrt(
        DEFAULT_SIGMA * DEFAULT_SIGMA -
          (DEFAULT_SIGMA * DEFAULT_SIGMA - 25) * 0.5
      );
      decayed.sigma.should.be.closeTo(expectedSigma, 0.001);
    });

    it("is exposed through getEffectiveSkillRating using lastRatedAt", function () {
      const now = 1_800_000_000_000;
      const day = 24 * 3600 * 1000;
      const effective = getEffectiveSkillRating(
        { mu: 35, sigma: 5, gamesPlayed: 100, lastRatedAt: now - 120 * day },
        now
      );
      effective.mu.should.be.closeTo(30, 0.001);
      effective.conservativeRank.should.be.closeTo(
        conservativeRankOf(effective.mu, effective.sigma),
        0.0001
      );
    });
  });

  describe("expectedScoreTwoTeams / aspectSkillTwoTeams", function () {
    it("should return 0.5 probability for equal teams", function () {
      const team1 = [new AspectSkillRating(25.0, 8.333333333333334)];
      const team2 = [new AspectSkillRating(25.0, 8.333333333333334)];
      const [prob1, prob2] = expectedScoreTwoTeams(team1, team2, {
        beta: 18,
        dynamicsFactor: 0.02,
      });
      prob1.should.be.closeTo(0.5, 0.0001);
      prob2.should.be.closeTo(0.5, 0.0001);
    });

    it("should give higher win probability to stronger team", function () {
      const team1 = [new AspectSkillRating(30.0, 5.0)];
      const team2 = [new AspectSkillRating(20.0, 5.0)];
      const [prob1, prob2] = expectedScoreTwoTeams(team1, team2, CONFIG);
      prob1.should.be.above(0.5);
      prob2.should.be.below(0.5);
      (prob1 + prob2).should.be.closeTo(1.0, 0.0001);
    });

    it("should shift ratings appropriately on outcome", function () {
      const winners = [new AspectSkillRating(25.0, 8.333333333333334)];
      const losers = [new AspectSkillRating(25.0, 8.333333333333334)];
      const [newWinners, newLosers] = aspectSkillTwoTeams(winners, losers, CONFIG);

      newWinners[0].rating.should.be.above(25.0);
      newWinners[0].uncertainty.should.be.below(25.0 / 3.0);
      newLosers[0].rating.should.be.below(25.0);
      newLosers[0].uncertainty.should.be.below(25.0 / 3.0);
    });

    it("should return empty arrays unchanged", function () {
      const [newWinners, newLosers] = aspectSkillTwoTeams([], [], CONFIG);
      newWinners.length.should.equal(0);
      newLosers.length.should.equal(0);
    });
  });

  describe("buildContest", function () {
    it("partitions players by alignment rather than by winner flag", function () {
      const contest = buildContest(makeGame());
      should.exist(contest);
      contest.setupId.should.equal("setup1");
      contest.factions.should.deep.equal(["Mafia", "Village"]);
      contest.members.should.deep.equal([
        ["u1", "u2"],
        ["u3", "u4"],
      ]);
      contest.won.should.deep.equal([true, false]);
    });

    it("supports multiple winning factions", function () {
      const contest = buildContest(
        makeGame({
          playerIdMap: JSON.stringify({
            u1: "p1",
            u2: "p2",
            u3: "p3",
            u4: "p4",
            u5: "p5",
          }),
          playerAlignmentMap: JSON.stringify({
            u1: "Mafia",
            u2: "Village",
            u3: "Village",
            u4: "Independent",
            u5: "Independent",
          }),
          winners: ["p1", "p4", "p5"],
        })
      );
      should.exist(contest);
      contest.factions.should.deep.equal(["Mafia", "Village", "Independent"]);
      contest.won.should.deep.equal([true, false, true]);
    });

    it("rejects a split faction result", function () {
      // Both Mafia members are aligned Mafia, but only one won.
      const contest = buildContest(makeGame({ winners: ["p1", "p3"] }));
      should.equal(contest, null);
    });

    it("rejects games with no winners, all winners, missing alignment, bots or wrong flags", function () {
      should.equal(buildContest(makeGame({ winners: [] })), null);
      should.equal(buildContest(makeGame({ winners: ["p1", "p2", "p3", "p4"] })), null);
      should.equal(buildContest(makeGame({ playerAlignmentMap: "{}" })), null);
      should.equal(buildContest(makeGame({ hadBots: true })), null);
      should.equal(buildContest(makeGame({ broken: true })), null);
      should.equal(buildContest(makeGame({ skillRefunded: true })), null);
      should.equal(buildContest(makeGame({ ranked: false, competitive: false })), null);
      should.equal(buildContest(makeGame({ type: "Jotto" })), null);
    });
  });

  describe("FactionPrior", function () {
    const matchup = {
      setupId: "classic",
      factionA: "Mafia",
      factionB: "Village",
      sizeA: 2,
      sizeB: 5,
    };

    it("starts neutral and becomes complementary after observations", function () {
      const prior = new FactionPrior();
      prior.probability("classic", "Mafia", "Village", 2, 5).should.be.closeTo(0.5, 1e-9);
      for (let i = 0; i < 20; i += 1) {
        prior.observe("classic", "Mafia", "Village", 2, 5, true);
      }
      const prob = prior.probability("classic", "Mafia", "Village", 2, 5);
      prob.should.be.above(0.5);
      prior
        .probability("classic", "Village", "Mafia", 5, 2)
        .should.be.closeTo(1 - prob, 1e-12);
      prior.logit("classic", "Mafia", "Village", 2, 5).should.be.above(0);
    });

    it("round-trips through stored rows", function () {
      const prior = new FactionPrior();
      prior.observe("classic", "Mafia", "Village", 2, 5, true);
      const restored = new FactionPrior(prior.rows());
      restored
        .probability("classic", "Mafia", "Village", 2, 5)
        .should.be.closeTo(prior.probability("classic", "Mafia", "Village", 2, 5), 1e-12);
    });

    it("uses setup, size and global scopes for observations and increments", function () {
      const contest = buildContest(makeGame());
      const observations = buildObservations(contest);
      observations.should.have.lengthOf(1);
      const increments = priorIncrementsForObservations(observations);
      increments.map((row) => row.scope).sort().should.deep.equal([
        "global",
        "setup",
        "size",
      ]);
      // Canonical ordering: Mafia < Village, and Mafia won.
      const setupRow = increments.find((row) => row.scope === "setup");
      setupRow.factionA.should.equal("Mafia");
      setupRow.factionB.should.equal("Village");
      setupRow.wins.should.equal(1);
      setupRow.games.should.equal(1);
      setupRow.setupId.should.equal("setup1");
      const sizeRow = increments.find((row) => row.scope === "size");
      sizeRow.sizeA.should.equal(2);
      sizeRow.sizeB.should.equal(2);
    });
  });

  describe("team rating and prediction", function () {
    it("gives a prior advantage to the favoured faction and smaller updates", function () {
      const teams = [
        [new AspectSkillRating(), new AspectSkillRating()],
        Array.from({ length: 5 }, () => new AspectSkillRating()),
      ];
      const even = predictTeams(teams, [true, false], () => 0, CONFIG);
      const favoured = predictTeams(teams, [true, false], (a, b) => (a === 0 ? 1 : -1), CONFIG);
      even.should.be.closeTo(0.5, 0.0001);
      favoured.should.be.above(even);

      const updatedNoPrior = rateTeams(teams, [true, false], () => 0, CONFIG);
      const updatedWithPrior = rateTeams(teams, [true, false], (a, b) => (a === 0 ? 1 : -1), CONFIG);
      // Winning as the favoured side is worth less than winning as an underdog.
      updatedWithPrior[0][0].rating.should.be.below(updatedNoPrior[0][0].rating);
      updatedWithPrior[1][0].rating.should.be.above(updatedNoPrior[1][0].rating);
    });

    it("does not mutate the input ratings", function () {
      const original = new AspectSkillRating();
      const teams = [[original], [new AspectSkillRating()]];
      rateTeams(teams, [true, false], () => 0, CONFIG);
      original.rating.should.equal(25);
      original.uncertainty.should.equal(25 / 3);
    });
  });

  describe("computeStandings", function () {
    it("gates on MIN_RATED_GAMES and ranks by mu - 0.5 sigma", function () {
      const users = [
        {
          id: "under",
          skillRating: { mu: 45, sigma: 1, gamesPlayed: MIN_RATED_GAMES - 1 },
        },
        {
          id: "steady",
          skillRating: { mu: 32, sigma: 2, gamesPlayed: MIN_RATED_GAMES },
        },
        {
          id: "risky",
          skillRating: { mu: 31, sigma: 6, gamesPlayed: MIN_RATED_GAMES },
        },
      ];
      const standings = computeStandings(users, 1_800_000_000_000);
      standings.map((entry) => entry.userId).should.deep.equal(["steady", "risky"]);
      standings[0].conservativeRank.should.be.closeTo(31, 1e-9);
      standings[1].conservativeRank.should.be.closeTo(28, 1e-9);
      standings[0].rank.should.equal(1);
      standings[1].rank.should.equal(2);
      standings[0].tier.should.equal("Master");
      standings[1].tier.should.equal("Bronze");
    });

    it("excludes hidden-statistics players from the ranking population", function () {
      const users = [
        {
          id: "hidden",
          settings: { hideStatistics: true },
          skillRating: { mu: 50, sigma: 1, gamesPlayed: MIN_RATED_GAMES },
        },
        {
          id: "visible",
          settings: { hideStatistics: false },
          skillRating: { mu: 30, sigma: 2, gamesPlayed: MIN_RATED_GAMES },
        },
      ];
      const standings = computeStandings(users, 1_800_000_000_000);
      standings.map((entry) => entry.userId).should.deep.equal(["visible"]);
      standings[0].rank.should.equal(1);
      standings[0].tier.should.equal("Master");
    });

    it("gives tied scores the same rank and percentile", function () {
      const users = ["a", "b", "c"].map((id, index) => ({
        id,
        skillRating: {
          mu: index === 0 ? 30 : index === 1 ? 30 : 20,
          sigma: 2,
          gamesPlayed: MIN_RATED_GAMES,
        },
      }));
      const standings = computeStandings(users, 1_800_000_000_000);
      standings[0].rank.should.equal(1);
      standings[1].rank.should.equal(1);
      standings[2].rank.should.equal(3);
      standings[0].tier.should.equal(standings[1].tier);
    });
  });

  describe("getTier", function () {
    it("should return Unranked if no ranks are available", function () {
      getTier(10.0, []).should.equal("Unranked");
    });

    it("should return Unranked if rank is not in sorted ranks", function () {
      getTier(10.0, [1.0, 2.0, 3.0]).should.equal("Unranked");
    });

    it("should assign correct tiers based on percentile distribution", function () {
      const sortedRanks = [];
      for (let i = 0; i < 100; i++) {
        sortedRanks.push(i * 0.25);
      }

      getTier(sortedRanks[99], sortedRanks).should.equal("Master");
      getTier(sortedRanks[98], sortedRanks).should.equal("Master");
      getTier(sortedRanks[97], sortedRanks).should.equal("Diamond");
      getTier(sortedRanks[80], sortedRanks).should.equal("Platinum");
      getTier(sortedRanks[60], sortedRanks).should.equal("Gold");
      getTier(sortedRanks[30], sortedRanks).should.equal("Silver");
      getTier(sortedRanks[5], sortedRanks).should.equal("Bronze");
    });
  });
});
