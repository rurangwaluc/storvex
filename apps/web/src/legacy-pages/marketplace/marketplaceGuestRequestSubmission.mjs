// Guest order requests only. No provider or payment authority.
export async function requestJournal(storage,crypto,slug,buyer,payload){
  if(!crypto?.subtle||typeof crypto.randomUUID!=="function")throw Error("Secure checkout requires HTTPS or localhost.");
  const {clientRequestId,...terms}=payload;
  const data=new TextEncoder().encode(JSON.stringify([buyer,terms]));
  const hash=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",data)),v=>v.toString(16).padStart(2,"0")).join("");
  const key="storvex-c02-request-v1:"+encodeURIComponent(slug);
  let raw=storage.getItem(key);
  if(raw){
    const existing=JSON.parse(raw);
    if(existing.hash!==hash||!/^[0-9a-f-]{36}$/i.test(existing.id))throw Error("A previous request needs resolution. Restore its original details before retrying.");
    return {id:existing.id,key,raw};
  }
  const id=crypto.randomUUID();raw=JSON.stringify({id,hash});storage.setItem(key,raw);
  if(storage.getItem(key)!==raw)throw Error("Unable to safely retain request identity.");
  return {id,key,raw};
}
export function verifyRequestReceipt(response,quote,payload){
  const r=response?.request;
  const expected=new Map();for(const i of payload.items)expected.set(i.productSlug,(expected.get(i.productSlug)||0)+i.quantity);
  if(!r||r.seller?.slug!==payload.storeSlug||!r.requestNumber||!/^[0-9a-f]{48}$/i.test(r.trackingToken||"")||r.currency!==quote.currency||r.paymentMethod!=="SELLER_APPROVED_OTHER"||r.fulfilmentMethod!==payload.fulfilmentMethod||!["subtotal","deliveryFee","total"].every(k=>Number(r[k])===Number(quote[k]))||!Array.isArray(r.items)||r.items.length!==expected.size||r.items.some(i=>expected.get(i.productSlugSnapshot)!==i.quantity))throw Error("Request confirmation could not be verified. Keep your cart and retry with the same details.");
  return {name:r.seller.name||payload.storeSlug,number:r.requestNumber,token:r.trackingToken};
}
