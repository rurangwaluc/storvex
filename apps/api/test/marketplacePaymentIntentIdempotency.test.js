"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
  assessPaymentIntentIdempotency,
} = require(
  "../src/modules/marketplace/marketplacePaymentIntentIdempotency"
);

const requested = Object.freeze({
  tenantId: "tenant-1",
  requestId: "request-1",
  idempotencyKey: "key-1",
  countryCode: "RW",
  currency: "RWF",
  amount: 10000n,
});

test("new payment requires protected creation", () => {
  const result = assessPaymentIntentIdempotency({
    requested,
    existing: null,
  });

  assert.equal(result.decision, "CREATE_REQUIRED");
  assert.equal(result.paymentVerified, false);
  assert.equal(result.financialPostingAuthorized, false);
});

test("identical retry reuses existing intent", () => {
  const result = assessPaymentIntentIdempotency({
    requested,
    existing: { ...requested, id: "intent-1" },
  });

  assert.equal(result.decision, "REUSE_EXISTING");
  assert.equal(result.intentId, "intent-1");
  assert.equal(result.paymentVerified, false);
});

test("changed payment details are rejected", () => {
  const changes = {
    tenantId: "tenant-2",
    requestId: "request-2",
    idempotencyKey: "key-2",
    countryCode: "UG",
    currency: "UGX",
    amount: 20000n,
  };

  for (const [field, value] of Object.entries(changes)) {
    assert.throws(
      () => assessPaymentIntentIdempotency({
        requested,
        existing: {
          ...requested,
          id: "intent-1",
          [field]: value,
        },
      }),
      { code: "MARKETPLACE_PAYMENT_IDEMPOTENCY_CONFLICT" }
    );
  }
});

test("invalid monetary values fail closed", () => {
  for (const amount of [0n, -1n, 10000, "10000", null]) {
    assert.throws(
      () => assessPaymentIntentIdempotency({
        requested: { ...requested, amount },
      })
    );
  }
});

test("existing intent must have valid identity", () => {
  assert.throws(
    () => assessPaymentIntentIdempotency({
      requested,
      existing: { ...requested },
    }),
    {
      code: "MARKETPLACE_PAYMENT_IDEMPOTENCY_EXISTING_INVALID",
    }
  );
});


function fakePaymentIntentTx(initial = null) {
  let stored = initial;
  let insertCount = 0;

  const tx = {
    marketplacePaymentIntent: {
      async createMany({ data, skipDuplicates }) {
        assert.equal(skipDuplicates, true);
        assert.equal(data.length, 1);

        if (stored !== null) {
          return { count: 0 };
        }

        stored = { ...data[0] };
        insertCount++;
        return { count: 1 };
      },

      async findUnique({ where }) {
        assert.ok(where.tenantId_idempotencyKey);
        return stored;
      },
    },
  };

  return {
    tx,
    get insertCount() {
      return insertCount;
    },
  };
}

test("create-or-reuse creates exactly once", async () => {
  const {
    createOrReusePaymentIntent,
  } = require(
    "../src/modules/marketplace/marketplacePaymentIntentIdempotency"
  );

  const database = fakePaymentIntentTx();

  const result = await createOrReusePaymentIntent({
    tx: database.tx,
    requested,
    intentId: "intent-new",
  });

  assert.equal(result.decision, "CREATED");
  assert.equal(result.intentId, "intent-new");
  assert.equal(result.paymentVerified, false);
  assert.equal(result.financialPostingAuthorized, false);
  assert.equal(database.insertCount, 1);

  const retry = await createOrReusePaymentIntent({
    tx: database.tx,
    requested,
    intentId: "intent-retry",
  });

  assert.equal(retry.decision, "REUSED");
  assert.equal(retry.intentId, "intent-new");
  assert.equal(database.insertCount, 1);
});

