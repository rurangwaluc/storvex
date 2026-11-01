"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
  resolveMarketplaceCommissionPolicy,
} = require(
  "../src/modules/marketplace/marketplaceCommissionPolicyResolver"
);

const effectiveAt = new Date("2026-11-01T12:00:00Z");

function policy(overrides = {}) {
  return {
    id: "policy-1",
    tenantId: "seller-a",
    version: 1,
    status: "APPROVED",
    countryCode: "RW",
    currency: "RWF",
    commissionBase: "ITEM_SUBTOTAL",
    rateBps: 250,
    effectiveFrom: new Date("2026-11-01T00:00:00Z"),
    approvedAt: new Date("2026-10-30T00:00:00Z"),
    approvedByPlatformUserId: "admin-1",
    ...overrides,
  };
}

function fixture(policies = [policy()]) {
  const calls = [];

  return {
    calls,
    tx: {
      marketplaceCommissionPolicy: {
        async findMany(args) {
          calls.push(args);
          return policies;
        },
      },
    },
  };
}

async function denied(input, code) {
  await assert.rejects(
    resolveMarketplaceCommissionPolicy(input),
    error => error?.code === code
  );
}

test("requires transaction capability", async () => {
  await denied(
    { tenantId: "seller-a", effectiveAt },
    "MARKETPLACE_COMMISSION_POLICY_TRANSACTION_REQUIRED"
  );
});

test("rejects invalid tenant identifiers", async () => {
  const { tx } = fixture();

  for (const tenantId of [null, 123, "seller a", ""]) {
    await denied(
      { tx, tenantId, effectiveAt },
      "MARKETPLACE_COMMISSION_POLICY_TENANT_INVALID"
    );
  }
});

test("rejects invalid effective timestamp", async () => {
  const { tx } = fixture();

  await denied(
    { tx, tenantId: "seller-a", effectiveAt: "tomorrow" },
    "MARKETPLACE_COMMISSION_POLICY_TIME_INVALID"
  );
});

test("queries approved tenant policy only", async () => {
  const { tx, calls } = fixture();

  const result = await resolveMarketplaceCommissionPolicy({
    tx, tenantId: "seller-a", effectiveAt,
  });

  assert.deepEqual(calls[0].where, {
    tenantId: "seller-a",
    status: "APPROVED",
    countryCode: "RW",
    currency: "RWF",
    commissionBase: "ITEM_SUBTOTAL",
    effectiveFrom: { lte: effectiveAt },
  });

  assert.equal(calls[0].take, 2);
  assert.equal(result.rateBps, 250);
  assert.equal(result.policyApproved, true);
  assert.equal(result.postingAuthorized, false);
  assert.ok(Object.isFrozen(result));
});

test("no approved policy means no commission", async () => {
  await denied(
    {
      tx: fixture([]).tx,
      tenantId: "seller-a",
      effectiveAt,
    },
    "MARKETPLACE_COMMISSION_POLICY_NOT_APPROVED"
  );
});

test("draft and cross-tenant records are rejected", async () => {
  for (const change of [
    { status: "DRAFT" },
    { tenantId: "seller-b" },
  ]) {
    await denied(
      {
        tx: fixture([policy(change)]).tx,
        tenantId: "seller-a",
        effectiveAt,
      },
      "MARKETPLACE_COMMISSION_POLICY_RECORD_INVALID"
    );
  }
});

test("missing or invalid approver is rejected", async () => {
  for (const approvedByPlatformUserId of [
    null, undefined, 123, {}, "", "invalid account",
  ]) {
    await denied(
      {
        tx: fixture([
          policy({ approvedByPlatformUserId }),
        ]).tx,
        tenantId: "seller-a",
        effectiveAt,
      },
      "MARKETPLACE_COMMISSION_POLICY_RECORD_INVALID"
    );
  }
});

test("future policy and invalid rates are rejected", async () => {
  for (const change of [
    { effectiveFrom: new Date("2026-12-01T00:00:00Z") },
    { rateBps: 10001 },
    { rateBps: -1 },
    { rateBps: 1.5 },
  ]) {
    await denied(
      {
        tx: fixture([policy(change)]).tx,
        tenantId: "seller-a",
        effectiveAt,
      },
      "MARKETPLACE_COMMISSION_POLICY_RECORD_INVALID"
    );
  }
});

test("invalid approval timestamps are rejected", async () => {
  for (const change of [
    { approvedAt: null },
    { approvedAt: "2026-10-30" },
    { approvedAt: new Date("2026-11-02T00:00:00Z") },
  ]) {
    await denied(
      {
        tx: fixture([policy(change)]).tx,
        tenantId: "seller-a",
        effectiveAt,
      },
      "MARKETPLACE_COMMISSION_POLICY_RECORD_INVALID"
    );
  }
});

test("same effective date conflict is rejected", async () => {
  await denied(
    {
      tx: fixture([
        policy({ id: "policy-2", version: 2 }),
        policy(),
      ]).tx,
      tenantId: "seller-a",
      effectiveAt,
    },
    "MARKETPLACE_COMMISSION_POLICY_EFFECTIVE_DATE_CONFLICT"
  );
});

test("replacement policy preserves historical rate", async () => {
  const oldPolicy = policy({
    id: "policy-1",
    version: 1,
    rateBps: 250,
    effectiveFrom: new Date("2026-11-01T00:00:00Z"),
  });

  const replacement = policy({
    id: "policy-2",
    version: 2,
    rateBps: 300,
    effectiveFrom: new Date("2026-12-01T00:00:00Z"),
  });

  const historical = fixture([oldPolicy]);
  const before = await resolveMarketplaceCommissionPolicy({
    tx: historical.tx,
    tenantId: "seller-a",
    effectiveAt: new Date("2026-11-15T12:00:00Z"),
  });

  assert.equal(before.policyId, "policy-1");
  assert.equal(before.rateBps, 250);

  const current = fixture([replacement, oldPolicy]);
  const after = await resolveMarketplaceCommissionPolicy({
    tx: current.tx,
    tenantId: "seller-a",
    effectiveAt: new Date("2026-12-15T12:00:00Z"),
  });

  assert.equal(after.policyId, "policy-2");
  assert.equal(after.version, 2);
  assert.equal(after.rateBps, 300);
  assert.equal(after.postingAuthorized, false);
});

test("database read errors fail closed", async () => {
  const tx = {
    marketplaceCommissionPolicy: {
      async findMany() {
        throw new Error("DB_UNAVAILABLE");
      },
    },
  };

  await denied(
    { tx, tenantId: "seller-a", effectiveAt },
    "MARKETPLACE_COMMISSION_POLICY_READ_FAILED"
  );
});
