'use strict';
// Pure preflight calculation. Never authorizes a DB write or provider call.
const MAX=9223372036854775807n;
function deny(){throw Object.assign(new Error('SVX_VERIFIED_FEE_LEDGER_DENIED'),{code:'SVX_VERIFIED_FEE_LEDGER_DENIED'});}
function integer(value,zero=false){
 if(typeof value!=='string' || !/^(0|[1-9][0-9]*)$/.test(value) || (!zero && value==='0'))deny();
 const parsed=BigInt(value);
 if(parsed>MAX)deny();
 return parsed;
}
function exactSellerAllocation({gross,commissionBase,commissionBps,providerFee,settled}={}){
 const g=integer(gross),base=integer(commissionBase,true),fee=integer(providerFee,true),settlement=integer(settled,true);
 // New Rwanda launch posting is fixed at 300 bps by the caller/finalizer.
 // Keep 500 bps calculation support solely for immutable historical journals.
 if(![300,500].includes(commissionBps) || base>g ||
    (commissionBps===500 && base*500n%10000n!==0n))deny();
 const commission=(base*BigInt(commissionBps)+5000n)/10000n;
 if(fee>g || settlement!==g-fee || commission+fee>g)deny();
 const seller=g-commission-fee;
 if(seller+commission!==settlement)deny();
 return Object.freeze({gross:g.toString(),commission:commission.toString(),providerFee:fee.toString(),
  providerSettlement:settlement.toString(),sellerPayable:seller.toString(),platformCommission:commission.toString(),balanced:true});
}
module.exports=Object.freeze({exactSellerAllocation});
