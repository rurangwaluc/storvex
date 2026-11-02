"use strict";

const {
  createHmac,
  randomUUID,
  timingSafeEqual,
} = require("node:crypto");

const VERSION = "STORVEX_APPROVAL_V2";
const ID = /^[A-Za-z0-9_-]{1,128}$/;
const NONCE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const HEX = /^[0-9a-f]{64}$/;
const MAX_TTL = 120;

function deny() {
  const error = new Error(
    "MARKETPLACE_APPROVAL_V2_DENIED"
  );
  error.code = "MARKETPLACE_APPROVAL_V2_DENIED";
  throw error;
}

function validDate(value) {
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
  version,
  actorId,
  tenantId,
  policyId,
  effectiveFrom,
  nonce,
  expiresAt,
} = {}) {
  if (
    version !== VERSION ||
    typeof actorId !== "string" ||
    !ID.test(actorId) ||
    typeof tenantId !== "string" ||
    !ID.test(tenantId) ||
    typeof policyId !== "string" ||
    !ID.test(policyId) ||
    !validDate(effectiveFrom) ||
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
    tenantId,
    policyId,
    effectiveFrom,
    nonce,
    String(expiresAt),
  ].join("\n");
}

function signatureFor(payload, key) {
  if (
    !Buffer.isBuffer(key) ||
    key.length < 32
  ) {
    deny();
  }

  return createHmac("sha256", key)
    .update(payload, "utf8")
    .digest("hex");
}

/*
 * Internal V2 format only.
 *
 * tenantId MUST be independently established by
 * the proof authority from the selected policy.
 *
 * This module is not an HTTP route or proof authority.
 * Do not expose its signing function to clients.
 */
function createApprovalProofV2({
  actorId,
  tenantId,
  policyId,
  effectiveFrom,
  signingKey,
  ttlSeconds = 90,
  now = Date.now(),
} = {}) {
  if (
    !Number.isFinite(now) ||
    now < 0 ||
    !Number.isInteger(ttlSeconds) ||
    ttlSeconds < 1 ||
    ttlSeconds > MAX_TTL ||
    !validDate(effectiveFrom) ||
    Date.parse(effectiveFrom) <= now
  ) {
    deny();
  }

  const fields = {
    version: VERSION,
    actorId,
    tenantId,
    policyId,
    effectiveFrom,
    nonce: randomUUID(),
    expiresAt: Math.floor(now / 1000) + ttlSeconds,
  };

  const signature = signatureFor(
    canonicalPayload(fields),
    signingKey
  );

  return Object.freeze({
    ...fields,
    signature,
  });
}

/*
 * Local verification for tests.
 * Database-side verification will be independently
 * implemented before V2 approvals are enabled.
 */
function verifyApprovalProofV2({
  proof,
  verificationKey,
  expectedTenantId,
  now = Date.now(),
} = {}) {
  try {
    if (
      !proof ||
      typeof proof !== "object" ||
      Array.isArray(proof) ||
      typeof expectedTenantId !== "string" ||
      !ID.test(expectedTenantId) ||
      proof.tenantId !== expectedTenantId ||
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
      proof.expiresAt > currentSecond + MAX_TTL ||
      Date.parse(proof.effectiveFrom) <= now
    ) {
      return false;
    }

    const expected = Buffer.from(
      signatureFor(payload, verificationKey),
      "hex"
    );
    const supplied = Buffer.from(
      proof.signature,
      "hex"
    );

    return (
      supplied.length === expected.length &&
      timingSafeEqual(supplied, expected)
    );
  } catch {
    return false;
  }
}

module.exports = Object.freeze({
  VERSION,
  canonicalPayload,
  createApprovalProofV2,
  verifyApprovalProofV2,
});
