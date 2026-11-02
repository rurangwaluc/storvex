"use strict";
// This code prepares an append-only, non-posting-authoritative evidence envelope.
// It never calls the network, accesses provider secrets or writes to the database.
const crypto = require("node:crypto");
const {verifyRefundReadOnly,verifyChargebackReadOnly} = require("./marketplaceBE09FlutterwaveEvidence.js");
function reject(code) {const e=new Error(code);e.code=code;throw e;}
function id(s){if(typeof s!=="string"|| !/^[A-Za-z0-9_-]{1,100}$/.test(s)) reject("BE09_INVALID_IDENTITY");return s;}
function exactAmount(v){if(typeof v!=="string"||!/^[1-9][0-9]*$/.test(v)||BigInt(v)>9223372036854775807n)reject("BE09_INVALID_AMOUNT");return v;}
function stable(value){
 if(value===null||typeof value!=="object")return JSON.stringify(value);
 if(Array.isArray(value))return `[${value.map(stable).join(",")}]`;
 return `{${Object.keys(value).sort().map(k=>JSON.stringify(k)+":"+stable(value[k])).join(",")}}`;
}
async function prepare({kind,expected,secretKey,transport,providerResponse,now}) {
 if(!["REFUND","CHARGEBACK"].includes(kind))reject("BE09_INVALID_OUTCOME_KIND");
 if(!expected||typeof expected!=="object")reject("BE09_EXPECTATION_REQUIRED");
 // A caller-supplied providerResponse is *never* accepted as evidence.
 if(providerResponse!==undefined)reject("BE09_CALLER_PROVIDER_RESPONSE_REJECTED");
 const result=kind==="REFUND"
  ?await verifyRefundReadOnly({expected,secretKey,transport})
  :await verifyChargebackReadOnly({expected,secretKey,transport});
 if(result.postingAuthorized!==false||result.kind!==kind)reject("BE09_OUTCOME_UNTRUSTED");
 const verifiedAt=now?.()??new Date().toISOString();
 if(typeof verifiedAt!=="string"||!/^\d{4}-\d\d-\d\dT/.test(verifiedAt)||!Number.isFinite(Date.parse(verifiedAt)))reject("BE09_VERIFIED_AT_INVALID");
 const amount=exactAmount(result.amount);
 const idValue=id(expected.evidenceId);
 const digest=crypto.createHash("sha256").update(stable({result,expected:{tenantId:result.tenantId,transactionId:result.transactionId,providerRecordId:result.providerRecordId}})).digest("hex");
 return Object.freeze({id:idValue,tenantId:id(result.tenantId),transactionId:id(result.transactionId),provider:"FLUTTERWAVE",providerTransactionId:String(expected.providerTransactionId),providerRecordId:String(result.providerRecordId),kind:result.kind,outcome:result.status,amount,currency:"RWF",payloadSha256:digest,verifiedAt,postingAuthorized:false});
}
module.exports=Object.freeze({prepare});
