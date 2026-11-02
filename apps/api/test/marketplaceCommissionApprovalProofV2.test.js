"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
  VERSION,
  canonicalPayload,
  createApprovalProofV2,
  verifyApprovalProofV2,
} = require(
  "../src/modules/marketplace/marketplaceCommissionApprovalProofV2"
);

const KEY = Buffer.alloc(32, 0x62);
const NOW = Date.parse("2026-10-30T10:00:00.000Z");
const DATE = "2030-01-01T00:00:00.000Z";

function proof() {
  return createApprovalProofV2({
    actorId: "owner-hf",
    tenantId: "tenant-A",
    policyId: "policy-hf",
    effectiveFrom: DATE,
    signingKey: KEY,
    now: NOW,
  });
}

function verify(value, tenant = "tenant-A", now = NOW) {
  return verifyApprovalProofV2({
    proof: value,
    verificationKey: KEY,
    expectedTenantId: tenant,
    now,
  });
}

test("V2 signs tenant identity in canonical bytes", () => {
  const value = proof();
  assert.equal(value.version, VERSION);
  assert.equal(
    canonicalPayload(value).split("\n")[2],
    "tenant-A"
  );
  assert.equal(verify(value), true);
});

test("wrong selected tenant is rejected", () => {
  assert.equal(verify(proof(), "tenant-B"), false);
});

test("changing signed tenant invalidates proof", () => {
  assert.equal(
    verify({ ...proof(), tenantId: "tenant-B" }, "tenant-B"),
    false
  );
});

test("changing policy invalidates proof", () => {
  assert.equal(
    verify({ ...proof(), policyId: "different" }),
    false
  );
});

test("changing Platform Owner invalidates proof", () => {
  assert.equal(
    verify({ ...proof(), actorId: "attacker" }),
    false
  );
});

test("changing effective date invalidates proof", () => {
  assert.equal(
    verify({
      ...proof(),
      effectiveFrom: "2031-01-01T00:00:00.000Z",
    }),
    false
  );
});

test("expired proof is rejected", () => {
  const value = proof();
  assert.equal(
    verify(value, "tenant-A", (value.expiresAt + 1) * 1000),
    false
  );
});

test("V1 proof cannot be accepted as V2", () => {
  const value = proof();
  assert.equal(
    verify({
      ...value,
      version: "STORVEX_APPROVAL_V1",
    }),
    false
  );
});

test("nonce and signature are unique per issuance", () => {
  const first = proof();
  const second = proof();

  assert.notEqual(first.nonce, second.nonce);
  assert.notEqual(first.signature, second.signature);
});

test("missing tenant and weak signing key fail closed", () => {
  assert.throws(
    () => createApprovalProofV2({
      actorId: "owner-hf",
      tenantId: "",
      policyId: "policy-hf",
      effectiveFrom: DATE,
      signingKey: KEY,
      now: NOW,
    }),
    { code: "MARKETPLACE_APPROVAL_V2_DENIED" }
  );

  assert.throws(
    () => createApprovalProofV2({
      actorId: "owner-hf",
      tenantId: "tenant-A",
      policyId: "policy-hf",
      effectiveFrom: DATE,
      signingKey: Buffer.alloc(8),
      now: NOW,
    }),
    { code: "MARKETPLACE_APPROVAL_V2_DENIED" }
  );
});
