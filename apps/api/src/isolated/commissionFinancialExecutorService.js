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

module.exports = Object.freeze({
  createCommissionFinancialExecutorService,
});
