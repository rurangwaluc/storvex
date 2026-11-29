"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
  createSellerDraftRegistration
} = require("./marketplaceSellerDraftRegistration");

const owner = Object.freeze({
  accountId: "account_123",
  membershipId: "membership_123",
  tenantId: "tenant_123"
});

function harness({
  active = true,
  body = {},
  actor = owner,
  tenantId = "tenant_123",
  enabled = true,
  failDb = false
} = {}) {
  let writes = 0;

  const handler = createSellerDraftRegistration({
    enabled: () => enabled,
    tenantReader: async id => ({
      id,
      status: active ? "ACTIVE" : "SUSPENDED",
      countryCode: "RW",
      currencyCode: "RWF"
    }),
    registerDraft: async input => {
      writes++;
      assert.equal(input.accountId, owner.accountId);
      assert.equal(input.membershipId, owner.membershipId);
      assert.equal(input.tenantId, owner.tenantId);
      assert.equal(
        input.sessionTokenId,
        require("node:crypto")
          .createHash("sha256")
          .update("a".repeat(64))
          .digest("hex")
      );

      if (failDb) throw new Error("DATABASE_UNAVAILABLE");

      return {
        id: "draft_123",
        tenantId: input.tenantId,
        status: "DRAFT",
        created: true,
        reviewOnly: true,
        financialOperationsEnabled: false
      };
    }
  });

  const res = {
    statusCode: 200,
    set() { return this; },
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(data) {
      this.data = data;
      return this;
    }
  };

  return {
    run: async () => {
      await handler({
        marketplaceFinancialOwner: actor,
        params: { tenantId },
        headers: {
          cookie: "storvex_account_session=" + "a".repeat(64)
        },
        body
      }, res);
      return res;
    },
    writes: () => writes
  };
}

test("valid OWNER draft registration", async () => {
  const h = harness();
  const r = await h.run();
  assert.equal(r.statusCode, 201);
  assert.equal(r.data.status, "DRAFT");
  assert.equal(h.writes(), 1);
});

test("disabled by default policy", async () => {
  const h = harness({enabled: false});
  assert.equal((await h.run()).statusCode, 503);
  assert.equal(h.writes(), 0);
});

test("cross-tenant denied", async () => {
  const h = harness({tenantId: "another_tenant"});
  assert.equal((await h.run()).statusCode, 403);
  assert.equal(h.writes(), 0);
});

test("missing OWNER denied", async () => {
  const h = harness({actor: null});
  assert.equal((await h.run()).statusCode, 403);
  assert.equal(h.writes(), 0);
});

test("inactive tenant denied", async () => {
  const h = harness({active: false});
  assert.equal((await h.run()).statusCode, 403);
  assert.equal(h.writes(), 0);
});

test("browser-controlled provider identity denied", async () => {
  const h = harness({body: {providerSubaccountId: "RS_FAKE"}});
  assert.equal((await h.run()).statusCode, 400);
  assert.equal(h.writes(), 0);
});

test("database failure closes registration", async () => {
  const h = harness({failDb: true});
  const r = await h.run();
  assert.equal(r.statusCode, 503);
  assert.equal(h.writes(), 1);
});
