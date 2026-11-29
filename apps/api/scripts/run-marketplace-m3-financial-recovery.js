"use strict";

require("dotenv").config();

const {
  runM3FinancialWorkerProcess
} = require("../src/modules/marketplace/marketplaceM3FinancialWorkerProcess");
const {
  createM3FinancialWorkerDependencies
} = require("../src/modules/marketplace/marketplaceM3FinancialWorkerComposition");

function maxJobs(env) {
  const raw = env.STORVEX_M3_FINANCIAL_RECOVERY_MAX_JOBS || "1";
  if (!/^(?:[1-9]|1[0-9]|2[0-5])$/.test(raw)) {
    throw Object.assign(new Error("SVX_M3_FINANCIAL_MAX_JOBS_INVALID"), {
      code: "SVX_M3_FINANCIAL_MAX_JOBS_INVALID"
    });
  }
  return Number(raw);
}

async function main(env = process.env) {
  return runM3FinancialWorkerProcess({
    enabled: true,
    postingApproved: true,
    env,
    maxJobs: maxJobs(env),
    createDependencies: () => createM3FinancialWorkerDependencies({ env })
  });
}

if (require.main === module) {
  main().then(result => {
    // Operational output contains counts and booleans only; never credentials,
    // provider payloads, buyer data or financial record identifiers.
    process.stdout.write(`${JSON.stringify(result)}\n`);
  }).catch(error => {
    process.stderr.write(`${error?.code || "SVX_M3_FINANCIAL_WORKER_FAILED"}\n`);
    process.exitCode = 1;
  });
}

module.exports = Object.freeze({ main, maxJobs });
