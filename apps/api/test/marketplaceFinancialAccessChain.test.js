"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createMarketplaceFinancialAccessChain } = require("../src/modules/marketplace/marketplaceFinancialAccessChain");
const { MembershipAccessError } = require("../src/modules/auth/businessMembership.service");

const COOKIE = "a".repeat(64);
function fixture(overrides = {}) {
  let sessionCalls = 0;
  let membershipCalls = 0;
  const accountSessions = {
    async authenticate() {
      sessionCalls++;
      if (overrides.sessionError) throw new Error("unavailable");
      return overrides.account === undefined ? { accountId: "account-a" } : overrides.account;
    },
  };
  const membershipResolver = async ({ accountId, tenantId }) => {
    membershipCalls++;
    if (overrides.membershipError) throw overrides.membershipError;
    return overrides.membership === undefined
      ? { accountId, tenantId, membershipId: "membership-a", role: "OWNER" }
      : overrides.membership;
  };
  const chain = createMarketplaceFinancialAccessChain({
    prisma: {}, accountSessions, membershipResolver,
  });
  const req = {
    headers: { cookie: `storvex_account_session=${COOKIE}` },
    params: { tenantId: "tenant-a" },
    query: {}, body: {}, user: { role: "OWNER", tenantId: "tenant-a" },
  };
  const res = {
    statusCode: 200, result: null, headers: {},
    set(key, value) { this.headers[key] = value; return this; },
    status(code) { this.statusCode = code; return this; },
    json(body) { this.result = body; return this; },
  };
  return {
    req, res, chain,
    counters: () => ({ sessionCalls, membershipCalls }),
  };
}
async function execute(f) {
  let reachedHandler = false;
  let firstNext = false;
  await f.chain[0](f.req, f.res, () => { firstNext = true; });
  if (firstNext) f.chain[1](f.req, f.res, () => { reachedHandler = true; });
  return reachedHandler;
}

test("composition is two functions in strict membership-then-owner order", () => {
  const f = fixture();
  assert.equal(f.chain.length, 2);
  assert.equal(typeof f.chain[0], "function");
  assert.equal(typeof f.chain[1], "function");
  assert.equal(Object.isFrozen(f.chain), true);
});
test("verified business owner passes without payment operations", async () => {
  const f = fixture();
  assert.equal(await execute(f), true);
  assert.deepEqual(f.counters(), { sessionCalls: 1, membershipCalls: 1 });
  assert.deepEqual(f.req.marketplaceFinancialOwner, {
    accountId: "account-a", membershipId: "membership-a", tenantId: "tenant-a",
  });
});
test("missing cookie is rejected before membership query", async () => {
  const f = fixture(); delete f.req.headers.cookie;
  assert.equal(await execute(f), false);
  assert.equal(f.res.statusCode, 401);
  assert.deepEqual(f.counters(), { sessionCalls: 0, membershipCalls: 0 });
});
test("duplicate session cookie fails closed", async () => {
  const f = fixture();
  f.req.headers.cookie += `; storvex_account_session=${COOKIE}`;
  assert.equal(await execute(f), false);
  assert.equal(f.res.statusCode, 401);
});
test("unavailable account session stops chain", async () => {
  const f = fixture({ sessionError: true });
  assert.equal(await execute(f), false);
  assert.equal(f.res.statusCode, 503);
  assert.equal(f.counters().membershipCalls, 0);
});
test("unauthenticated session stops chain", async () => {
  const f = fixture({ account: null });
  assert.equal(await execute(f), false);
  assert.equal(f.res.statusCode, 401);
});
test("inactive account membership is denied", async () => {
  const f = fixture({ membershipError: new MembershipAccessError("MEMBERSHIP_INACTIVE") });
  assert.equal(await execute(f), false);
  assert.equal(f.res.statusCode, 403);
});
test("membership system errors fail closed", async () => {
  const f = fixture({ membershipError: new Error("database down") });
  assert.equal(await execute(f), false);
  assert.equal(f.res.statusCode, 503);
});
test("manager membership denied even with forged OWNER retail user", async () => {
  const f = fixture({ membership: {
    accountId: "account-a", tenantId: "tenant-a", membershipId: "membership-a", role: "MANAGER",
  } });
  assert.equal(await execute(f), false);
  assert.equal(f.res.statusCode, 403);
});
test("platform admin role cannot bypass tenant owner membership", async () => {
  const f = fixture({ membership: {
    accountId: "account-a", tenantId: "tenant-a", membershipId: "membership-a", role: "PLATFORM_ADMIN",
  } });
  assert.equal(await execute(f), false);
  assert.equal(f.res.statusCode, 403);
});
test("cross-tenant membership is rejected", async () => {
  const f = fixture({ membership: {
    accountId: "account-a", tenantId: "tenant-b", membershipId: "membership-a", role: "OWNER",
  } });
  assert.equal(await execute(f), false);
  assert.equal(f.res.statusCode, 403);
});
test("different authenticated account membership is rejected", async () => {
  const f = fixture({ membership: {
    accountId: "account-b", tenantId: "tenant-a", membershipId: "membership-a", role: "OWNER",
  } });
  assert.equal(await execute(f), false);
  assert.equal(f.res.statusCode, 403);
});
test("conflicting body tenant cannot override the route identity", async () => {
  const f = fixture(); f.req.body.tenantId = "tenant-b";
  assert.equal(await execute(f), false);
  assert.equal(f.res.statusCode, 403);
});
test("conflicting query tenant cannot override the route identity", async () => {
  const f = fixture(); f.req.query.tenantId = "tenant-b";
  assert.equal(await execute(f), false);
  assert.equal(f.res.statusCode, 403);
});
test("missing route tenant is rejected before membership resolution", async () => {
  const f = fixture(); delete f.req.params.tenantId;
  assert.equal(await execute(f), false);
  assert.equal(f.res.statusCode, 400);
  assert.equal(f.counters().membershipCalls, 0);
});
test("does not construct a chain with missing dependencies", () => {
  for (const arg of [undefined, {}, { prisma: {} },
    { prisma: {}, accountSessions: { authenticate() {} } }]) {
    assert.throws(() => createMarketplaceFinancialAccessChain(arg),
      /MARKETPLACE_FINANCIAL_ACCESS_DEPENDENCIES_REQUIRED/);
  }
});
