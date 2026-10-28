"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
  createSubscriptionReceiptEligibility,
} = require("../src/modules/notifications/subscriptionReceiptEligibility");

function fixture({
  tenantStatus = "ACTIVE",
  owners = [
    {
      id: "owner1",
      email: "owner@example.com",
      role: "OWNER",
      isActive: true,
      tenantId: "tenant1",
    },
  ],
} = {}) {
  let ownerQueries = 0;

  const prisma = {
    tenant: {
      async findUnique({ where }) {
        assert.equal(where.id, "tenant1");

        return tenantStatus === "MISSING"
          ? null
          : {
              id: "tenant1",
              status: tenantStatus,
            };
      },
    },
    user: {
      async findMany({ where }) {
        ownerQueries++;

        assert.equal(where.tenantId, "tenant1");
        assert.equal(where.role, "OWNER");
        assert.equal(where.isActive, true);

        return owners.filter(user =>
          user.tenantId === where.tenantId &&
          user.role === where.role &&
          user.isActive === where.isActive
        );
      },
    },
  };

  return {
    check: createSubscriptionReceiptEligibility({ prisma }),
    ownerQueries: () => ownerQueries,
  };
}

function verify(f, recipientEmail = "owner@example.com") {
  return f.check({
    tenantId: "tenant1",
    recipientEmail,
  });
}

test("active matching owner may receive payment receipt", async () => {
  assert.equal(await verify(fixture()), true);
});

test("suspended business cannot receive payment receipt", async () => {
  const f = fixture({ tenantStatus: "SUSPENDED" });

  assert.equal(await verify(f), false);
  assert.equal(f.ownerQueries(), 0);
});

test("missing business cannot receive payment receipt", async () => {
  assert.equal(
    await verify(fixture({ tenantStatus: "MISSING" })),
    false
  );
});

test("deactivated owner cannot receive payment receipt", async () => {
  const f = fixture({
    owners: [{
      id: "owner1",
      email: "owner@example.com",
      role: "OWNER",
      isActive: false,
      tenantId: "tenant1",
    }],
  });

  assert.equal(await verify(f), false);
});

test("former owner cannot receive payment receipt", async () => {
  const f = fixture({
    owners: [{
      id: "owner1",
      email: "owner@example.com",
      role: "ADMIN",
      isActive: true,
      tenantId: "tenant1",
    }],
  });

  assert.equal(await verify(f), false);
});

test("email change invalidates previously queued recipient", async () => {
  const f = fixture({
    owners: [{
      id: "owner1",
      email: "new@example.com",
      role: "OWNER",
      isActive: true,
      tenantId: "tenant1",
    }],
  });

  assert.equal(await verify(f), false);
});

test("owner of another business cannot receive receipt", async () => {
  const f = fixture({
    owners: [{
      id: "owner2",
      email: "owner@example.com",
      role: "OWNER",
      isActive: true,
      tenantId: "tenant2",
    }],
  });

  assert.equal(await verify(f), false);
});

test("matching recipient can be any active owner", async () => {
  const f = fixture({
    owners: [
      {
        id: "owner1",
        email: "first@example.com",
        role: "OWNER",
        isActive: true,
        tenantId: "tenant1",
      },
      {
        id: "owner2",
        email: "second@example.com",
        role: "OWNER",
        isActive: true,
        tenantId: "tenant1",
      },
    ],
  });

  assert.equal(await verify(f, "SECOND@example.com"), true);
});

test("invalid recipient or tenant is rejected", async () => {
  const f = fixture();

  assert.equal(await verify(f, "invalid-address"), false);
  assert.equal(
    await f.check({
      tenantId: "",
      recipientEmail: "owner@example.com",
    }),
    false
  );

  assert.equal(f.ownerQueries(), 0);
});

test("missing database dependencies fail closed", () => {
  assert.throws(
    () => createSubscriptionReceiptEligibility({ prisma: {} }),
    /Receipt eligibility dependencies required/
  );
});
