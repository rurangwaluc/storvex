import test from "node:test";
import assert from "node:assert/strict";
import {
  isMarketplaceSessionExpired,
  verifiedSessionReady,
} from "../legacy-pages/marketplace/marketplaceSessionVerification.mjs";

test("expired and malformed expiry are rejected", () => {
  const now = Date.parse("2026-11-08T08:00:00Z");
  assert.equal(isMarketplaceSessionExpired("2026-11-08T07:00:00Z", now), true);
  assert.equal(isMarketplaceSessionExpired("2026-11-08T09:00:00Z", now), false);
  assert.equal(isMarketplaceSessionExpired("not-a-date", now), true);
  assert.equal(isMarketplaceSessionExpired(null, now), false);
});

test("a cached buyer cannot authorize a verified account route", () => {
  const base = { hydrated: true, usableToken: true, storedCustomer: {id:"cached"} };
  assert.equal(verifiedSessionReady({...base, verify:true, serverVerified:false}), false);
  assert.equal(verifiedSessionReady({...base, verify:true, serverVerified:true}), true);
  assert.equal(verifiedSessionReady({...base, verify:false, serverVerified:false}), true);
});

test("initial hydration, expired token and absent customer deny access", () => {
  const base={hydrated:true,usableToken:true,verify:true,serverVerified:true,storedCustomer:{id:"cached"}};
  assert.equal(verifiedSessionReady({...base,hydrated:false}),false);
  assert.equal(verifiedSessionReady({...base,usableToken:false}),false);
  assert.equal(verifiedSessionReady({...base,verify:false,storedCustomer:null}),false);
});
