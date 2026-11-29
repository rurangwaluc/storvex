// Tab-local capability storage. A sign-in/sign-out/account change invalidates all pending journeys.
const KEY="storvex_marketplace_guest_journeys_v1";
const MAX=12;
let generation=0;
let tail=Promise.resolve();
function read() {
  if (typeof window==="undefined") return [];
  try {
    const entries=JSON.parse(window.sessionStorage.getItem(KEY)||"[]");
    return Array.isArray(entries)?entries.filter(x=>x && typeof x.store==="string" && typeof x.token==="string" && x.token.length<=1024 && Number.isSafeInteger(x.expiresAt) && x.expiresAt>Date.now()).slice(-MAX):[];
  } catch { return []; }
}
function notify(){if(typeof window!=="undefined" && typeof window.dispatchEvent==="function") window.dispatchEvent(new Event("storvex:guest-journey-change"));}
function write(entries) { try {window.sessionStorage.setItem(KEY,JSON.stringify(entries.slice(-MAX)));notify();} catch {} }
export function clearGuestJourneys() {
  generation++;
  if (typeof window!=="undefined") try {window.sessionStorage.removeItem(KEY);notify();} catch {}
}
export function pendingGuestJourneyTokens() {return read().map(x=>x.token);}
export function currentGuestJourneyGeneration(){return generation;}
export function guestJourneyFor(store){return read().find(x=>x.store===store)?.token||null;}
export function rememberGuestJourney(store,result,version){
  if (version!==generation) return;
  const entries=read().filter(x=>x.store!==store);
  if (!result?.journeyReset && typeof result?.journeyToken==="string" && result.journeyToken.length<=1024 && Number.isSafeInteger(result.journeyExpiresAt) && result.journeyExpiresAt>Date.now()) {
    entries.push({store,token:result.journeyToken,expiresAt:result.journeyExpiresAt});
  } else if (!result?.journeyReset) return;
  write(entries);
}
export function queueGuestTracking(fn){const work=tail.then(fn,fn);tail=work.catch(()=>undefined);return work;}
if(typeof window!=="undefined") window.addEventListener("storage",event=>{
  if(event.key===null || event.key==="storvex_marketplace_customer_token_v1") clearGuestJourneys();
});
