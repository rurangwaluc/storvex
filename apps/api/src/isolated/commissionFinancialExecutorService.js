"use strict";

const {
  createMarketplaceAtomicNonceStore,
} = require("./marketplaceAtomicNonceStore");

const {
  createMarketplaceServiceAuthentication,
} = require("./marketplaceServiceAuthentication");

const {
  createCommissionFinancialExecutorServer,
} = require("./commissionFinancialExecutorServer");

function createCommissionFinancialExecutorService({
  runtime,
  signingKey,
  verificationKeys,
  nonceDirectory,
  socketPath,
  now,
} = {}) {
  if (
    !runtime ||
    typeof runtime.executeProtectedApproval !== "function" ||
    !Buffer.isBuffer(signingKey) ||
    signingKey.length !== 32
  ) {
    throw new Error(
      "MARKETPLACE_FINANCIAL_SERVICE_CONFIG_DENIED"
    );
  }

  // The directory must already exist, be owned by the
  // current process, and have permissions 0700.
  // Nonces remain stored across process restarts.
  const nonceStore = createMarketplaceAtomicNonceStore({
    directory: nonceDirectory,
    ...(now ? { now } : {}),
  });

  const authenticator =
    createMarketplaceServiceAuthentication({
      signingKey,
      verificationKeys,
      sender: "proof-authority",
      receiver: "financial-executor",
      consumeNonce: input =>
        nonceStore.consumeNonce(input),
      ...(now ? { now } : {}),
    });

  return createCommissionFinancialExecutorServer({
    runtime,
    authenticator,
    socketPath,
  });
}

const {
  createMarketplaceCommissionApprovalProvider,
} = require("../modules/marketplace/marketplaceCommissionApprovalProvider");

const {
  createCommissionFinancialExecutorRuntime,
} = require("./commissionFinancialExecutorRuntime");

const {
  ROLES,
  validateRuntimeCredentials,
} = require("./marketplaceRuntimeRoles");

function createRestrictedCommissionFinancialExecutorService({
  environment,
  applicationUrl,
  PrismaClientClass,
  signingKey,
  verificationKeys,
  nonceDirectory,
  socketPath,
  now,
} = {}) {
  // The database provider independently verifies the dedicated
  // PostgreSQL role, TLS requirements and restricted session.
  // No ordinary application database client is reused.
  if (
    !environment ||
    typeof environment !== "object" ||
    typeof environment.MARKETPLACE_FINANCIAL_DATABASE_URL !== "string" ||
    typeof applicationUrl !== "string" ||
    typeof PrismaClientClass !== "function" ||
    !Buffer.isBuffer(signingKey) ||
    signingKey.length !== 32
  ) {
    throw new Error(
      "MARKETPLACE_RESTRICTED_EXECUTOR_CONFIG_DENIED"
    );
  }

  // Fail closed BEFORE constructing a database client. Otherwise a
  // forbidden credential could coexist with an initialized DB pool.
  validateRuntimeCredentials(ROLES.FINANCIAL_EXECUTOR, environment);

  const provider = createMarketplaceCommissionApprovalProvider({
    financialUrl: environment.MARKETPLACE_FINANCIAL_DATABASE_URL,
    applicationUrl,
    PrismaClientClass,
  });

  let runtime;
  let service;

  try {
    runtime = createCommissionFinancialExecutorRuntime({
      environment,
      transactionProvider: provider.transactionProvider,
    });

    service = createCommissionFinancialExecutorService({
      runtime,
      signingKey,
      verificationKeys,
      nonceDirectory,
      socketPath,
      now,
    });
  } catch (error) {
    // Initialization fails closed. The caller must not start
    // a service when its restricted provider is invalid.
    void provider.disconnect().catch(() => {});
    throw error;
  }

  let closed = false;

  return Object.freeze({
    financialOperationsEnabled: false,

    async listen() {
      if (closed) {
        throw new Error(
          "MARKETPLACE_RESTRICTED_EXECUTOR_CLOSED"
        );
      }

      return service.listen();
    },

    async close() {
      if (closed) return;

      closed = true;

      try {
        await service.close();
      } finally {
        await provider.disconnect();
      }
    },
  });
}

module.exports = Object.freeze({
  createCommissionFinancialExecutorService,
  createRestrictedCommissionFinancialExecutorService,
});
