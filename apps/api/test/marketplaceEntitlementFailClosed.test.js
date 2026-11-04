const test = require("node:test");
const assert = require("node:assert/strict");
const {
  requireMarketplaceEntitlement,
} = require("../src/middlewares/requireMarketplaceEntitlement");

async function check(entitlements, subscriptionSnapshot) {
  let nextCalls = 0;
  const req = {};
  if (entitlements !== undefined) {
    req.subscriptionMeta = { entitlements };
  }
  if (subscriptionSnapshot !== undefined) {
    req.subscription = { entitlementSnapshot: subscriptionSnapshot };
  }
  const res = {
    statusCode: 200,
    body: null,
    status(code) { this.statusCode = code; return this; },
    json(value) { this.body = value; return this; },
  };
  requireMarketplaceEntitlement(req, res, () => { nextCalls += 1; });
  return { nextCalls, status: res.statusCode, body: res.body };
}

test("WEB-01 allows only explicitly enabled Marketplace entitlement", async () => {
  const value = await check({ marketplaceEnabled: true });
  assert.equal(value.nextCalls, 1);
  assert.equal(value.status, 200);
});
for (const [label, entitlements] of [
  ["disabled", { marketplaceEnabled: false }],
  ["missing property", {}],
  ["null property", { marketplaceEnabled: null }],
  ["string truthy", { marketplaceEnabled: "true" }],
  ["no subscription entitlements", undefined],
]) {
  test(`WEB-01 denies ${label}`, async () => {
    const value = await check(entitlements);
    assert.equal(value.nextCalls, 0);
    assert.equal(value.status, 403);
    assert.equal(value.body?.code, "MARKETPLACE_NOT_INCLUDED");
  });
}
test("WEB-01 supports explicit true in subscription snapshot fallback", async () => {
  const value = await check(undefined, { marketplaceEnabled: true });
  assert.equal(value.nextCalls, 1);
});
test("WEB-01 does not permit subscription snapshot to bypass explicit false", async () => {
  const value = await check({ marketplaceEnabled: false }, { marketplaceEnabled: true });
  assert.equal(value.nextCalls, 0);
  assert.equal(value.status, 403);
});
