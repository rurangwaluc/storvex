'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const moduleDir = path.resolve(__dirname, '../src/modules/marketplace');

const read = name =>
  fs.readFileSync(path.join(moduleDir, name), 'utf8');

const sql = read('marketplacePostVerifiedPaymentRealSchemaDraft.sql');
const ownership = read('marketplaceLedgerProtectedOwnershipDraft.sql');
const executorSource = read('marketplaceVerifiedPostingExecutor.js');
const integrationSource = read('marketplaceBE08ProtectedIntegrationDraft.js');

const {
  executeVerifiedPosting
} = require('../src/modules/marketplace/marketplaceVerifiedPostingExecutor');

test('repository SQL retains row locks and invoker isolation', () => {
  assert.match(sql, /SECURITY INVOKER/);
  assert.doesNotMatch(sql, /SECURITY DEFINER/);
  assert.equal((sql.match(/FOR UPDATE;/g) || []).length, 2);
  assert.match(sql, /REVOKE ALL ON FUNCTION/);
  assert.doesNotMatch(sql, /GRANT EXECUTE/i);
});

test('ledger retains forced RLS and no application posting grants', () => {
  assert.equal(
    (ownership.match(/FORCE ROW LEVEL SECURITY/g) || []).length,
    2
  );
  assert.doesNotMatch(
    ownership,
    /^\s*GRANT\s+(?:INSERT|UPDATE|DELETE|ALL)\s+ON/gim
  );
});

test('both backend executors use the same real-schema function', () => {
  const fn = 'marketplacePostVerifiedPaymentRealSchemaDraft';
  assert.ok(sql.includes(fn));
  assert.ok(executorSource.includes(fn));
  assert.ok(integrationSource.includes(fn));
  assert.doesNotMatch(
    executorSource,
    /public\."marketplacePostVerifiedPaymentReview"/
  );
});

test('missing trusted executor cannot issue SQL', async () => {
  let calls = 0;
  const tx = {
    $queryRaw: async () => {
      calls++;
      return [];
    }
  };

  await assert.rejects(
    executeVerifiedPosting({
      tx,
      tenantId: 'be08_tenant',
      verifiedTransactionId: 'be08_verified',
      executionContext: {
        source: 'TRUSTED_BACKEND_WORKER',
        liveFinancialOperations: false
      }
    }),
    { code: 'BE08_EXECUTOR_UNAUTHORIZED' }
  );

  assert.equal(calls, 0);
});

test('live financial activation remains prohibited', async () => {
  let calls = 0;

  const tx = {
    __marketplaceRestrictedPostingExecutor: true,
    $queryRaw: async () => {
      calls++;
      return [];
    }
  };

  await assert.rejects(
    executeVerifiedPosting({
      tx,
      tenantId: 'be08_tenant',
      verifiedTransactionId: 'be08_verified',
      executionContext: {
        source: 'TRUSTED_BACKEND_WORKER',
        liveFinancialOperations: true
      }
    }),
    { code: 'BE08_EXECUTOR_UNAUTHORIZED' }
  );

  assert.equal(calls, 0);
});
