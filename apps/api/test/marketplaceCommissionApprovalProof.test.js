"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { createHmac } = require("node:crypto");
const fs = require("node:fs");

const {
  VERSION,
  canonicalPayload,
  createApprovalProof,
  verifyApprovalProof,
} = require(
  "../src/modules/marketplace/marketplaceCommissionApprovalProof"
);

const KEY = Buffer.alloc(32, 0x41);
const WRONG_KEY = Buffer.alloc(32, 0x42);

const NOW = Date.parse("2026-10-29T15:00:00.000Z");
const EFFECTIVE = "2030-01-01T00:00:00.000Z";

function create(overrides = {}) {
  return createApprovalProof({
    actorId: "owner-fictional",
    policyId: "policy-fictional",
    effectiveFrom: EFFECTIVE,
    signingKey: KEY,
    now: NOW,
    ...overrides,
  });
}

test("creates the approved canonical format", () => {
  const proof = create();

  assert.equal(proof.version, VERSION);
  assert.equal(proof.actorId, "owner-fictional");
  assert.equal(proof.policyId, "policy-fictional");
  assert.equal(proof.effectiveFrom, EFFECTIVE);

  const payload = canonicalPayload(proof);
  const lines = payload.split("\n");

  assert.equal(lines.length, 6);
  assert.equal(lines[0], VERSION);
  assert.equal(lines[1], proof.actorId);
  assert.equal(lines[2], proof.policyId);
  assert.equal(lines[3], EFFECTIVE);
  assert.equal(lines[4], proof.nonce);
  assert.equal(lines[5], String(proof.expiresAt));
});

test("produces standard HMAC-SHA256", () => {
  const proof = create();

  const expected = createHmac("sha256", KEY)
    .update(canonicalPayload(proof), "utf8")
    .digest("hex");

  assert.equal(proof.signature, expected);
});

test("valid proof verifies before expiration", () => {
  const proof = create();

  assert.equal(
    verifyApprovalProof({
      proof,
      verificationKey: KEY,
      now: NOW + 1000,
    }),
    true
  );
});

test("wrong verification key fails", () => {
  const proof = create();

  assert.equal(
    verifyApprovalProof({
      proof,
      verificationKey: WRONG_KEY,
      now: NOW,
    }),
    false
  );
});

test("owner substitution invalidates signature", () => {
  const proof = create();

  assert.equal(
    verifyApprovalProof({
      proof: { ...proof, actorId: "another-owner" },
      verificationKey: KEY,
      now: NOW,
    }),
    false
  );
});

test("policy substitution invalidates signature", () => {
  const proof = create();

  assert.equal(
    verifyApprovalProof({
      proof: { ...proof, policyId: "another-policy" },
      verificationKey: KEY,
      now: NOW,
    }),
    false
  );
});

test("effective date substitution fails", () => {
  const proof = create();

  assert.equal(
    verifyApprovalProof({
      proof: {
        ...proof,
        effectiveFrom: "2031-01-01T00:00:00.000Z",
      },
      verificationKey: KEY,
      now: NOW,
    }),
    false
  );
});

test("nonce substitution invalidates signature", () => {
  const proof = create();

  assert.equal(
    verifyApprovalProof({
      proof: {
        ...proof,
        nonce: "00000000-0000-4000-8000-000000000000",
      },
      verificationKey: KEY,
      now: NOW,
    }),
    false
  );
});

test("expired proof cannot verify", () => {
  const proof = create();

  assert.equal(
    verifyApprovalProof({
      proof,
      verificationKey: KEY,
      now: NOW + 91000,
    }),
    false
  );
});

test("future-created or excessive-TTL proof fails", () => {
  const proof = create();

  assert.equal(
    verifyApprovalProof({
      proof,
      verificationKey: KEY,
      now: NOW - 130000,
    }),
    false
  );

  assert.throws(
    () => create({ ttlSeconds: 121 }),
    { code: "MARKETPLACE_APPROVAL_PROOF_DENIED" }
  );
});

test("past effective date is rejected", () => {
  assert.throws(
    () => create({
      effectiveFrom: "2020-01-01T00:00:00.000Z",
    }),
    { code: "MARKETPLACE_APPROVAL_PROOF_DENIED" }
  );
});

test("invalid identifiers are rejected", () => {
  for (const overrides of [
    { actorId: "bad owner" },
    { actorId: "" },
    { policyId: "../policy" },
    { policyId: "" },
  ]) {
    assert.throws(
      () => create(overrides),
      { code: "MARKETPLACE_APPROVAL_PROOF_DENIED" }
    );
  }
});

test("invalid effective date is rejected", () => {
  for (const value of [
    "2030-02-30T00:00:00.000Z",
    "2030-01-01",
    "invalid",
  ]) {
    assert.throws(
      () => create({ effectiveFrom: value }),
      { code: "MARKETPLACE_APPROVAL_PROOF_DENIED" }
    );
  }
});

test("short signing keys are rejected", () => {
  assert.throws(
    () => create({ signingKey: Buffer.alloc(12) }),
    { code: "MARKETPLACE_APPROVAL_PROOF_DENIED" }
  );
});

test("nonce generated independently for every proof", () => {
  const first = create();
  const second = create();

  assert.notEqual(first.nonce, second.nonce);
  assert.notEqual(first.signature, second.signature);
});

test("proof object cannot be modified", () => {
  const proof = create();

  assert.equal(Object.isFrozen(proof), true);
});

test("issuer has no database or HTTP integration", () => {
  const source = fs.readFileSync(
    "apps/api/src/modules/marketplace/marketplaceCommissionApprovalProof.js",
    "utf8"
  );

  assert.doesNotMatch(
    source,
    /require\(["'](?:express|@prisma\/client|pg)["']\)/
  );

  assert.doesNotMatch(
    source,
    /process\.env\.|DATABASE_URL/
  );
});

test("production route does not import proof issuer", () => {
  const app = fs.readFileSync(
    "apps/api/src/app.js",
    "utf8"
  );

  const route = fs.readFileSync(
    "apps/api/src/modules/marketplace/marketplaceCommissionApproval.routes.js",
    "utf8"
  );

  assert.doesNotMatch(
    app,
    /marketplaceCommissionApprovalProof/
  );

  assert.doesNotMatch(
    route,
    /marketplaceCommissionApprovalProof/
  );
});
