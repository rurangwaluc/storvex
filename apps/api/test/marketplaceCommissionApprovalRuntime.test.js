"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
  createMarketplaceCommissionApprovalRuntime,
} = require(
  "../src/modules/marketplace/marketplaceCommissionApprovalRuntime"
);

const financialUrl =
  "postgresql://storvex_marketplace_approval_executor:fictional-password@localhost:5432/storvex_test?sslmode=verify-full";

const applicationUrl =
  "postgresql://storvex_user:fictional-password@localhost:5432/storvex_test";

const platformJwtSecret = "fictional-platform-jwt-secret-for-testing-only";
const proofSigningKey = Buffer.alloc(32, 0x71);

function reader() {
  return {
    platformUser: {
      async findUnique() {
        return null;
      },
    },
    marketplaceCommissionPolicy: {
      async findUnique() {
        return null;
      },
    },
  };
}

class FakePrismaClient {
  constructor(options) {
    this.options = options;
    this.disconnected = false;
  }

  async $transaction(callback) {
    return callback({
      async $queryRaw() {
        return [{
          dbRole: "storvex_marketplace_approval_executor",
          sessionRole: "storvex_marketplace_approval_executor",
          isSuperuser: false,
          bypassesRls: false,
        }];
      },
    });
  }

  async $disconnect() {
    this.disconnected = true;
  }
}

function create(overrides = {}) {
  return createMarketplaceCommissionApprovalRuntime({
    platformJwtSecret,
    proofSigningKey,
    reader: reader(),
    financialUrl,
    applicationUrl,
    PrismaClientClass: FakePrismaClient,
    ...overrides,
  });
}

test("runtime requires explicit secure credentials", () => {
  assert.throws(
    () => createMarketplaceCommissionApprovalRuntime(),
  );
});

test("ordinary database role cannot become approval executor", () => {
  assert.throws(
    () => create({
      financialUrl: applicationUrl,
    }),
  );
});

test("approval runtime remains unmounted and financial operations disabled", async () => {
  const runtime = create();

  assert.equal(typeof runtime.handler, "function");
  assert.equal(runtime.mounted, false);
  assert.equal(runtime.financialOperationsEnabled, false);
  assert.ok(Object.isFrozen(runtime));

  await runtime.disconnect();
});

test("invalid policy authority cannot initialize approval runtime", () => {
  assert.throws(
    () => create({
      reader: {},
    }),
  );
});

test("unverified TLS cannot initialize protected runtime", () => {
  assert.throws(
    () => create({
      financialUrl: financialUrl.replace(
        "sslmode=verify-full",
        "sslmode=disable"
      ),
    }),
  );
});
