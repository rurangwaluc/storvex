"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const {
  readOperationalSnapshot,
} = require("../src/modules/marketplace/marketplaceBE11ReportingPipeline");

const root = path.join(__dirname, "../src/modules/marketplace");

const route = fs.readFileSync(
  path.join(root, "marketplaceBE11Operational.routes.js"),
  "utf8"
);

const user = {
  id: "owner_a",
  tenantId: "tenant_a",
  tokenId: "token_a",
  sessionId: "session_a",
  role: "OWNER",
  normalizedRole: "OWNER",
  isOwner: true,
  platform: false,
};

function fixture({ revoked = false, role = "OWNER" } = {}) {
  const expiresAt = new Date(Date.now() + 60000);
  let calls = 0;
  let transactionActive = false;

  const tx = {
    user: {
      findFirst: async () => ({
        id: user.id,
        tenantId: user.tenantId,
        role,
        isActive: true,
      }),
    },
    userSession: {
      findFirst: async () => ({
        id: user.sessionId,
        isRevoked: revoked,
        expiresAt,
      }),
    },
    tenant: {
      findUnique: async () => ({
        id: user.tenantId,
        status: "ACTIVE",
      }),
    },
    $queryRaw: async () => {
      assert.equal(transactionActive, true);
      calls++;

      if (calls === 1) {
        return [{
          userId: user.id,
          tenantId: user.tenantId,
          role,
          active: true,
          revoked,
          expiresAt,
          tenantStatus: "ACTIVE",
        }];
      }

      assert.equal(calls, 2);

      return [{
        reservations: 4n,
        manual_reviews: 1n,
        deferred_retries: 0n,
        reconciliation_mismatches: 1n,
        pending_reconciliations: 0n,
        review_jobs: 1n,
        claimed_reviews: 0n,
      }];
    },
  };

  return {
    getCalls: () => calls,
    prisma: {
      $transaction: async callback => {
        transactionActive = true;
        try {
          return await callback(tx);
        } finally {
          transactionActive = false;
        }
      },
    },
  };
}

test("authorization locks and report read share one transaction", async () => {
  const f = fixture();
  const result = await readOperationalSnapshot({
    user,
    prisma: f.prisma,
  });

  assert.equal(f.getCalls(), 2);
  assert.equal(result.reservations, 4);
  assert.equal(result.reconciliationMismatches, 1);
  assert.equal(result.alerts[0].severity, "critical");
  assert.equal(result.financialOperationsEnabled, false);
  assert.equal(result.automaticRetryEnabled, false);
});

test("revocation prevents authorization lock and report query", async () => {
  const f = fixture({ revoked: true });

  await assert.rejects(
    readOperationalSnapshot({
      user,
      prisma: f.prisma,
    }),
    /BE11_AUTHORIZATION_DENIED/
  );

  // Initial authoritative session revalidation rejects revocation
  // before either the locking query or the operational report runs.
  assert.equal(f.getCalls(), 0);
});

test("owner demotion prevents the report query", async () => {
  const f = fixture({ role: "MANAGER" });

  await assert.rejects(
    readOperationalSnapshot({
      user,
      prisma: f.prisma,
    }),
    /BE11_AUTHORIZATION_DENIED/
  );

  assert.equal(f.getCalls(), 0);
});

test("public reporting stays disabled until protected runtime approval", () => {
  assert.match(route, /BE11_REPORT_NOT_ENABLED/);
  assert.match(route, /STORVEX_BE11_RECOVERY_ENABLED/);
  assert.doesNotMatch(route, /providerTransfersEnabled:\s*true/);
});

test("reporting activation is server-only and explicitly gated", () => {
  assert.match(
    route,
    /process\.env\.STORVEX_BE11_REPORTING_ENABLED !== "true"/
  );
  assert.match(route, /protectedReportingImplementation\(req, res\)/);
  assert.match(route, /BE11_REPORT_NOT_ENABLED/);
  assert.doesNotMatch(
    route,
    /req\.(?:body|query|headers)\.(?:enabled|activate|reportingEnabled)/
  );
});

