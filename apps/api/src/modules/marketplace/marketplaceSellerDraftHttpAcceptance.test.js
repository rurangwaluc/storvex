"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const express = require("express");

const {
  createBusinessAccessGuard
} = require("../auth/businessAccess.guard");

const {
  requireMarketplaceFinancialOwner
} = require("./marketplaceFinancialOwnerGuard");

const {
  createSellerDraftRegistration
} = require("./marketplaceSellerDraftRegistration");

const TOKEN = "a".repeat(64);

async function requestDraft({
  cookie = `storvex_account_session=${TOKEN}`,
  role = "OWNER",
  accountStatus = "ACTIVE",
  membershipStatus = "ACTIVE",
  tenantStatus = "ACTIVE",
  routeTenant = "tenant_123",
  body = {},
  enabled = true
} = {}) {
  let registrations = 0;

  const db = {
    storvexAccount: {
      findUnique: async () => ({
        id: "account_123",
        status: accountStatus,
        emailVerifiedAt: new Date()
      })
    },
    storvexBusinessMembership: {
      findUnique: async () => ({
        id: "membership_123",
        accountId: "account_123",
        tenantId: "tenant_123",
        role,
        status: membershipStatus,
        tenant: {
          id: "tenant_123",
          status: tenantStatus
        }
      })
    }
  };

  const sessions = {
    authenticate: async token =>
      token === TOKEN
        ? { accountId: "account_123" }
        : null
  };

  const app = express();

  app.post(
    "/operator/tenants/:tenantId/seller-subaccount/draft",
    express.json({limit: "2kb", strict: true}),
    createBusinessAccessGuard({
      prisma: db,
      accountSessions: sessions
    }),
    requireMarketplaceFinancialOwner,
    createSellerDraftRegistration({
      enabled: () => enabled,
      tenantReader: async id => ({
        id,
        status: tenantStatus,
        countryCode: "RW",
        currencyCode: "RWF"
      }),
      registerDraft: async input => {
        registrations++;

        assert.deepEqual(input, {
          accountId: "account_123",
          membershipId: "membership_123",
          tenantId: "tenant_123",
          sessionTokenId: require("node:crypto")
            .createHash("sha256")
            .update(TOKEN)
            .digest("hex")
        });

        return {
          id: "draft_123",
          tenantId: "tenant_123",
          status: "DRAFT",
          created: true,
          reviewOnly: true,
          financialOperationsEnabled: false
        };
      }
    })
  );

  const server = await new Promise((resolve, reject) => {
    const listener = app.listen(0, "127.0.0.1");
    listener.once("listening", () => resolve(listener));
    listener.once("error", reject);
  });

  try {
    const response = await fetch(
      `http://127.0.0.1:${server.address().port}` +
      `/operator/tenants/${routeTenant}/seller-subaccount/draft`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(cookie === null ? {} : {Cookie: cookie})
        },
        body: JSON.stringify(body)
      }
    );

    return {
      status: response.status,
      data: await response.json(),
      registrations
    };
  } finally {
    await new Promise((resolve, reject) =>
      server.close(error =>
        error ? reject(error) : resolve()
      )
    );
  }
}

test("real HTTP middleware accepts active OWNER", async () => {
  const r = await requestDraft();
  assert.equal(r.status, 201);
  assert.equal(r.data.status, "DRAFT");
  assert.equal(r.registrations, 1);
});

test("missing session denied", async () => {
  const r = await requestDraft({cookie: null});
  assert.equal(r.status, 401);
  assert.equal(r.registrations, 0);
});

test("duplicate session cookies denied", async () => {
  const r = await requestDraft({
    cookie:
      `storvex_account_session=${TOKEN}; ` +
      `storvex_account_session=${TOKEN}`
  });
  assert.equal(r.status, 401);
  assert.equal(r.registrations, 0);
});

test("MANAGER cannot register payout account", async () => {
  const r = await requestDraft({role: "MANAGER"});
  assert.equal(r.status, 403);
  assert.equal(r.registrations, 0);
});

test("cross-tenant registration denied", async () => {
  const r = await requestDraft({
    routeTenant: "tenant_other"
  });
  assert.equal(r.status, 403);
  assert.equal(r.registrations, 0);
});

test("inactive account denied", async () => {
  const r = await requestDraft({
    accountStatus: "SUSPENDED"
  });
  assert.equal(r.status, 403);
  assert.equal(r.registrations, 0);
});

test("inactive membership denied", async () => {
  const r = await requestDraft({
    membershipStatus: "SUSPENDED"
  });
  assert.equal(r.status, 403);
  assert.equal(r.registrations, 0);
});

test("inactive tenant denied", async () => {
  const r = await requestDraft({
    tenantStatus: "SUSPENDED"
  });
  assert.equal(r.status, 403);
  assert.equal(r.registrations, 0);
});

test("browser provider identity denied", async () => {
  const r = await requestDraft({
    body: {providerSubaccountId: "RS_FAKE123456789012"}
  });
  assert.equal(r.status, 400);
  assert.equal(r.registrations, 0);
});

test("browser financial activation denied", async () => {
  const r = await requestDraft({
    body: {payoutEnabled: true}
  });
  assert.equal(r.status, 400);
  assert.equal(r.registrations, 0);
});

test("feature disabled denies registration", async () => {
  const r = await requestDraft({enabled: false});
  assert.equal(r.status, 503);
  assert.equal(r.registrations, 0);
});
