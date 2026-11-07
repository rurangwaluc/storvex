"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { readBuyerAuthorizedPaymentStatus: read } = require("../src/modules/marketplace/marketplaceBuyerAuthorizedPaymentRead");
const token = "a".repeat(64);
for (const status of ["PENDING", "SUCCESS", "FAILED", "CANCELLED"]) {
  test(`authorized function result ${status} produces safe status`, async () => {
    let calls = 0;
    const db = { $queryRaw: async () => { calls++; return [{ status }]; } };
    const result = await read(token, { db, enabled: true });
    assert.equal(result.status, status);
    assert.equal(result.verified, status === "SUCCESS");
    assert.equal(calls, 1);
    assert.deepEqual(Object.keys(result).sort(), ["label", "message", "status", "verified"]);
  });
}
test("disabled means zero DB reads", async () => {
  let calls = 0;
  const db = { $queryRaw: async () => { calls++; return [{ status: "SUCCESS" }]; } };
  assert.equal((await read(token, { db, enabled: false })).status, "UNAVAILABLE");
  assert.equal(calls, 0);
});
test("invalid token is rejected before DB", async () => {
  let calls = 0;
  const db = { $queryRaw: async () => { calls++; return [{ status: "SUCCESS" }]; } };
  for (const input of [null, "abc", "a' OR true", "a".repeat(241)]) {
    assert.equal((await read(input, { db, enabled: true })).status, "UNAVAILABLE");
  }
  assert.equal(calls, 0);
});
test("unknown, inconsistent, and failure responses fail closed", async () => {
  for (const rows of [[], [{status:"PAID"}], [{status:"SUCCESS"}, {status:"SUCCESS"}], null]) {
    assert.equal((await read(token, {db:{$queryRaw:async()=>rows},enabled:true})).status, "UNAVAILABLE");
  }
  assert.equal((await read(token, {db:{$queryRaw:async()=>{throw new Error("private DB details")}},enabled:true})).status,"UNAVAILABLE");
});
