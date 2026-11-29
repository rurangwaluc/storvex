"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { requireMarketplaceFinancialOwner: guard } = require(
  "../src/modules/marketplace/marketplaceFinancialOwnerGuard"
);

function run(overrides = {}) {
  const req = {
    params: { tenantId: "tenant-a" },
    storvexBusinessAccess: Object.freeze({
      accountId: "account-a",
      membershipId: "membership-a",
      tenantId: "tenant-a",
      role: "OWNER",
    }),
    body: {}, query: {},
    ...overrides,
  };
  const result = { status: null, body: null, called: 0, headers: {} };
  const res = {
    set(k, v) { result.headers[k] = v; return this; },
    status(code) { result.status = code; return this; },
    json(value) { result.body = value; return this; },
  };
  guard(req, res, () => { result.called++; });
  return { req, ...result };
}

test("verified OWNER membership for same tenant is allowed", () => {
  const r = run();
  assert.equal(r.called, 1);
  assert.equal(r.status, null);
  assert.deepEqual(r.req.marketplaceFinancialOwner, {
    accountId: "account-a", membershipId: "membership-a", tenantId: "tenant-a",
  });
  assert.equal(Object.isFrozen(r.req.marketplaceFinancialOwner), true);
  assert.equal(r.headers["Cache-Control"], "no-store");
});

test("requires resolved business access, not retail JWT role", () => {
  const r = run({ storvexBusinessAccess: undefined, user: { role: "OWNER", tenantId: "tenant-a" } });
  assert.equal(r.called, 0);
  assert.equal(r.status, 401);
});

test("cross-tenant route is denied", () => {
  const r = run({ params: { tenantId: "tenant-b" } });
  assert.equal(r.called, 0);
  assert.equal(r.status, 403);
});

test("manager, cashier, seller, and platform admin are denied", () => {
  for (const role of ["MANAGER", "CASHIER", "SELLER", "PLATFORM_ADMIN"]) {
    const r = run({ storvexBusinessAccess: { accountId: "account-a", membershipId: "membership-a", tenantId: "tenant-a", role } });
    assert.equal(r.called, 0, role);
    assert.equal(r.status, 403, role);
  }
});

test("role casing and whitespace are not silently promoted to owner", () => {
  for (const role of ["owner", " OWNER ", null]) {
    assert.equal(run({ storvexBusinessAccess: { accountId: "a", membershipId: "m", tenantId: "tenant-a", role } }).called, 0);
  }
});

test("missing membership identity is denied", () => {
  for (const membershipId of [null, "", undefined]) {
    const r = run({ storvexBusinessAccess: { accountId: "a", membershipId, tenantId: "tenant-a", role: "OWNER" } });
    assert.equal(r.called, 0);
    assert.equal(r.status, 403);
  }
});

test("missing account identity is denied", () => {
  const r = run({ storvexBusinessAccess: { membershipId: "m", tenantId: "tenant-a", role: "OWNER" } });
  assert.equal(r.called, 0);
  assert.equal(r.status, 403);
});

test("missing selected tenant is denied", () => {
  const r = run({ params: {} });
  assert.equal(r.called, 0);
  assert.equal(r.status, 400);
});

test("conflicting body tenant fails closed", () => {
  const r = run({ body: { tenantId: "tenant-b" } });
  assert.equal(r.called, 0);
  assert.equal(r.status, 403);
});

test("conflicting query tenant fails closed", () => {
  const r = run({ query: { tenantId: "tenant-b" } });
  assert.equal(r.called, 0);
  assert.equal(r.status, 403);
});

test("matching explicit hints do not override membership", () => {
  const r = run({ body: { tenantId: "tenant-a" }, query: { tenantId: "tenant-a" } });
  assert.equal(r.called, 1);
});

test("untrusted request user role cannot override membership role", () => {
  const r = run({ user: { role: "OWNER", tenantId: "tenant-a" }, storvexBusinessAccess: { accountId: "a", membershipId: "m", tenantId: "tenant-a", role: "MANAGER" } });
  assert.equal(r.called, 0);
  assert.equal(r.status, 403);
});
