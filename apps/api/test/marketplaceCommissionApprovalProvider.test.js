"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
  createMarketplaceCommissionApprovalProvider,
} = require(
  "../src/modules/marketplace/marketplaceCommissionApprovalProvider"
);

const {
  executeMarketplaceCommissionApproval,
} = require(
  "../src/modules/marketplace/marketplaceCommissionApprovalExecutor"
);

const ROLE = "storvex_marketplace_approval_executor";

const financialUrl =
  `postgresql://${ROLE}:fictional-secret@db.example.test:5432/storvex?sslmode=verify-full`;

const applicationUrl =
  "postgresql://storvex_user:fictional-app-secret@db.example.test:5432/storvex";

function mockPrisma({
  dbRole = ROLE,
  sessionRole = ROLE,
  isSuperuser = false,
  bypassesRls = false,
  approvalResult = [{ policyId: "policy-1" }],
} = {}) {
  const calls = [];

  class MockPrismaClient {
    constructor(config) {
      calls.push({ type: "constructor", config });
    }

    async $transaction(callback, options) {
      calls.push({ type: "transaction", options });

      return callback({
        async $queryRaw(strings, ...values) {
          const sql = strings.join("?");

          if (sql.includes("pg_catalog.pg_roles")) {
            return [{
              dbRole,
              sessionRole,
              isSuperuser,
              bypassesRls,
            }];
          }

          calls.push({
            type: "approval-query",
            sql,
            values,
          });

          return approvalResult;
        },
      });
    }

    async $disconnect() {
      calls.push({ type: "disconnect" });
    }
  }

  return { MockPrismaClient, calls };
}

function create(mock, overrides = {}) {
  return createMarketplaceCommissionApprovalProvider({
    financialUrl,
    applicationUrl,
    PrismaClientClass: mock.MockPrismaClient,
    ...overrides,
  });
}

const actor = Object.freeze({
  platformUserId: "owner-1",
  role: "PLATFORM_OWNER",
  transactionRevalidationRequired: true,
  approvalAuthorized: false,
});

async function approve(provider) {
  return executeMarketplaceCommissionApproval({
    transactionProvider: provider.transactionProvider,
    actor,
    policyId: "policy-1",
    effectiveFrom: new Date("2030-01-01T00:00:00Z"),
  });
}

test("creates separate Prisma client with dedicated URL", () => {
  const mock = mockPrisma();
  create(mock);

  assert.deepEqual(mock.calls[0].config, {
    datasources: { db: { url: financialUrl } },
  });
});

test("ordinary application credentials are rejected", () => {
  const mock = mockPrisma();

  assert.throws(() => create(mock, {
    financialUrl: applicationUrl,
  }));

  assert.equal(mock.calls.length, 0);
});

test("protected owner role cannot act as executor", () => {
  const mock = mockPrisma();

  const url = new URL(financialUrl);
  url.username = "storvex_marketplace_policy_owner";

  assert.throws(() => create(mock, {
    financialUrl: url.toString(),
  }));

  assert.equal(mock.calls.length, 0);
});

test("TLS verification cannot be disabled", () => {
  const mock = mockPrisma();

  assert.throws(() => create(mock, {
    financialUrl: financialUrl.replace(
      "verify-full", "disable"
    ),
  }));

  assert.equal(mock.calls.length, 0);
});

test("different database paths are rejected", () => {
  const mock = mockPrisma();

  // Modify the parsed database pathname, not the
  // similarly named username in the connection URL.
  const url = new URL(applicationUrl);
  url.pathname = "/another_database";

  assert.equal(url.pathname, "/another_database");

  assert.throws(() => create(mock, {
    applicationUrl: url.toString(),
  }));

  assert.equal(mock.calls.length, 0);
});

test("different database hosts are rejected", () => {
  const mock = mockPrisma();

  const url = new URL(applicationUrl);
  url.hostname = "other-db.example.test";

  assert.throws(() => create(mock, {
    applicationUrl: url.toString(),
  }));

  assert.equal(mock.calls.length, 0);
});

test("unsupported Prisma constructor is rejected", () => {
  assert.throws(() =>
    createMarketplaceCommissionApprovalProvider({
      financialUrl,
      applicationUrl,
      PrismaClientClass: null,
    })
  );
});

test("verified dedicated role can invoke approval query", async () => {
  const mock = mockPrisma();
  const provider = create(mock);

  const result = await approve(provider);

  assert.equal(result.approvalRecorded, true);
  assert.equal(result.financialOperationsEnabled, false);

  assert.ok(mock.calls.some(
    call => call.type === "approval-query"
  ));

  const tx = mock.calls.find(
    call => call.type === "transaction"
  );

  assert.ok(tx.options.timeout <= 10000);
});

for (const [name, options] of [
  ["wrong database role", { dbRole: "storvex_user" }],
  ["wrong session role", { sessionRole: "postgres" }],
  ["superuser connection", { isSuperuser: true }],
  ["BYPASSRLS connection", { bypassesRls: true }],
]) {
  test(`${name} cannot execute approval`, async () => {
    const mock = mockPrisma(options);
    const provider = create(mock);

    await assert.rejects(approve(provider));

    assert.equal(
      mock.calls.some(
        call => call.type === "approval-query"
      ),
      false
    );
  });
}

test("disconnected provider refuses new transactions", async () => {
  const mock = mockPrisma();
  const provider = create(mock);

  await provider.disconnect();
  await assert.rejects(approve(provider));

  assert.equal(
    mock.calls.filter(
      call => call.type === "disconnect"
    ).length,
    1
  );
});

test("transaction timeouts cannot exceed limits", async () => {
  const mock = mockPrisma();
  const provider = create(mock);

  await provider.transactionProvider.$transaction(
    async () => true,
    { maxWait: 99999, timeout: 99999 }
  );

  const tx = mock.calls.find(
    call => call.type === "transaction"
  );

  assert.equal(tx.options.maxWait, 3000);
  assert.equal(tx.options.timeout, 10000);
});
