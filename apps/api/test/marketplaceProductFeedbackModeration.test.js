"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { checkActor, checkQuery, createModerationService } = require("../src/modules/marketplace/marketplace.productFeedback.moderation");
const owner = { id: "user1", tenantId: "tenant1", sessionId: "session1", isOwner: true, normalizedRole: "OWNER", platform: false };
test("owner guard fails closed for missing session and wrong roles", () => {
  for (const change of [{ sessionId: null }, { normalizedRole: "MANAGER" }, { isOwner: false }, { platform: true }, { tenantId: null }]) {
    assert.throws(() => checkActor({ ...owner, ...change }), { status: 403 });
  }
});
test("owner guard accepts an authenticated tenant owner shape", () => {
  assert.deepEqual(checkActor(owner), { id: "user1", tenantId: "tenant1", sessionId: "session1" });
});
test("pending query rejects tenant and unbounded pagination", () => {
  assert.deepEqual(checkQuery({ kind: "comments", page: "2" }), { kind: "comments", page: 2 });
  for (const query of [{ tenantId: "other" }, { page: "0" }, { page: "10001" }, { kind: "other" }]) {
    assert.throws(() => checkQuery(query), { status: 400 });
  }
});
test("moderation rejects invalid decisions before database access", async () => {
  const service = createModerationService({ $transaction: async () => { throw Error("DATABASE_CALLED"); } });
  await assert.rejects(service.decide(owner, "reviews", "id", "PENDING"), { status: 400 });
  await assert.rejects(service.decide(owner, "other", "id", "APPROVED"), { status: 400 });
});
