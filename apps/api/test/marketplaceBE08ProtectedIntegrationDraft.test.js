'use strict';
const test=require('node:test'); const assert=require('node:assert/strict');
const {createPolicyBoundIntentDraft,inspectRealSchemaPostingDraft}=require('../src/modules/marketplace/marketplaceBE08ProtectedIntegrationDraft');
const preview=()=>({tenantId:'tenant_A',requestId:'request_01',idempotencyKey:'idempotency_1',policyId:'policy_1',countryCode:'RW',currency:'RWF',amount:'10000',commissionBaseAmount:'10000',financialOperationsEnabled:false,paymentIntentCreationAuthorized:false,providerCheckoutAuthorized:false});
const createContext={source:'TRUSTED_BACKEND_ORDER_INSPECTION',liveFinancialOperations:false};
test('new versioned intent calls SQL without granting financial authority',async()=>{
 let count=0; const tx={$queryRaw:async parts=>{count++;assert.match(parts.join(''),/marketplaceCreateOrReusePaymentIntentPolicyBoundDraft/);return [{intentId:'existing_1',created:false}];}};
 const out=await createPolicyBoundIntentDraft({tx,preview:preview(),trustedContext:createContext});
 assert.equal(count,1);assert.equal(out.financialPostingAuthorized,false);
});
test('rejects untrusted or market-invalid intent before SQL',async()=>{
 let count=0;const tx={$queryRaw:async()=>{count++;return []}};
 for(const changes of [{countryCode:'UG'}, {currency:'UGX'},{commissionBaseAmount:'10001'},{amount:'1.5'},{policyId:'../../x'},{financialOperationsEnabled:true}])
 await assert.rejects(createPolicyBoundIntentDraft({tx,preview:{...preview(),...changes},trustedContext:createContext}));
 await assert.rejects(createPolicyBoundIntentDraft({tx,preview:preview(),trustedContext:{...createContext,source:'BROWSER'}}));
 assert.equal(count,0);
});
test('rejects SQL errors or malformed policy-bound results',async()=>{
 await assert.rejects(createPolicyBoundIntentDraft({tx:{$queryRaw:async()=>{throw Error('denied')}},preview:preview(),trustedContext:createContext}));
 await assert.rejects(createPolicyBoundIntentDraft({tx:{$queryRaw:async()=>[{created:true,intentId:'fake'}]},preview:preview(),trustedContext:createContext}));
});
test('real-schema SQL is called only from restricted worker; results remain review-only',async()=>{
 let called=0;const tx={__marketplaceRestrictedPostingExecutor:true,$queryRaw:async parts=>{called++;assert.match(parts.join(''),/marketplacePostVerifiedPaymentRealSchemaDraft/);return [{disposition:'DUPLICATE',ledger_event_id:'event_1',journal_lines:3}]}};
 let out=await inspectRealSchemaPostingDraft({tx,tenantId:'tenant_A',verifiedTransactionId:'verified_1',trustedContext:{source:'TRUSTED_BACKEND_WORKER',liveFinancialOperations:false}});
 assert.equal(out.reviewOnly,true);assert.equal(out.productionAuthorized,false);assert.equal(called,1);
 await assert.rejects(inspectRealSchemaPostingDraft({tx,tenantId:'tenant_other',verifiedTransactionId:'verified_1',trustedContext:{source:'BROWSER',liveFinancialOperations:false}}));
 assert.equal(called,1);
});
test('rejects malformed posting response and SQL failure',async()=>{
 const input={tenantId:'tenant_A',verifiedTransactionId:'verified_1',trustedContext:{source:'TRUSTED_BACKEND_WORKER',liveFinancialOperations:false}};
 await assert.rejects(inspectRealSchemaPostingDraft({...input,tx:{__marketplaceRestrictedPostingExecutor:true,$queryRaw:async()=>[{disposition:'NEW',ledger_event_id:'e',journal_lines:1}]}}));
 await assert.rejects(inspectRealSchemaPostingDraft({...input,tx:{__marketplaceRestrictedPostingExecutor:true,$queryRaw:async()=>{throw Error('DB')} } }));
});
