"use strict";

const {
  createHmac,
  randomUUID,
  timingSafeEqual,
} = require("node:crypto");

const VERSION = "STORVEX_APPROVAL_V1";
const ID = /^[A-Za-z0-9_-]{1,128}$/;
const HEX = /^[a-f0-9]{64}$/;
const NONCE = /^[a-f0-9-]{36}$/;

const MAX_TTL_SECONDS = 120;

function deny() {
  const error = new Error(
    "MARKETPLACE_APPROVAL_PROOF_DENIED"
  );
  error.code = "MARKETPLACE_APPROVAL_PROOF_DENIED";
  throw error;
}

function validId(value) {
  return typeof value === "string" && ID.test(value);
}

function validEffectiveFrom(value) {
  if (
    typeof value !== "string" ||
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value)
  ) {
    return false;
  }

  const date = new Date(value);

  return (
    Number.isFinite(date.getTime()) &&
    date.toISOString() === value
  );
}

function canonicalPayload({
  actorId,
  policyId,
  effectiveFrom,
  nonce,
  expiresAt,
}) {
  if (
    !validId(actorId) ||
    !validId(policyId) ||
    !validEffectiveFrom(effectiveFrom) ||
    typeof nonce !== "string" ||
    !NONCE.test(nonce) ||
    !Number.isSafeInteger(expiresAt) ||
    expiresAt <= 0
  ) {
    deny();
  }

  return [
    VERSION,
    actorId,
    policyId,
    effectiveFrom,
    nonce,
    String(expiresAt),
  ].join("\n");
}

function signPayload(payload, secret) {
  if (
    !Buffer.isBuffer(secret) ||
    secret.length < 32 ||
    typeof payload !== "string"
  ) {
    deny();
  }

  return createHmac("sha256", secret)
    .update(payload, "utf8")
    .digest("hex");
}

/*
 * INTERNAL PROOF FORMAT ONLY.
 *
 * Do not expose createApprovalProof directly to HTTP.
 * Its actorId is an input, not proof of authentication.
 *
 * Production issuance requires a separate trusted
 * authority with independent credentials.
 *
 * No signing key is loaded from the environment.
 * No database connection is created.
 */
function createApprovalProof({
  actorId,
  policyId,
  effectiveFrom,
  signingKey,
  ttlSeconds = 90,
  now = Date.now(),
} = {}) {
  if (
    !Number.isInteger(ttlSeconds) ||
    ttlSeconds < 1 ||
    ttlSeconds > MAX_TTL_SECONDS ||
    !Number.isFinite(now) ||
    now < 0 ||
    !Buffer.isBuffer(signingKey) ||
    signingKey.length < 32
  ) {
    deny();
  }

  if (
    !validEffectiveFrom(effectiveFrom) ||
    Date.parse(effectiveFrom) <= now
  ) {
    deny();
  }

  const issuedAt = Math.floor(now / 1000);
  const expiresAt = issuedAt + ttlSeconds;
  const nonce = randomUUID();

  const fields = {
    actorId,
    policyId,
    effectiveFrom,
    nonce,
    expiresAt,
  };

  const payload = canonicalPayload(fields);
  const signature = signPayload(payload, signingKey);

  return Object.freeze({
    version: VERSION,
    ...fields,
    signature,
  });
}

/*
 * Local compatibility verifier for tests.
 *
 * PostgreSQL must independently verify the proof,
 * check expiration and consume the nonce atomically.
 *
 * This function must not be treated as a substitute
 * for database-side proof enforcement.
 */
function verifyApprovalProof({
  proof,
  verificationKey,
  now = Date.now(),
} = {}) {
  try {
    if (
      !proof ||
      proof.version !== VERSION ||
      typeof proof.signature !== "string" ||
      !HEX.test(proof.signature) ||
      !Number.isFinite(now) ||
      now < 0
    ) {
      return false;
    }

    const payload = canonicalPayload(proof);

    const currentSecond = Math.floor(now / 1000);

    if (
      proof.expiresAt <= currentSecond ||
      proof.expiresAt >
        currentSecond + MAX_TTL_SECONDS
    ) {
      return false;
    }

    const expected = Buffer.from(
      signPayload(payload, verificationKey),
      "hex"
    );

    const received = Buffer.from(
      proof.signature,
      "hex"
    );

    return (
      received.length === expected.length &&
      timingSafeEqual(received, expected)
    );
  } catch {
    return false;
  }
}

module.exports = Object.freeze({
  VERSION,
  canonicalPayload,
  createApprovalProof,
  verifyApprovalProof,
});
