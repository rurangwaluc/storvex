"use strict";
const DB = "storvex_m6_genuine_test_20261125_273de3";
function deny(code,status=409){throw Object.assign(new Error(code),{code,status});}
function assertEnabled(env){
 if(!["test","development"].includes(env.NODE_ENV)||env.STORVEX_M6_BUYER_PREPARE_TEST_ENABLED!=="true"||env.FLUTTERWAVE_LIVE_ENABLED!=="false"||env.STORVEX_MARKETPLACE_FLW_LIVE_ENABLED!=="false"||env.STORVEX_M6_LIVE_PILOT_ENABLED==="true")deny("M6_PURCHASE_DISABLED",403);
 let u;try{u=new URL(env.DATABASE_URL);}catch{deny("M6_PURCHASE_DATABASE_DENIED",403);}
 if(!["postgres:","postgresql:"].includes(u.protocol)||!['localhost','127.0.0.1','[::1]'].includes(u.hostname)||u.pathname!=="/"+DB)deny("M6_PURCHASE_DATABASE_DENIED",403);
}
function assertLegacyFulfilmentAllowed(order){
 if(!order||!order.paymentMethod||order.paymentMethod==="FLUTTERWAVE_ONLINE")deny("M6_ONLINE_ORDER_REQUIRES_FINANCIAL_WORKFLOW");
}
function assertExactTerms(t){
 if(t.sellerCurrency!=="RWF"||t.sellerMarket?.countryCode!=="RW"||t.deliveryFee!==0||!Number.isSafeInteger(t.total)||t.total<=0||t.subtotal!==t.total||!t.requestItems.length)deny("M6_PURCHASE_AMOUNT_DENIED");
 let sum=0;for(const i of t.requestItems){if(!Number.isSafeInteger(i.quantity)||i.quantity<=0||!Number.isSafeInteger(i.unitPrice)||i.unitPrice<=0||!Number.isSafeInteger(i.lineTotal)||i.lineTotal!==i.unitPrice*i.quantity)deny("M6_PURCHASE_AMOUNT_DENIED");sum+=i.lineTotal;}
 if(sum!==t.total)deny("M6_PURCHASE_AMOUNT_DENIED");
}
function assertInventoryDelta(before,after,allocations){
 if(!Array.isArray(before)||!before.length||before.length!==after.length||!allocations.length)deny("M6_ROLLBACK_INVENTORY_PROOF_DENIED",500);
 const delta=new Map();
 for(const a of allocations){if(!Number.isSafeInteger(a.quantity)||a.quantity<=0)deny("M6_ROLLBACK_INVENTORY_PROOF_DENIED",500);delta.set(a.inventoryId,(delta.get(a.inventoryId)||0)+a.quantity);}
 for(const row of before){const next=after.find(i=>i.id===row.id);if(!next||next.qtyOnHand!==row.qtyOnHand||next.qtyReserved!==row.qtyReserved+(delta.get(row.id)||0))deny("M6_ROLLBACK_INVENTORY_PROOF_DENIED",500);delta.delete(row.id);}
 if(delta.size)deny("M6_ROLLBACK_INVENTORY_PROOF_DENIED",500);
}
async function runRollbackAcceptance(execute,verify){
 // Only the private sentinel thrown inside the actual transaction is accepted.
 const sentinel=new Error("M6_EXPECTED_TRANSACTION_ROLLBACK");let proof;
 try{await execute(value=>{proof=value;throw sentinel;});}
 catch(error){if(error!==sentinel||!proof)throw error;return verify(proof);}
 deny("M6_ROLLBACK_NOT_EXECUTED",500);
}
module.exports={DB,deny,assertEnabled,assertLegacyFulfilmentAllowed,assertExactTerms,assertInventoryDelta,runRollbackAcceptance};
