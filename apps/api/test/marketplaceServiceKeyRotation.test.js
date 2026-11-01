"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { randomBytes } = require("node:crypto");
const { createMarketplaceServiceAuthentication } = require("../src/isolated/marketplaceServiceAuthentication");
const first = randomBytes(32);
const second = randomBytes(32);
const digest = "a".repeat(64);
function auth(key, previous, replay = new Set()) {
  return createMarketplaceServiceAuthentication({
    signingKey: key,
    ...(previous ? { verificationKeys: [previous] } : {}),
    sender: "proof-authority", receiver: "financial-executor",
    consumeNonce: async ({ nonce }) => {
      if (replay.has(nonce)) return false;
      replay.add(nonce); return true;
    },
  });
}
test("rotation accepts pending previous key then revokes it", async () => {
  const oldSigner = auth(first);
  const newSigner = auth(second);
  const transition = auth(second, first);
  const oldRequest = oldSigner.sign({ operation: "execute-approval", payloadDigest: digest });
  assert.equal((await transition.verify(oldRequest)).authenticated, true);
  await assert.rejects(transition.verify(oldRequest), /MARKETPLACE_SERVICE_AUTH_DENIED/);
  const nextRequest = newSigner.sign({ operation: "execute-approval", payloadDigest: digest });
  assert.equal((await transition.verify(nextRequest)).authenticated, true);
  await assert.rejects(auth(second).verify(oldSigner.sign({ operation: "execute-approval", payloadDigest: digest })), /MARKETPLACE_SERVICE_AUTH_DENIED/);
});
test("unrelated keys, malformed rings, and duplicate key material denied", async () => {
  await assert.rejects(auth(second, first).verify(auth(randomBytes(32)).sign({operation:"execute-approval",payloadDigest:digest})), /MARKETPLACE_SERVICE_AUTH_DENIED/);
  for (const verificationKeys of [[], "bad", [Buffer.alloc(5)], [second], [first,randomBytes(32)]]) {
    if (Array.isArray(verificationKeys) && verificationKeys.length === 0) continue;
    assert.throws(() => createMarketplaceServiceAuthentication({ signingKey:second, verificationKeys,sender:"proof-authority",receiver:"financial-executor" }), /MARKETPLACE_SERVICE_AUTH_DENIED/);
  }
});