test("enabled reporting invokes transaction-safe authorization", () => {
  assert.match(route, /readOperationalSnapshot\(\{/);
  assert.match(route, /user: req\.user/);
  assert.match(route, /BE11_REPORT_UNAVAILABLE/);
  assert.match(route, /STORVEX_BE11_RECOVERY_ENABLED/);
});

test("HTTP reporting requires a separate restricted client", () => {
  assert.match(route, /reportPrisma: getReportingClient\(\)/);
  assert.match(route, /STORVEX_BE11_REPORT_DATABASE_URL/);
  assert.match(route, /BE11_REPORT_CONNECTION_UNAVAILABLE/);
  assert.match(route, /BE11_REPORT_NOT_ENABLED/);
});

test("reporting pipeline verifies the database login role", () => {
  const fs = require("node:fs");
  const path = require("node:path");
  const source = fs.readFileSync(
    path.join(
      __dirname,
      "../src/modules/marketplace/marketplaceBE11ReportingPipeline.js"
    ),
    "utf8"
  );

  assert.match(source, /SELECT current_user::text AS role/);
  assert.match(source, /storvex_be11_report_login/);
  assert.match(source, /reportPrisma\.\$queryRaw/);
  assert.match(source, /withLockedReportingAuthorization/);
});


test("HTTP reporting requires restricted persistent audit", () => {
  assert.match(
    route,
    /auditPrisma: getOperationalAuditClient\(\)/
  );
  assert.match(
    route,
    /STORVEX_BE11_AUDIT_DATABASE_URL/
  );
  assert.match(
    route,
    /BE11_AUDIT_CONNECTION_UNAVAILABLE/
  );
});

test("restricted login and persistent audit execute together", async () => {
  const f = fixture();
  const calls = [];

  const reportPrisma = {
    async $queryRaw(strings, ...params) {
      const sql = strings.join("?");

      if (sql.includes("current_user")) {
        return [{ role: "storvex_be11_report_login" }];
      }

      assert.match(sql, /marketplaceBE11ReadOperationalCounts/);
      assert.deepEqual(params, ["tenant_a"]);

      return [{
        reservations: 4n,
        manual_reviews: 1n,
        deferred_retries: 0n,
        reconciliation_mismatches: 1n,
        pending_reconciliations: 0n,
        review_jobs: 1n,
        claimed_reviews: 0n,
      }];
    },
  };

  const auditPrisma = {
    async $queryRaw(strings, ...params) {
      const sql = strings.join("?");

      if (sql.includes("current_user")) {
        return [{ role: "storvex_be11_audit_login" }];
      }

      assert.match(sql, /marketplaceBE11AppendOperationalEvidence/);
      calls.push(params);

      return [{
        marketplaceBE11AppendOperationalEvidence: null,
      }];
    },
  };

  const result = await readOperationalSnapshot({
    user,
    prisma: f.prisma,
    reportPrisma,
    auditPrisma,
  });

  assert.equal(result.reservations, 4);
  assert.equal(result.reconciliationMismatches, 1);
  assert.equal(result.automaticRetryEnabled, false);
  assert.equal(result.automaticPayoutEnabled, false);
  assert.equal(calls.length, 1);
  assert.equal(calls[0][1], "tenant_a");
  assert.equal(calls[0][2], "owner_a");
  assert.equal(calls[0][3], "session_a");
  assert.equal(calls[0][4], "token_a");
  assert.equal(calls[0][6], "BE11_REPORT_READ");
  assert.equal(calls[0][8], "BE11_RECONCILIATION_MISMATCH");
  assert.equal(calls[0][9], "critical");
});

test("failed persistent audit prevents successful reporting", async () => {
  const f = fixture();
  const reportPrisma = {
    async $queryRaw(strings) {
      const sql = strings.join("?");

      if (sql.includes("current_user")) {
        return [{ role: "storvex_be11_report_login" }];
      }

      return [{
        reservations: 0n,
        manual_reviews: 0n,
        deferred_retries: 0n,
        reconciliation_mismatches: 0n,
        pending_reconciliations: 0n,
        review_jobs: 0n,
        claimed_reviews: 0n,
      }];
    },
  };

  const auditPrisma = {
    async $queryRaw(strings) {
      if (strings.join("?").includes("current_user")) {
        return [{ role: "storvex_be11_audit_login" }];
      }

      throw new Error("AUDIT_DATABASE_UNAVAILABLE");
    },
  };

  await assert.rejects(
    readOperationalSnapshot({
      user,
      prisma: f.prisma,
      reportPrisma,
      auditPrisma,
    }),
    /AUDIT_DATABASE_UNAVAILABLE/
  );
});

test("revoked session never reaches restricted database connections", async () => {
  const f = fixture({ revoked: true });
  let reached = false;

  const restricted = {
    async $queryRaw() {
      reached = true;
      throw new Error("MUST_NOT_EXECUTE");
    },
  };

  await assert.rejects(
    readOperationalSnapshot({
      user,
      prisma: f.prisma,
      reportPrisma: restricted,
      auditPrisma: restricted,
    }),
    /BE11_AUTHORIZATION_DENIED/
  );

  assert.equal(reached, false);
});


test("BE11_AUDIT_ACTOR_SESSION requires authoritative identity", () => {
  const sql = fs.readFileSync(
    path.join(root, "marketplaceBE11PersistentOperations.sql"),
    "utf8"
  );

  assert.match(sql, /BE11_EVIDENCE_ACTOR_DENIED/);
  assert.match(sql, /sess\."tokenId" = p_token/);
  assert.match(sql, /sess\."isRevoked" = false/);
  assert.match(sql, /sess\."expiresAt" > transaction_timestamp\(\)/);
  assert.match(sql, /u\.role::text = 'OWNER'/);
  assert.match(sql, /tenant\.status::text = 'ACTIVE'/);
  assert.match(sql, /p_event_code <> 'BE11_REPORT_READ'/);
  assert.match(sql, /p_subject <> 'report'/);

  const pipeline = fs.readFileSync(
    path.join(root, "marketplaceBE11ReportingPipeline.js"),
    "utf8"
  );

  assert.match(pipeline, /\$\{user\.sessionId\}/);
  assert.match(pipeline, /\$\{user\.tokenId\}/);
});


test("BE11 authenticated HTTP owner access and fail-closed behavior", async () => {
  const http = require("node:http");
  const express = require("express");
  const jwt = require("jsonwebtoken");

  const dbPath = require.resolve("../src/config/database");
  const prismaPath = require.resolve("@prisma/client");
  const routePath = require.resolve(
    "../src/modules/marketplace/marketplaceBE11Operational.routes"
  );
  const authPath = require.resolve("../src/middlewares/authenticate");

  const previous = new Map(
    [dbPath, prismaPath, routePath, authPath]
      .map(key => [key, require.cache[key]])
  );

  const envNames = [
    "JWT_SECRET",
    "DATABASE_URL",
    "STORVEX_BE11_REPORT_DATABASE_URL",
    "STORVEX_BE11_AUDIT_DATABASE_URL",
    "STORVEX_BE11_REPORTING_ENABLED",
    "STORVEX_BE11_RECOVERY_DATABASE_URL",
    "STORVEX_BE11_RECOVERY_ENABLED",
  ];

  const environment = new Map(
    envNames.map(name => [name, process.env[name]])
  );

  const SECRET = "be11-fictional-http-integration-secret";
  const expiresAt = new Date(Date.now() + 120000);

  const state = {
    role: "OWNER",
    active: true,
    revoked: false,
    tenant: "ACTIVE",
    auditWrites: 0,
    reportReads: 0,
    recoveryWrites: 0,
  };

  process.env.JWT_SECRET = SECRET;
  process.env.DATABASE_URL =
    "postgresql://primary:fictional@localhost/be11_fixture";
  process.env.STORVEX_BE11_REPORT_DATABASE_URL =
    "postgresql://report:fictional@localhost/be11_fixture";
  process.env.STORVEX_BE11_AUDIT_DATABASE_URL =
    "postgresql://audit:fictional@localhost/be11_fixture";
  process.env.STORVEX_BE11_REPORTING_ENABLED = "false";
  process.env.STORVEX_BE11_RECOVERY_ENABLED = "false";
  process.env.STORVEX_BE11_RECOVERY_DATABASE_URL =
    "postgresql://recovery:fictional@localhost/be11_fixture";

  const record = {
    id: "owner_a",
    tenantId: "tenant_a",
    role: state.role,
    isActive: true,
  };

  const database = {
    user: {
      async findFirst({ where }) {
        if (
          where.id !== "owner_a" ||
          where.tenantId !== "tenant_a"
        ) return null;

        return {
          ...record,
          role: state.role,
          isActive: state.active,
        };
      },
    },
    userSession: {
      async findFirst({ where }) {
        if (
          where.userId !== "owner_a" ||
          where.tenantId !== "tenant_a" ||
          where.tokenId !== "token_a"
        ) return null;

        return {
          id: "session_a",
          isRevoked: state.revoked,
          expiresAt,
          lastSeenAt: new Date(),
        };
      },
    },
    tenant: {
      async findUnique({ where }) {
        if (where.id !== "tenant_a") return null;
        return {
          id: "tenant_a",
          status: state.tenant,
          mainBranchId: "branch_a",
        };
      },
    },
    branch: {
      async findFirst({ where }) {
        if (
          where.id !== "branch_a" ||
          where.tenantId !== "tenant_a"
        ) return null;

        return {
          id: "branch_a",
          tenantId: "tenant_a",
          name: "Test Main Branch",
          code: "MAIN",
          type: "MAIN",
          status: "ACTIVE",
          isMain: true,
        };
      },
    },
    userBranchAssignment: {
      async findMany() {
        return [];
      },
    },
    async $transaction(callback) {
      return callback({
        ...database,
        async $queryRaw(strings, ...values) {
          const sql = strings.join("?");

          assert.match(sql, /FOR SHARE OF u, s, t/);
          assert.deepEqual(
            values,
            ["owner_a", "tenant_a", "session_a", "token_a"]
          );

          return [{
            userId: "owner_a",
            tenantId: "tenant_a",
            role: state.role,
            active: state.active,
            revoked: state.revoked,
            expiresAt,
            tenantStatus: state.tenant,
          }];
        },
      });
    },
  };

  class FixturePrismaClient {
    constructor({ datasources }) {
      this.url = datasources.db.url;
    }

    async $queryRaw(strings, ...values) {
      const sql = strings.join("?");

      if (sql.includes("current_user")) {
        return [{
          role: this.url.includes("recovery:") ?
            "storvex_be11_recovery_login" :
            this.url.includes("report:") ?
              "storvex_be11_report_login" :
              "storvex_be11_audit_login",
        }];
      }

      if (this.url.includes("recovery:")) {
        assert.match(
          sql,
          /marketplaceBE11Authorized(?:Record|Claim)Review/
        );
        assert.equal(values[0], "tenant_a");
        state.recoveryWrites++;

        if (sql.includes("AuthorizedRecordReview")) {
          assert.equal(values[8], "owner_a");
          assert.equal(values[10], "session_a");
          assert.equal(values[11], "token_a");

          return [{
            disposition: "NEW",
            job_id: values[3],
            decision_id: values[5],
          }];
        }

        assert.equal(values[4], "owner_a");
        assert.equal(values[5], "session_a");
        assert.equal(values[6], "token_a");

        return [{
          disposition: "NEW",
          claim_id: values[2],
          attempt: 1,
        }];
      }

      if (this.url.includes("report:")) {
        assert.match(
          sql,
          /marketplaceBE11ReadOperationalCounts/
        );

        assert.deepEqual(values, ["tenant_a"]);
        state.reportReads++;

        return [{
          reservations: 4n,
          manual_reviews: 1n,
          deferred_retries: 0n,
          reconciliation_mismatches: 1n,
          pending_reconciliations: 0n,
          review_jobs: 1n,
          claimed_reviews: 0n,
        }];
      }

      assert.match(
        sql,
        /marketplaceBE11AppendOperationalEvidence/
      );

      assert.equal(values[1], "tenant_a");
      assert.equal(values[2], "owner_a");
      assert.equal(values[3], "session_a");
      assert.equal(values[4], "token_a");
      assert.equal(values[6], "BE11_REPORT_READ");

      state.auditWrites++;

      return [{
        marketplaceBE11AppendOperationalEvidence: null,
      }];
    }
  }

  require.cache[dbPath] = {
    id: dbPath,
    filename: dbPath,
    loaded: true,
    exports: database,
  };

  require.cache[prismaPath] = {
    id: prismaPath,
    filename: prismaPath,
    loaded: true,
    exports: {
      ...require(prismaPath),
      PrismaClient: FixturePrismaClient,
    },
  };

  delete require.cache[authPath];
  delete require.cache[routePath];

  const router = require(routePath);
  const app = express();

  app.use(express.json());
  app.use("/api/marketplace-operations", router);

  const server = http.createServer(app);

  try {
    await new Promise((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", resolve);
    });

    const base =
      `http://127.0.0.1:${server.address().port}` +
      "/api/marketplace-operations/report";

    const token = claims => jwt.sign({
      userId: "owner_a",
      tenantId: "tenant_a",
      tokenId: "token_a",
      platform: false,
      ...claims,
    }, SECRET, { expiresIn: "2m" });

    async function request(value) {
      const headers = value ?
        { authorization: `Bearer ${value}` } : {};

      const response = await fetch(base, { headers });

      assert.equal(
        response.headers.get("cache-control"),
        "no-store"
      );

      return {
        status: response.status,
        body: await response.json(),
      };
    }

    let result = await request();
    assert.equal(result.status, 401);

    result = await request(token());
    assert.equal(result.status, 503);
    assert.equal(result.body.code, "BE11_REPORT_NOT_ENABLED");
    assert.equal(state.reportReads, 0);
    assert.equal(state.auditWrites, 0);

    process.env.STORVEX_BE11_REPORTING_ENABLED = "true";

    result = await request(token());
    assert.equal(result.status, 200);
    assert.equal(result.body.reservations, 4);
    assert.equal(result.body.reconciliationMismatches, 1);
    assert.equal(result.body.automaticRetryEnabled, false);
    assert.equal(result.body.automaticPayoutEnabled, false);
    assert.equal(state.reportReads, 1);
    assert.equal(state.auditWrites, 1);


    const recoveryBase = base.replace(/\/report$/, "/recovery");

    async function recoveryPost(endpoint, payload, access = token()) {
      const response = await fetch(
        `${recoveryBase}/${endpoint}`,
        {
          method: "POST",
          headers: {
            "content-type": "application/json",
            authorization: `Bearer ${access}`,
          },
          body: JSON.stringify(payload),
        }
      );

      return {
        status: response.status,
        body: await response.json(),
      };
    }

    const reviewPayload = {
      reservationId: "reservation_a",
      eventId: "event_a",
      jobId: "job_a",
      kind: "MANUAL_REVIEW",
      decisionId: "decision_a",
      reference: "reference_a",
      action: "ACKNOWLEDGED",
      reasonCode: "REVIEW_ACKNOWLEDGED",
    };

    const claimPayload = {
      jobId: "job_a",
      claimId: "claim_a",
      reference: "claim_reference_a",
    };

    let recoveryResult = await recoveryPost(
      "reviews",
      reviewPayload
    );

    assert.equal(recoveryResult.status, 503);
    assert.equal(
      recoveryResult.body.code,
      "BE11_RECOVERY_NOT_ENABLED"
    );
    assert.equal(state.recoveryWrites, 0);

    process.env.STORVEX_BE11_RECOVERY_ENABLED = "true";

    recoveryResult = await recoveryPost(
      "reviews",
      { ...reviewPayload, tenantId: "foreign_tenant" }
    );

    assert.equal(recoveryResult.status, 400);
    assert.equal(state.recoveryWrites, 0);

    recoveryResult = await recoveryPost(
      "reviews",
      reviewPayload
    );

    assert.equal(recoveryResult.status, 200);
    assert.equal(
      recoveryResult.body.financialExecutionAuthorized,
      false
    );

    recoveryResult = await recoveryPost(
      "claims",
      claimPayload
    );

    assert.equal(recoveryResult.status, 200);
    assert.equal(recoveryResult.body.claimId, "claim_a");
    assert.equal(
      recoveryResult.body.financialExecutionAuthorized,
      false
    );
    assert.equal(state.recoveryWrites, 2);

    state.revoked = true;

    recoveryResult = await recoveryPost(
      "claims",
      claimPayload
    );
    assert.equal(recoveryResult.status, 401);
    assert.equal(state.recoveryWrites, 2);

    result = await request(token());
    assert.equal(result.status, 401);
    assert.equal(state.reportReads, 1);
    assert.equal(state.auditWrites, 1);

    state.revoked = false;
    state.role = "MANAGER";

    result = await request(token({ role: "OWNER" }));
    assert.equal(result.status, 403);
    assert.equal(state.reportReads, 1);
    assert.equal(state.auditWrites, 1);

    state.role = "OWNER";

    result = await request(token({ tenantId: "foreign_tenant" }));
    assert.equal(result.status, 401);
    assert.equal(state.reportReads, 1);
    assert.equal(state.auditWrites, 1);

    state.active = false;

    result = await request(token());
    assert.equal(result.status, 403);
    assert.equal(state.reportReads, 1);
    assert.equal(state.auditWrites, 1);

    console.log(
      "PASS: Actual HTTP route, Owner access, disabled flag, " +
      "revocation, demotion, tenant isolation, persistent audit boundary"
    );
  } finally {
    server.closeAllConnections();

    if (server.listening) {
      await new Promise(resolve => server.close(resolve));
    }

    for (const [key, value] of previous) {
      if (value === undefined) delete require.cache[key];
      else require.cache[key] = value;
    }

    for (const [name, value] of environment) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  }
});
