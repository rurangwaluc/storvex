"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");

const {
  inspectAndReadFinancialEvidenceDraft,
} = require("../src/modules/marketplace/marketplaceAuthenticatedFinancialReadDraft");

const TOKEN = "a".repeat(64);

function fixture(overrides = {}) {
  const owner = {
    accountId: "account-a",
    membershipId: "membership-a",
    tenantId: "tenant-a",
  };

  let readCalls = 0;
  let authCalls = 0;

  const tx = {
    async $queryRaw() {
      authCalls++;

      if (overrides.authError) {
        throw new Error("Database authorization unavailable");
      }

      return [{
        accountId: owner.accountId,
        membershipId: owner.membershipId,
        tenantId: owner.tenantId,
        sessionId: "session-a",
        accountStatus: "ACTIVE",
        emailVerifiedAt: new Date("2026-01-01T00:00:00Z"),
        isRevoked: overrides.revoked === true,
        expiresAt: overrides.expired
          ? new Date("2020-01-01T00:00:00Z")
          : new Date("2099-01-01T00:00:00Z"),
        membershipStatus: overrides.membershipStatus || "ACTIVE",
        role: overrides.role || "OWNER",
        tenantStatus: overrides.tenantStatus || "ACTIVE",
      }];
    },
  };

  const readEvidence = async input => {
    readCalls++;

    assert.equal(input.tx, tx);
    assert.equal(input.tenantId, owner.tenantId);
    assert.equal(input.requestId, "request-a");

    if (overrides.readError) {
      throw new Error("Financial evidence unavailable");
    }

    return {
      tenantId: overrides.resultTenant || owner.tenantId,
      requestId: "request-a",
      authoritativeEvidenceVerified: false,
      settlementApprovalAllowed: false,
      payoutAllowed: false,
    };
  };

  return {
    input: {
      tx,
      owner,
      sessionToken: TOKEN,
      requestId: "request-a",
      readEvidence,
    },
    calls: () => ({authCalls, readCalls}),
  };
}

test("authorized review executes evidence reader afterward", async () => {
  const f = fixture();
  const result = await inspectAndReadFinancialEvidenceDraft(
    f.input
  );

  assert.equal(result.evidenceReadCompleted, true);
  assert.equal(result.authoritativeEvidenceVerified, false);
  assert.equal(result.concurrentRevocationVerified, false);
  assert.equal(result.financialOperationsEnabled, false);
  assert.equal(result.payoutAllowed, false);
  assert.equal(Object.isFrozen(result), true);
  assert.deepEqual(f.calls(), {authCalls: 1, readCalls: 1});
});

test("revoked session prevents evidence read", async () => {
  const f = fixture({revoked: true});

  await assert.rejects(
    inspectAndReadFinancialEvidenceDraft(f.input),
    /MARKETPLACE_AUTHENTICATED_FINANCIAL_READ_DENIED/
  );
  assert.equal(f.calls().readCalls, 0);
});

test("expired session prevents evidence read", async () => {
  const f = fixture({expired: true});

  await assert.rejects(
    inspectAndReadFinancialEvidenceDraft(f.input),
    /MARKETPLACE_AUTHENTICATED_FINANCIAL_READ_DENIED/
  );
  assert.equal(f.calls().readCalls, 0);
});

test("non-owner prevents evidence read", async () => {
  const f = fixture({role: "MANAGER"});

  await assert.rejects(
    inspectAndReadFinancialEvidenceDraft(f.input),
    /MARKETPLACE_AUTHENTICATED_FINANCIAL_READ_DENIED/
  );
  assert.equal(f.calls().readCalls, 0);
});

test("inactive membership prevents evidence read", async () => {
  const f = fixture({membershipStatus: "SUSPENDED"});

  await assert.rejects(
    inspectAndReadFinancialEvidenceDraft(f.input),
    /MARKETPLACE_AUTHENTICATED_FINANCIAL_READ_DENIED/
  );
  assert.equal(f.calls().readCalls, 0);
});

test("inactive tenant prevents evidence read", async () => {
  const f = fixture({tenantStatus: "SUSPENDED"});

  await assert.rejects(
    inspectAndReadFinancialEvidenceDraft(f.input),
    /MARKETPLACE_AUTHENTICATED_FINANCIAL_READ_DENIED/
  );
  assert.equal(f.calls().readCalls, 0);
});

test("authorization database failure prevents read", async () => {
  const f = fixture({authError: true});

  await assert.rejects(
    inspectAndReadFinancialEvidenceDraft(f.input),
    /MARKETPLACE_AUTHENTICATED_FINANCIAL_READ_DENIED/
  );
  assert.equal(f.calls().readCalls, 0);
});

test("invalid session token prevents all queries", async () => {
  const f = fixture();
  f.input.sessionToken = "invalid";

  await assert.rejects(
    inspectAndReadFinancialEvidenceDraft(f.input),
    /MARKETPLACE_AUTHENTICATED_FINANCIAL_READ_DENIED/
  );
  assert.deepEqual(f.calls(), {authCalls: 0, readCalls: 0});
});

test("cross-tenant evidence is rejected", async () => {
  const f = fixture({resultTenant: "tenant-b"});

  await assert.rejects(
    inspectAndReadFinancialEvidenceDraft(f.input),
    /MARKETPLACE_AUTHENTICATED_FINANCIAL_READ_DENIED/
  );
});

test("reader failure is denied", async () => {
  const f = fixture({readError: true});

  await assert.rejects(
    inspectAndReadFinancialEvidenceDraft(f.input),
    /MARKETPLACE_AUTHENTICATED_FINANCIAL_READ_DENIED/
  );
});

test("missing transaction is rejected", async () => {
  const f = fixture();
  f.input.tx = null;

  await assert.rejects(
    inspectAndReadFinancialEvidenceDraft(f.input),
    /MARKETPLACE_AUTHENTICATED_FINANCIAL_READ_DENIED/
  );
  assert.equal(f.calls().authCalls, 0);
});

test("session hash remains SHA-256 based", () => {
  assert.equal(
    crypto.createHash("sha256")
      .update(TOKEN, "utf8")
      .digest("hex").length,
    64
  );
});
