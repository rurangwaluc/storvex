"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
  inspectMarketplaceFinancialTransaction,
} = require("../src/modules/marketplace/marketplaceFinancialTransactionAuthorization");

const owner = Object.freeze({
  accountId: "account-a",
  membershipId: "membership-a",
  tenantId: "tenant-a",
});

const sessionToken = "a".repeat(64);
const checkedAt = new Date("2026-10-29T12:00:00Z");

function fixture(overrides = {}) {
  const record = {
    accountId: owner.accountId,
    accountStatus: "ACTIVE",
    emailVerifiedAt: new Date("2026-10-01T00:00:00Z"),
    sessionId: "session-a",
    isRevoked: false,
    expiresAt: new Date("2026-10-29T15:00:00Z"),
    membershipId: owner.membershipId,
    membershipStatus: "ACTIVE",
    role: "OWNER",
    tenantId: owner.tenantId,
    tenantStatus: "ACTIVE",
    ...overrides,
  };
  let calls = 0;
  let sql = "";
  let values = [];

  return {
    tx: {
      async $queryRaw(strings, ...params) {
        calls++;
        sql = strings.join("?");
        values = params;
        return [record];
      },
    },
    inspect(extra = {}) {
      return inspectMarketplaceFinancialTransaction({
        tx: this.tx,
        owner,
        sessionToken,
        now: () => checkedAt,
        ...extra,
      });
    },
    evidence() {
      return { calls, sql, values };
    },
  };
}

function denied(promise) {
  return assert.rejects(
    promise,
    { code: "MARKETPLACE_FINANCIAL_TRANSACTION_DENIED" }
  );
}

test("locks and inspects valid Owner evidence", async () => {
  const f = fixture();
  const result = await f.inspect();

  assert.equal(result.transactionInspectionPassed, true);
  assert.equal(result.reviewOnly, true);
  assert.equal(result.financialOperationsEnabled, false);
  assert.equal(result.settlementChangesEnabled, false);
  assert.equal(result.splitCheckoutEnabled, false);
  assert.equal(result.payoutEnabled, false);
  assert.equal(Object.isFrozen(result), true);
  assert.equal(f.evidence().calls, 1);
  assert.match(f.evidence().sql, /FOR UPDATE OF a, s, m, t/);
  assert.match(f.evidence().sql, /"tokenId"/);
  assert.equal(f.evidence().values.includes(sessionToken), false);
  assert.equal(f.evidence().values.length, 4);
});

test("rejects untrusted or missing dependencies", async () => {
  const f = fixture();

  await denied(f.inspect({ owner: null }));
  await denied(f.inspect({ tx: null }));
  await denied(f.inspect({ sessionToken: "bad" }));
  // A well-formed but mismatched tenant is rejected after
  // checking the authoritative database record.
  await denied(f.inspect({
    owner: { ...owner, tenantId: "tenant-b" },
  }));

  assert.equal(f.evidence().calls, 1);
});

test("denies revoked or expired sessions", async () => {
  await denied(fixture({ isRevoked: true }).inspect());
  await denied(fixture({ expiresAt: checkedAt }).inspect());
  await denied(fixture({ sessionId: null }).inspect());
});

test("denies ineligible account or business", async () => {
  await denied(fixture({ accountStatus: "SUSPENDED" }).inspect());
  await denied(fixture({ emailVerifiedAt: null }).inspect());
  await denied(fixture({ tenantStatus: "SUSPENDED" }).inspect());
});

test("denies inactive and non-Owner membership", async () => {
  await denied(fixture({ membershipStatus: "REVOKED" }).inspect());
  await denied(fixture({ membershipStatus: "SUSPENDED" }).inspect());
  await denied(fixture({ role: "MANAGER" }).inspect());
  await denied(fixture({ role: "PLATFORM_ADMIN" }).inspect());
});

test("denies mismatched database identities", async () => {
  await denied(fixture({ accountId: "account-b" }).inspect());
  await denied(fixture({ membershipId: "membership-b" }).inspect());
  await denied(fixture({ tenantId: "tenant-b" }).inspect());
});

test("fails closed on missing rows or database errors", async () => {
  const f = fixture();

  await denied(f.inspect({
    tx: { $queryRaw: async () => [] },
  }));

  await denied(f.inspect({
    tx: { $queryRaw: async () => {
      throw new Error("database unavailable");
    } },
  }));
});

test("does not accept an invalid verification clock", async () => {
  await denied(fixture().inspect({
    now: () => new Date("invalid"),
  }));
});
