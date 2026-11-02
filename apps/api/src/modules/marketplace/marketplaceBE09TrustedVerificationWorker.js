'use strict';
// Dedicated backend process; never expose this entry point through public API.
// No live financial action. Read-only Flutterwave GET plus protected evidence custody.
const {prepare}=require('./marketplaceBE09EvidenceEnvelope');
const {createReadOnlyTransport}=require('./marketplaceBE09ProviderTransport');
function deny(code){const e=new Error(code);e.code=code;throw e;}
async function runTrustedVerification({db,expected,secretKey,enabled=false,transport}={}){
 if(enabled!==true)deny('BE09_VERIFICATION_DISABLED');
 if(!db||typeof db.query!=='function'||!expected||typeof expected!=='object')deny('BE09_TRUSTED_WORKER_REQUIRED');
 if(!/^[A-Za-z0-9_-]{1,100}$/.test(expected.tenantId||'')||!/^[A-Za-z0-9_-]{1,100}$/.test(expected.transactionId||''))deny('BE09_IDENTITY_INVALID');
 // Fetch tenant-bound immutable payment data from DB; never trust money/ID from a browser.
 const tx=await db.query(
  'SELECT "amount","currency","provider","providerTransactionId" FROM public."MarketplaceVerifiedTransaction" WHERE "tenantId"=$1 AND "id"=$2',
  [expected.tenantId,expected.transactionId]);
 if(!Array.isArray(tx?.rows)||tx.rows.length!==1)deny('BE09_TRANSACTION_NOT_FOUND');
 const row=tx.rows[0];
 if(row.currency!=='RWF'||row.provider!=='FLUTTERWAVE'||String(row.providerTransactionId)!==String(expected.providerTransactionId))deny('BE09_TRANSACTION_IDENTITY_CONFLICT');
 if(!/^([1-9][0-9]*)$/.test(String(expected.amount))|| BigInt(expected.amount)>BigInt(row.amount))deny('BE09_AMOUNT_OUTSIDE_ORIGINAL');
 // Actual network transport is restricted to HTTPS Flutterwave v3 GET endpoints.
 // Injection exists strictly for local automated tests; worker process must own it.
 const evidence=await prepare({kind:expected.kind,expected,secretKey,transport:transport||createReadOnlyTransport()});
 const write=await db.query(
  'SELECT disposition,evidence_id FROM public."marketplaceBE09CaptureProviderOutcome"($1,$2,$3,$4,$5,$6,$7,$8,$9)',
  [evidence.id,evidence.tenantId,evidence.transactionId,evidence.providerRecordId,
   evidence.kind,evidence.outcome,evidence.amount,evidence.payloadSha256,evidence.verifiedAt]);
 if(!Array.isArray(write?.rows)||write.rows.length!==1||!['NEW','DUPLICATE'].includes(write.rows[0].disposition)||write.rows[0].evidence_id!==evidence.id)deny('BE09_CUSTODY_UNCONFIRMED');
 return Object.freeze({disposition:write.rows[0].disposition,evidenceId:evidence.id,postingAuthorized:false});
}
module.exports=Object.freeze({runTrustedVerification});
