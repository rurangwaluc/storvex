"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
  requireMarketplaceCommissionApprovalOwner,
} = require(
  "../src/modules/marketplace/marketplaceCommissionApprovalAccess"
);

function run(platformUser, body = {}) {
  let nextCalls = 0;

  const req = { platformUser, body };

  const res = {
    headers: {},
    statusCode: 200,
    response: null,
    set(key, value) {
      this.headers[key] = value;
      return this;
    },
    status(value) {
      this.statusCode = value;
      return this;
    },
    json(value) {
      this.response = value;
      return this;
    },
  };

  requireMarketplaceCommissionApprovalOwner(
    req, res, () => { nextCalls += 1; }
  );

  return { req, res, nextCalls };
}

const owner = {
  id: "platform-owner-1",
  role: "PLATFORM_OWNER",
  isActive: true,
};

test("missing platform authentication is denied", () => {
  const result = run(undefined);
  assert.equal(result.res.statusCode, 401);
  assert.equal(result.nextCalls, 0);
});

test("platform admin cannot approve commissions", () => {
  const result = run({ ...owner, role: "PLATFORM_ADMIN" });
  assert.equal(result.res.statusCode, 403);
  assert.equal(result.nextCalls, 0);
});

test("platform support cannot approve commissions", () => {
  const result = run({ ...owner, role: "PLATFORM_SUPPORT" });
  assert.equal(result.res.statusCode, 403);
  assert.equal(result.nextCalls, 0);
});

test("inactive platform owner is denied", () => {
  const result = run({ ...owner, isActive: false });
  assert.equal(result.res.statusCode, 403);
  assert.equal(result.nextCalls, 0);
});

test("unverified owner activity is denied", () => {
  const result = run({
    id: "platform-owner-1",
    role: "PLATFORM_OWNER",
  });
  assert.equal(result.res.statusCode, 403);
});

test("invalid platform user identifiers are denied", () => {
  for (const id of [null, 0, "", "invalid id", {}]) {
    const result = run({ ...owner, id });
    assert.equal(result.res.statusCode, 403);
    assert.equal(result.nextCalls, 0);
  }
});

test("client cannot select the approving account", () => {
  const result = run(owner, {
    approvedByPlatformUserId: "platform-owner-2",
  });

  assert.equal(result.res.statusCode, 403);
  assert.equal(result.nextCalls, 0);
});

test("client cannot supply even a matching approver", () => {
  const result = run(owner, {
    approvedByPlatformUserId: owner.id,
  });

  assert.equal(result.res.statusCode, 403);
  assert.equal(result.nextCalls, 0);
});

test("active owner receives review-only context", () => {
  const result = run(owner, {
    tenantId: "seller-1",
  });

  assert.equal(result.nextCalls, 1);
  assert.equal(result.res.statusCode, 200);

  assert.deepEqual(
    result.req.marketplaceCommissionApprovalActor,
    {
      platformUserId: owner.id,
      role: "PLATFORM_OWNER",
      transactionRevalidationRequired: true,
      approvalAuthorized: false,
    }
  );

  assert.ok(
    Object.isFrozen(
      result.req.marketplaceCommissionApprovalActor
    )
  );
});

test("responses are never cacheable", () => {
  const rejected = run(undefined);
  const accepted = run(owner);

  assert.equal(
    rejected.res.headers["Cache-Control"], "no-store"
  );
  assert.equal(
    accepted.res.headers["Cache-Control"], "no-store"
  );
});
