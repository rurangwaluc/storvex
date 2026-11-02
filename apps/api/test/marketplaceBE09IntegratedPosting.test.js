'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const root=path.join(__dirname,'../src/modules/marketplace');
const cb=fs.readFileSync(path.join(root,'marketplaceBE09ProtectedChargeback.sql'),'utf8');
const custody=fs.readFileSync(path.join(root,'marketplaceBE09ProtectedCustodyWriter.sql'),'utf8');
test('protected chargeback only for independently captured lost outcome',()=>{
 assert.match(cb,/"kind"='CHARGEBACK' AND "outcome"='lost'/);
 assert.match(cb,/BE09_CHARGEBACK_HOLD_REQUIRED/);
 assert.match(cb,/BE09_CHARGEBACK_MANUAL_RECONCILIATION_REQUIRED/);
});
test('chargeback journal is balanced and immutable original is preserved',()=>{
 assert.match(cb,/VERIFIED_CHARGEBACK_LOSS/);
 assert.match(cb,/PLATFORM_COMMISSION_PENDING/);
 assert.match(cb,/SELLER_PAYABLE_PENDING/);
 assert.match(cb,/PROCESSOR_RECEIVABLE/);
 assert.match(cb,/BE09_CHARGEBACK_JOURNAL_UNBALANCED/);
 assert.doesNotMatch(cb,/UPDATE public\."MarketplaceLedgerEntry"/);
});
test('chargeback execution is not granted to app or untrusted roles',()=>{
 assert.match(cb,/SECURITY DEFINER/);
 assert.match(cb,/OWNER TO storvex_marketplace_ledger_owner/);
 assert.doesNotMatch(cb,/GRANT EXECUTE ON FUNCTION public\."marketplaceBE09PostVerifiedChargebackLoss"/);
});
test('custody capture only executes as dedicated trusted evidence worker',()=>{
 assert.match(custody,/TO be09_trusted_evidence_worker/);
 assert.match(custody,/SECURITY DEFINER/);
 assert.match(custody,/BE09_CUSTODY_IDEMPOTENCY_CONFLICT/);
 assert.doesNotMatch(custody,/TO (?:PUBLIC|be08_restricted_executor)/);
});
