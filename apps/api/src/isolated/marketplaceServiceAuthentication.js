"use strict";

const {
  createHmac,
  timingSafeEqual,
  randomBytes,
} = require("node:crypto");

const ID = /^[A-Za-z0-9_-]{1,80}$/;
const SIGNATURE = /^[a-f0-9]{64}$/;

function deny() {
  throw new Error("MARKETPLACE_SERVICE_AUTH_DENIED");
}

function canonical(input) {
  return [
    "STORVEX_INTERNAL_V1",
    input.sender,
    input.receiver,
    input.operation,
    String(input.timestamp),
    input.nonce,
    input.payloadDigest,
  ].join("\n");
}

function createMarketplaceServiceAuthentication({
  signingKey,
  sender,
  receiver,
  now = () => Date.now(),
  consumeNonce,
} = {}) {
  if (
    !Buffer.isBuffer(signingKey) ||
    signingKey.length < 32 ||
    !ID.test(sender || "") ||
    !ID.test(receiver || "") ||
    sender === receiver ||
    typeof now !== "function"
  ) {
    deny();
  }

  const key = Buffer.from(signingKey);

  function validate(input) {
    if (
      !input ||
      typeof input !== "object" ||
      Array.isArray(input) ||
      input.sender !== sender ||
      input.receiver !== receiver ||
      !ID.test(input.operation || "") ||
      !Number.isSafeInteger(input.timestamp) ||
      !ID.test(input.nonce || "") ||
      !SIGNATURE.test(input.payloadDigest || "")
    ) {
      deny();
    }

    const current = now();

    if (
      !Number.isSafeInteger(current) ||
      Math.abs(current - input.timestamp) > 30000
    ) {
      deny();
    }
  }

  function signature(input) {
    return createHmac("sha256", key)
      .update(canonical(input))
      .digest("hex");
  }

  return Object.freeze({
    sign({
      operation,
      payloadDigest,
    } = {}) {
      const input = {
        sender,
        receiver,
        operation,
        payloadDigest,
        timestamp: now(),
        nonce: randomBytes(24).toString("hex"),
      };

      validate(input);

      return Object.freeze({
        ...input,
        signature: signature(input),
      });
    },

    async verify(input) {
      validate(input);

      if (
        !SIGNATURE.test(input.signature || "") ||
        typeof consumeNonce !== "function"
      ) {
        deny();
      }

      const actual = Buffer.from(input.signature, "hex");
      const expected = Buffer.from(signature(input), "hex");

      if (
        actual.length !== expected.length ||
        !timingSafeEqual(actual, expected)
      ) {
        deny();
      }

      // Must be backed by an atomic shared nonce store in deployment.
      const accepted = await consumeNonce({
        sender,
        receiver,
        nonce: input.nonce,
        expiresAt: input.timestamp + 30000,
      });

      if (accepted !== true) {
        deny();
      }

      return Object.freeze({
        authenticated: true,
        sender,
        receiver,
        operation: input.operation,
        payloadDigest: input.payloadDigest,
      });
    },
  });
}

module.exports = Object.freeze({
  createMarketplaceServiceAuthentication,
});
