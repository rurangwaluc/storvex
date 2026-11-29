"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
  inspectMarketplacePaymentIntentAuthorization,
} = require(
  "../src/modules/marketplace/marketplacePaymentIntentAuthorization"
);

test("missing authorization dependencies fail closed", async () => {
  await assert.rejects(
    inspectMarketplacePaymentIntentAuthorization(),
    {
      code: "MARKETPLACE_PAYMENT_INTENT_AUTHORIZATION_DENIED",
    }
  );
});

test("cross-tenant authorization fails closed", async () => {
  await assert.rejects(
    inspectMarketplacePaymentIntentAuthorization({
      owner: {
        tenantId: "tenant-a",
      },
      tenantId: "tenant-b",
    }),
    {
      code: "MARKETPLACE_PAYMENT_INTENT_AUTHORIZATION_DENIED",
    }
  );
});

test("unverified transaction cannot authorize creation", async () => {
  await assert.rejects(
    inspectMarketplacePaymentIntentAuthorization({
      tx: {},
      owner: {
        tenantId: "tenant-a",
      },
      tenantId: "tenant-a",
      sessionToken: "invalid",
    }),
    {
      code: "MARKETPLACE_PAYMENT_INTENT_AUTHORIZATION_DENIED",
    }
  );
});
