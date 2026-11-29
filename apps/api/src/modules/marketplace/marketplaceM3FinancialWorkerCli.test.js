"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  maxJobs
} = require("../../../scripts/run-marketplace-m3-financial-recovery");

test("financial worker CLI is explicitly bounded", () => {
  assert.equal(maxJobs({}), 1);
  assert.equal(maxJobs({ STORVEX_M3_FINANCIAL_RECOVERY_MAX_JOBS: "25" }), 25);
  for (const value of ["0", "26", "1.5", "-1", " 1", "many"]) {
    assert.throws(
      () => maxJobs({ STORVEX_M3_FINANCIAL_RECOVERY_MAX_JOBS: value }),
      { code: "SVX_M3_FINANCIAL_MAX_JOBS_INVALID" }
    );
  }
});
