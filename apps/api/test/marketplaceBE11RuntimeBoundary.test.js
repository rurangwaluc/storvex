"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const {
  readOperationalSnapshot,
} = require("../src/modules/marketplace/marketplaceBE11ReportingPipeline");

const root = path.join(__dirname, "../src/modules/marketplace");

const route = fs.readFileSync(
  path.join(root, "marketplaceBE11Operational.routes.js"),
  "utf8"
);

const user = {
  id: "owner_a",
  tenantId: "tenant_a",
  tokenId: "token_a",
  sessionId: "session_a",
  role: "OWNER",
  normalizedRole: "OWNER",
  isOwner: true,
  platform: false,
};

function fixture({ revoked = false, role = "OWNER" } = {}) {
  const expiresAt = new Date(Date.now() + 60000);
  let calls = 0;
  let transactionActive = false;

  const tx = {
    user: {
      findFirst: async () => ({
        id: user.id,
        tenantId: user.tenantId,
        role,
        isActive: true,
      }),
    },
    userSession: {
      findFirst: async () => ({
        id: user.sessionId,
        isRevoked: revoked,
        expiresAt,
      }),
    },
    tenant: {
      findUnique: async () => ({
        id: user.tenantId,
        status: "ACTIVE",
      }),
    },
    $queryRaw: async () => {
      assert.equal(transactionActive, true);
      calls++;

      if (calls === 1) {
        return [{
          userId: user.id,
          tenantId: user.tenantId,
          role,
          active: true,
          revoked,
          expiresAt,
          tenantStatus: "ACTIVE",
        }];
      }

      assert.equal(calls, 2);

      return [{
        reservations: 4n,
        manual_reviews: 1n,
        deferred_retries: 0n,
        reconciliation_mismatches: 1n,
        pending_reconciliations: 0n,
        review_jobs: 1n,
        claimed_reviews: 0n,
      }];
    },
  };

  return {
    getCalls: () => calls,
    prisma: {
      $transaction: async callback => {
        transactionActive = true;
        try {
          return await callback(tx);
        } finally {
          transactionActive = false;
        }
      },
    },
  };
}

test("authorization locks and report read share one transaction", async () => {
  const f = fixture();
  const result = await readOperationalSnapshot({
    user,
    prisma: f.prisma,
  });

  assert.equal(f.getCalls(), 2);
  assert.equal(result.reservations, 4);
  assert.equal(result.reconciliationMismatches, 1);
  assert.equal(result.alerts[0].severity, "critical");
  assert.equal(result.financialOperationsEnabled, false);
  assert.equal(result.automaticRetryEnabled, false);
});

test("revocation prevents authorization lock and report query", async () => {
  const f = fixture({ revoked: true });

  await assert.rejects(
    readOperationalSnapshot({
      user,
      prisma: f.prisma,
    }),
    /BE11_AUTHORIZATION_DENIED/
  );

  // Initial authoritative session revalidation rejects revocation
  // before either the locking query or the operational report runs.
  assert.equal(f.getCalls(), 0);
});

test("owner demotion prevents the report query", async () => {
  const f = fixture({ role: "MANAGER" });

  await assert.rejects(
    readOperationalSnapshot({
      user,
      prisma: f.prisma,
    }),
    /BE11_AUTHORIZATION_DENIED/
  );

  assert.equal(f.getCalls(), 0);
});

test("public reporting stays disabled until protected runtime approval", () => {
  assert.match(route, /BE11_REPORT_NOT_ENABLED/);
  assert.doesNotMatch(route, /router\.post\(/);
  assert.doesNotMatch(route, /providerTransfersEnabled:\s*true/);
});
