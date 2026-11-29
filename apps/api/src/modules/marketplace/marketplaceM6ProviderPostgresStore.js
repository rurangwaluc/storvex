'use strict';
/** Unmounted Prisma adapter for restricted M6 provider store. NO provider transport. */
function makeM6ProviderCheckoutStore(prisma) {
  if (!prisma || typeof prisma.$queryRawUnsafe !== 'function') throw new Error('M6_STORE_RESTRICTED_PRISMA_REQUIRED');
  const required = ['tenantId','orderId','intentId','attemptId','reference'];
  function vals(k) {if (!k || required.some(x=>typeof k[x]!=='string'||k[x].length<8))throw new Error('M6_STORE_BAD_KEY'); return required.map(x=>k[x]);}
  async function call(signature, values) {
    const placeholders=values.map((_,i)=>`$${i+1}`).join(',');
    // Static allowlist, never accept SQL from callers.
    const fn={claim:'marketplaceM6ProviderClaim',confirm:'marketplaceM6ProviderConfirm',quarantine:'marketplaceM6ProviderQuarantine'}[signature];
    if (!fn) throw new Error('M6_STORE_BAD_FUNCTION');
    const sql=`SELECT public."${fn}"(${placeholders}) AS receipt`;
    const rows=await prisma.$queryRawUnsafe(sql,...values);
    if (!Array.isArray(rows)||rows.length!==1||!rows[0].receipt||rows[0].receipt.committed!==true)
      throw new Error('M6_STORE_COMMIT_NOT_VERIFIED');
    return Object.freeze(rows[0].receipt);
  }
  return Object.freeze({
    claim: async k=>call('claim',vals(k)),
    confirm: async k=>{if(typeof k?.checkoutUrl!=='string')throw new Error('M6_STORE_BAD_URL');return call('confirm',[...vals(k),k.checkoutUrl]);},
    quarantine: async k=>call('quarantine',vals(k))
  });
}
module.exports={makeM6ProviderCheckoutStore};
