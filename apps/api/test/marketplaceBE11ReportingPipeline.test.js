"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
  readOperationalSnapshot,
  summarizeAlerts,
} = require("../src/modules/marketplace/marketplaceBE11ReportingPipeline");

const owner = {
  id: "owner_a",
  tenantId: "tenant_a",
  tokenId: "token_a",
  sessionId: "session_a",
  role: "OWNER",
  normalizedRole: "OWNER",
  isOwner: true,
  platform: false,
};

function fixture(options = {}) {
  const expiresAt = new Date(Date.now() + 60000);

  const tx = {
    user: {
      findFirst: async () => ({
        id: owner.id,
        tenantId: owner.tenantId,
        role: "OWNER",
        isActive: true,
      }),
    },
    userSession: {
      findFirst: async () => ({
        id: owner.sessionId,
        isRevoked: options.revoked === true,
        expiresAt,
      }),
    },
    tenant: {
      findUnique: async () => ({
        id: owner.tenantId,
        status: "ACTIVE",
      }),
    },
    $queryRaw: async () => {
      if (options.databaseFailure) {
        throw new Error("DATABASE_UNAVAILABLE");
      }

      if (options.revoked) {
        return [{
          userId: owner.id,
          tenantId: owner.tenantId,
          role: "OWNER",
          active: true,
          revoked: true,
          expiresAt,
          tenantStatus: "ACTIVE",
        }];
      }

      if (!tx.locked) {
        tx.locked = true;

        return [{
          userId: owner.id,
          tenantId: owner.tenantId,
          role: "OWNER",
          active: true,
          revoked: false,
          expiresAt,
          tenantStatus: "ACTIVE",
        }];
      }

      return [{
        reservations: 3n,
        manual_reviews: 1n,
        deferred_retries: 2n,
        reconciliation_mismatches: 1n,
        pending_reconciliations: 1n,
        review_jobs: 2n,
        claimed_reviews: 1n,
      }];
    },
  };

  return {
    prisma: {
      $transaction: async (callback) => callback(tx),
    },
    tx,
  };
}

test("authorized owner receives sanitized operational snapshot", async () => {
  const { prisma } = fixture();
  const logs = [];

  const result = await readOperationalSnapshot({
    user: owner,
    prisma,
    log: (entry) => logs.push(entry),
  });

  assert.equal(result.reservations, 3);
  assert.equal(result.deferredRetries, 2);
  assert.equal(result.reconciliationMismatches, 1);
  assert.equal(result.automaticPayoutEnabled, false);
  assert.equal(result.automaticRetryEnabled, false);
  assert.equal(result.alerts.length, 1);
  assert.equal(
    result.alerts[0].code,
    "BE11_RECONCILIATION_MISMATCH"
  );
  assert.equal(logs.length, 1);
  assert.equal(logs[0].code, "BE11_REPORT_READ");
  assert.equal(
    JSON.stringify(logs).includes("tenant_a"),
    false
  );
});

test("revoked session cannot read operational report", async () => {
  const { prisma, tx } = fixture({ revoked: true });

  await assert.rejects(
    readOperationalSnapshot({
      user: owner,
      prisma,
    }),
    /BE11_AUTHORIZATION_DENIED/
  );

  assert.equal(tx.locked, undefined);
});

test("cross-tenant identity is rejected", async () => {
  const { prisma } = fixture();

  await assert.rejects(
    readOperationalSnapshot({
      user: { ...owner, tenantId: "tenant_b" },
      prisma,
    }),
    /BE11_AUTHORIZATION_DENIED/
  );
});

test("database failures prevent reporting", async () => {
  const { prisma } = fixture({
    databaseFailure: true,
  });

  await assert.rejects(
    readOperationalSnapshot({
      user: owner,
      prisma,
    }),
    /DATABASE_UNAVAILABLE/
  );
});

test("alerts never invent overdue or exhausted states", () => {
  const alerts = summarizeAlerts("tenant_a", {
    reconciliationMismatches: 0,
    manualReviews: 5,
    deferredRetries: 3,
  });

  assert.deepEqual(alerts, []);
});

test("invalid counters fail closed", () => {
  assert.throws(() =>
    summarizeAlerts("tenant_a", {
      reconciliationMismatches: -1,
      manualReviews: 0,
      deferredRetries: 0,
    })
  );
});