test("conflicting retry details are denied", async () => {
  const {
    createOrReusePaymentIntent,
  } = require(
    "../src/modules/marketplace/marketplacePaymentIntentIdempotency"
  );

  const database = fakePaymentIntentTx({
    ...requested,
    id: "existing-intent",
    amount: 20000n,
  });

  await assert.rejects(
    createOrReusePaymentIntent({
      tx: database.tx,
      requested,
      intentId: "another-intent",
    }),
    {
      code: "MARKETPLACE_PAYMENT_IDEMPOTENCY_CONFLICT",
    }
  );
});

test("missing protected transaction is denied", async () => {
  const {
    createOrReusePaymentIntent,
  } = require(
    "../src/modules/marketplace/marketplacePaymentIntentIdempotency"
  );

  await assert.rejects(
    createOrReusePaymentIntent({
      tx: {},
      requested,
      intentId: "intent-new",
    }),
    {
      code: "MARKETPLACE_PAYMENT_IDEMPOTENCY_TRANSACTION_REQUIRED",
    }
  );
});

test("invalid database result is denied", async () => {
  const {
    createOrReusePaymentIntent,
  } = require(
    "../src/modules/marketplace/marketplacePaymentIntentIdempotency"
  );

  const database = fakePaymentIntentTx();

  database.tx.marketplacePaymentIntent.createMany =
    async () => ({ count: 2 });

  await assert.rejects(
    createOrReusePaymentIntent({
      tx: database.tx,
      requested,
      intentId: "intent-new",
    }),
    {
      code: "MARKETPLACE_PAYMENT_IDEMPOTENCY_RESULT_INVALID",
    }
  );
});


test("database creation failure cannot report payment success", async () => {
  const {
    createOrReusePaymentIntent,
  } = require(
    "../src/modules/marketplace/marketplacePaymentIntentIdempotency"
  );

  const database = fakePaymentIntentTx();

  database.tx.marketplacePaymentIntent.createMany =
    async () => {
      const error = new Error("Database unavailable");
      error.code = "P1001";
      throw error;
    };

  await assert.rejects(
    createOrReusePaymentIntent({
      tx: database.tx,
      requested,
      intentId: "intent-failed",
    }),
    { code: "P1001" }
  );
});

test("missing inserted payment intent fails closed", async () => {
  const {
    createOrReusePaymentIntent,
  } = require(
    "../src/modules/marketplace/marketplacePaymentIntentIdempotency"
  );

  const database = fakePaymentIntentTx();

  database.tx.marketplacePaymentIntent.createMany =
    async () => ({ count: 1 });

  database.tx.marketplacePaymentIntent.findUnique =
    async () => null;

  await assert.rejects(
    createOrReusePaymentIntent({
      tx: database.tx,
      requested,
      intentId: "intent-missing",
    }),
    {
      code: "MARKETPLACE_PAYMENT_IDEMPOTENCY_RESULT_INVALID",
    }
  );
});

test("unexpected inserted identity fails closed", async () => {
  const {
    createOrReusePaymentIntent,
  } = require(
    "../src/modules/marketplace/marketplacePaymentIntentIdempotency"
  );

  const database = fakePaymentIntentTx();

  database.tx.marketplacePaymentIntent.createMany =
    async () => ({ count: 1 });

  database.tx.marketplacePaymentIntent.findUnique =
    async () => ({
      ...requested,
      id: "different-intent",
    });

  await assert.rejects(
    createOrReusePaymentIntent({
      tx: database.tx,
      requested,
      intentId: "new-intent",
    }),
    {
      code: "MARKETPLACE_PAYMENT_IDEMPOTENCY_RESULT_INVALID",
    }
  );
});

test("reused intent cannot imply financial authorization", async () => {
  const {
    createOrReusePaymentIntent,
  } = require(
    "../src/modules/marketplace/marketplacePaymentIntentIdempotency"
  );

  const database = fakePaymentIntentTx({
    ...requested,
    id: "existing-intent",
    status: "PAID",
  });

  const result = await createOrReusePaymentIntent({
    tx: database.tx,
    requested,
    intentId: "retry-intent",
  });

  assert.equal(result.decision, "REUSED");
  assert.equal(result.paymentVerified, false);
  assert.equal(result.financialPostingAuthorized, false);
  assert.equal(result.intentId, "existing-intent");
});
