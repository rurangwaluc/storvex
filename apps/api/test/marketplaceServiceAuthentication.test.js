"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
  createMarketplaceServiceAuthentication,
} = require("../src/isolated/marketplaceServiceAuthentication");

const key = Buffer.alloc(32, 7);
const digest = "a".repeat(64);
const sender = "commission-proof-authority";
const receiver = "commission-financial-executor";

function createPair({
  clock = () => Date.now(),
} = {}) {
  const consumed = new Set();

  const config = {
    signingKey: key,
    sender,
    receiver,
    now: clock,
  };

  return {
    issuer: createMarketplaceServiceAuthentication(config),
    verifier: createMarketplaceServiceAuthentication({
      ...config,
      consumeNonce: async ({ nonce }) => {
        if (consumed.has(nonce)) return false;
        consumed.add(nonce);
        return true;
      },
    }),
  };
}

test("valid service request authenticates exactly once", async () => {
  const { issuer, verifier } = createPair();

  const request = issuer.sign({
    operation: "approve-policy",
    payloadDigest: digest,
  });

  const result = await verifier.verify(request);

  assert.equal(result.authenticated, true);
  assert.equal(result.sender, sender);

  await assert.rejects(
    verifier.verify(request),
    /MARKETPLACE_SERVICE_AUTH_DENIED/
  );
});

test("modified operation is denied", async () => {
  const { issuer, verifier } = createPair();

  const request = issuer.sign({
    operation: "approve-policy",
    payloadDigest: digest,
  });

  await assert.rejects(
    verifier.verify({
      ...request,
      operation: "withdraw-funds",
    }),
    /MARKETPLACE_SERVICE_AUTH_DENIED/
  );
});

test("modified payload digest is denied", async () => {
  const { issuer, verifier } = createPair();

  const request = issuer.sign({
    operation: "approve-policy",
    payloadDigest: digest,
  });

  await assert.rejects(
    verifier.verify({
      ...request,
      payloadDigest: "b".repeat(64),
    }),
    /MARKETPLACE_SERVICE_AUTH_DENIED/
  );
});

test("expired request is denied", async () => {
  let timestamp = Date.now();

  const { issuer, verifier } = createPair({
    clock: () => timestamp,
  });

  const request = issuer.sign({
    operation: "approve-policy",
    payloadDigest: digest,
  });

  timestamp += 31000;

  await assert.rejects(
    verifier.verify(request),
    /MARKETPLACE_SERVICE_AUTH_DENIED/
  );
});

test("incorrect signing key is denied", async () => {
  const { issuer } = createPair();

  const verifier = createMarketplaceServiceAuthentication({
    signingKey: Buffer.alloc(32, 9),
    sender,
    receiver,
    consumeNonce: async () => true,
  });

  await assert.rejects(
    verifier.verify(issuer.sign({
      operation: "approve-policy",
      payloadDigest: digest,
    })),
    /MARKETPLACE_SERVICE_AUTH_DENIED/
  );
});

test("missing atomic nonce consumer fails closed", async () => {
  const issuer = createMarketplaceServiceAuthentication({
    signingKey: key,
    sender,
    receiver,
  });

  await assert.rejects(
    issuer.verify(issuer.sign({
      operation: "approve-policy",
      payloadDigest: digest,
    })),
    /MARKETPLACE_SERVICE_AUTH_DENIED/
  );
});
