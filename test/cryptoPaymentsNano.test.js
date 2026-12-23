const assert = require("node:assert/strict");

const DEPOSIT =
  "nano_3t6k35gi95xu6tergt6p69ck76ogmitsa8mnijtpxm9fkcm736xtoncuohr3";
const SENDER =
  "nano_1111111111111111111111111111111111111111111111111111hifc8npp";
const SEND_HASH =
  "000004B570F61776C7F35DCCD67F2C6FB72316BC6786876E8139B5DEE2905B12";
const OTHER_HASH =
  "B0F56C4DE358F1A51AAE32937FDA2811F0E2A65FF17636C2EE9007B1E9838C1C";
// 4.545455 XNO plus 0.000123 XNO of dust, in raw (1 XNO = 10^30 raw).
const PAID_RAW = "4545578000000000000000000000000";

// Nano invoices are matched on the deposit account's receivable sends and on
// the receive blocks that pocketed them, keyed by the sender's send block.
describe("Nano crypto invoices", function () {
  const previous = new Map();
  const environment = new Map();
  let cryptoPayments, rpcCalls, receivable, history, credited, created;

  function replace(relative, exports) {
    const filename = require.resolve(relative);
    if (!previous.has(filename))
      previous.set(filename, require.cache[filename]);
    require.cache[filename] = { id: filename, filename, loaded: true, exports };
  }

  function query(result) {
    const chain = {
      select: () => chain,
      lean: () => chain,
      exec: async () => result,
    };
    return chain;
  }

  function invoice(expectedAmountRaw) {
    return {
      _id: "invoice-db-id",
      invoiceId: "inv1",
      userId: "user1",
      chain: "nano",
      asset: "XNO",
      coins: 5,
      expectedAmountRaw,
      status: "pending",
      expiresAt: new Date(Date.now() + 60_000),
    };
  }

  function setEnv(name, value) {
    if (!environment.has(name)) environment.set(name, process.env[name]);
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }

  before(function () {
    setEnv("NANO_DEPOSIT_ADDRESS", DEPOSIT);
    setEnv("NANO_RPC_URL", "https://nano.test/rpc");
    setEnv("ALCHEMY_API_KEY", undefined);
    replace("axios", {
      async post(url, body) {
        rpcCalls.push([url, body]);
        if (body.action === "receivable") return { data: { blocks: receivable } };
        if (body.action === "account_history")
          return { data: { account: DEPOSIT, history } };
        throw new Error(`unexpected RPC ${body.action}`);
      },
      async get(url, config) {
        assert.equal(url, "https://api.coingecko.com/api/v3/simple/price");
        assert.equal(config.params.ids, "nano");
        return { data: { nano: { usd: 1.1 } } };
      },
    });
    replace("../db/models", {
      CryptoInvoice: {
        updateOne(filter, update) {
          credited = update.$set;
          return query({ modifiedCount: 1 });
        },
        findOne: () => query(null),
        countDocuments: async () => 0,
        async create(doc) {
          created = doc;
          return doc;
        },
      },
      User: { updateOne: () => query({}), findOne: () => query(null) },
      Group: { findOne: () => query(null) },
      InGroup: { findOne: () => query(null) },
    });
    replace("../modules/redis", {
      async cacheUserInfo() {},
      async cacheUserPermissions() {},
    });
    replace("../modules/logging", () => ({
      error() {},
      warn() {},
      info() {},
    }));
  });

  beforeEach(function () {
    const filename = require.resolve("../modules/cryptoPayments");
    if (!previous.has(filename))
      previous.set(filename, require.cache[filename]);
    delete require.cache[filename];
    cryptoPayments = require("../modules/cryptoPayments");
    rpcCalls = [];
    receivable = "";
    history = "";
    credited = null;
    created = null;
  });

  after(function () {
    for (const [filename, saved] of [...previous.entries()].reverse()) {
      if (saved) require.cache[filename] = saved;
      else delete require.cache[filename];
    }
    for (const [name, value] of environment) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  });

  it("offers XNO on Nano without an Alchemy key once a deposit address is set", function () {
    const row = cryptoPayments
      .getPublicOptions()
      .assets.find((asset) => asset.id === "nano:XNO");
    assert.equal(row.enabled, true);
    assert.equal(row.chainLabel, "Nano");
  });

  it("keeps Nano disabled without a valid deposit address", function () {
    setEnv("NANO_DEPOSIT_ADDRESS", "nano_not-an-address");
    try {
      const row = cryptoPayments
        .getPublicOptions()
        .assets.find((asset) => asset.id === "nano:XNO");
      assert.equal(row.enabled, false);
    } finally {
      process.env.NANO_DEPOSIT_ADDRESS = DEPOSIT;
    }
  });

  it("prices an invoice in whole micro-XNO with a raw payment URI", async function () {
    const doc = await cryptoPayments.createInvoice({
      userId: "user1",
      usdAmount: 5,
      chain: "nano",
      assetId: "XNO",
    });
    // $5 at $1.10 = 4.545455 XNO, plus 0.000001-0.009999 XNO of dust.
    const raw = BigInt(created.expectedAmountRaw);
    assert.equal(raw % 10n ** 24n, 0n);
    const micro = raw / 10n ** 24n;
    assert.ok(micro > 4545455n && micro < 4545455n + 10000n);
    assert.equal(created.depositAddress, DEPOSIT);
    assert.match(created.expectedAmount, /^4\.5\d{0,5}[1-9]$/);
    assert.equal(
      created.payUri,
      `nano:${DEPOSIT}?amount=${created.expectedAmountRaw}`
    );
    assert.equal(doc.chain, "nano");
  });

  it("credits a send that is still receivable, by its send block hash", async function () {
    receivable = {
      [OTHER_HASH]: { amount: "1000000000000000000000000000000", source: SENDER },
      [SEND_HASH.toLowerCase()]: { amount: PAID_RAW, source: SENDER },
    };
    const doc = await cryptoPayments.checkInvoice(invoice(PAID_RAW));
    assert.equal(doc.status, "completed");
    assert.equal(doc.txSignature, SEND_HASH);
    assert.equal(credited.txSignature, SEND_HASH);
    assert.equal(rpcCalls[0][0], "https://nano.test/rpc");
    assert.equal(rpcCalls[0][1].account, DEPOSIT);
  });

  it("credits a payment already pocketed, using the receive block's link", async function () {
    history = [
      {
        type: "state",
        subtype: "send",
        link: OTHER_HASH,
        amount: PAID_RAW,
        confirmed: "true",
      },
      {
        type: "state",
        subtype: "receive",
        link: SEND_HASH,
        hash: OTHER_HASH,
        account: SENDER,
        amount: PAID_RAW,
        confirmed: "true",
      },
    ];
    const doc = await cryptoPayments.checkInvoice(invoice(PAID_RAW));
    assert.equal(doc.status, "completed");
    assert.equal(doc.txSignature, SEND_HASH);
  });

  it("leaves the invoice pending for a different amount or an unconfirmed receive", async function () {
    receivable = { [OTHER_HASH]: { amount: "4545577000000000000000000000000" } };
    history = [
      {
        type: "state",
        subtype: "receive",
        link: SEND_HASH,
        amount: PAID_RAW,
        confirmed: "false",
      },
    ];
    const doc = await cryptoPayments.checkInvoice(invoice(PAID_RAW));
    assert.equal(doc.status, "pending");
    assert.equal(credited, null);
  });
});
