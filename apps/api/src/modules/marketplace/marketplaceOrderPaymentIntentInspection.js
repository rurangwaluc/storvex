"use strict";
const { inspectMarketplacePaymentIntentAuthorization } = require("./marketplacePaymentIntentAuthorization");
const { requestContract, prepareMarketplacePaymentIntent } = require("./marketplaceOrderPaymentIntentContract");
function deny(){const e=new Error('BE05_INSPECTION_DENIED');e.code='BE05_INSPECTION_DENIED';throw e;}
/** Read-only, existing transaction required. No API mount or gateway actions. */
async function inspectMarketplaceOrderPaymentIntent({tx,owner,sessionToken,body}={}) {
  const request=requestContract(body);
  if(!tx || !owner || owner.tenantId!==request.tenantId) deny();
  const authority=await inspectMarketplacePaymentIntentAuthorization({tx,owner,sessionToken,tenantId:request.tenantId});
  if(!authority || authority.transactionInspectionPassed!==true || authority.financialOperationsEnabled!==false || authority.tenantId!==request.tenantId) deny();
  const result=await prepareMarketplacePaymentIntent({tx,owner:authority,body:request});
  if(result.paymentIntentCreationAuthorized!==false || result.providerCheckoutAuthorized!==false || result.ledgerPostingAuthorized!==false) deny();
  return Object.freeze(result);
}
module.exports=Object.freeze({inspectMarketplaceOrderPaymentIntent});
