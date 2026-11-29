"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createProtectedSellerFinancialRead } = require("../src/modules/marketplace/marketplaceWeb05ProtectedRead");
const who = { tenantId: "tenant-a", accountId: "account-a", membershipId: "membership-a" };
const sessionToken = "a".repeat(64);
const args = { owner: who, sessionToken, requestId: "request-a" };
const good = { tenantId: who.tenantId, currency: "RWF",
  authoritativeEvidenceVerified: true, source: "RESTRICTED_FINANCIAL_READER",
  paymentVerified: true, ledgerBalanced: true, ledgerPosted: true,
  accountRegistryVerified: true, settlementReconciled: true,
  storvexFee: "500", netPayable: "9500", settlementAmount: "0",
  settlementStatus: "PENDING" };
const db = (evidence, inspect) => ({ $queryRaw: async (segments, ...params) => {
  if (inspect) inspect(segments, params);
  return [{ evidence }];
}});
test("disabled: never queries", async () => {
  const result = await createProtectedSellerFinancialRead({ db: { $queryRaw: () => {throw Error("queried");} } }).read(args);
  assert.equal(result.verified, false);
});
test("invalid owner and token: never queries", async () => {
  let count=0;
  const reader=createProtectedSellerFinancialRead({enabled:true,db:{$queryRaw:async()=>{count++;}}});
  for (const a of [{...args,owner:{...who,tenantId:"bad tenant"}}, {...args, sessionToken:"bad"}, {...args,requestId:""}, {...args,owner:undefined}]) {
    assert.equal((await reader.read(a)).verified,false);
  }
  assert.equal(count,0);
});
test("only tagged SQL, all server identities bound", async () => {
  const reader=createProtectedSellerFinancialRead({enabled:true,db:db(good,(parts,values)=>{
    assert.equal(Array.isArray(parts),true);
    assert.deepEqual(values,[who.tenantId,args.requestId,who.accountId,who.membershipId,sessionToken]);
  })});
  const result=await reader.read(args);
  assert.equal(result.verified,true);
  assert.equal(result.netPayable,"9500");
  assert.equal(result.canRequestPayout,false);
});
test("cross-tenant evidence fails closed", async () => {
  const result=await createProtectedSellerFinancialRead({enabled:true,db:db({...good,tenantId:"other"})}).read(args);
  assert.equal(result.verified,false);
  assert.equal(result.netPayable,null);
});
test("false payment and ledger attestation rejects amounts", async () => {
  for (const evidence of [{...good,paymentVerified:false},{...good,ledgerBalanced:false},{...good,source:"PRISMA_TRANSACTION_READ"}]) {
    const result=await createProtectedSellerFinancialRead({enabled:true,db:db(evidence)}).read(args);
    assert.equal(result.verified,false); assert.equal(result.storvexFee,null);
  }
});
test("no SQL or function fails closed", async () => {
  for(const fn of [async()=>{throw Error("missing function");}, async()=>[],async()=>[{}],async()=>[{},{}]]){
    const result=await createProtectedSellerFinancialRead({enabled:true,db:{$queryRaw:fn}}).read(args);
    assert.equal(result.verified,false);
  }
});
test("completed settlement requires independent proof", async () => {
  const e={...good,settlementStatus:"COMPLETED",settlementAmount:"9500"};
  const result=await createProtectedSellerFinancialRead({enabled:true,db:db(e)}).read(args);
  assert.equal(result.verified,false);
});
