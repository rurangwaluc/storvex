import { apiFetch } from "./apiClient";
import {
  marketplaceCustomerRequest,
} from "./marketplaceCustomerAuth";

function buildQuery(params = {}) {
  const query = new URLSearchParams();

  Object.entries(params).forEach(([key, value]) => {
    if (value === undefined || value === null || value === "") return;
    query.set(key, String(value));
  });

  const value = query.toString();
  return value ? `?${value}` : "";
}

export function listMarketplaceProducts(
  params = {},
  options = {},
) {
  return apiFetch(
    `/marketplace/products${buildQuery(params)}`,
    options,
  );
}

export function getMarketplaceCatalogue() {
  return apiFetch("/marketplace/catalogue");
}

export function getMarketplaceMarkets() {
  return apiFetch("/marketplace/markets");
}

export function listMarketplaceStores(params = {}, options = {}) {
  return apiFetch(`/marketplace/stores${buildQuery(params)}`, options);
}

export function getMarketplaceStore(storeSlug, params = {}) {
  return apiFetch(
    `/marketplace/stores/${encodeURIComponent(storeSlug)}${buildQuery(params)}`,
  );
}

export function getMarketplaceProduct(storeSlug, productSlug) {
  return apiFetch(
    `/marketplace/stores/${encodeURIComponent(storeSlug)}/products/${encodeURIComponent(productSlug)}`,
  );
}

export function recordMarketplaceAnalyticsEvent(
  payload = {},
  options = {},
) {
  return marketplaceCustomerRequest(
    "/marketplace/analytics/events",
    {
      method: "POST",
      body: payload,
      token: options.token,
    },
  );
}

export function reviewMarketplaceRequest(payload = {}) {
  return marketplaceCustomerRequest(
    "/marketplace/requests/review",
    { method: "POST", body: payload },
  );
}

export function submitMarketplaceRequest(payload = {}) {
  return marketplaceCustomerRequest(
    "/marketplace/requests",
    {
      method: "POST",
      body: payload,
    },
  );
}

export function trackMarketplaceOrder(
  trackingToken,
) {
  return apiFetch(
    `/marketplace/requests/${encodeURIComponent(
      trackingToken,
    )}`,
  );
}

// Authenticated TEST-only handoff. The backend derives tenant, amount,
// policy, customer identity and provider destination independently.
export function startMarketplaceBuyerTestCheckout(orderId) {
  if (!/^[A-Za-z0-9_-]{1,160}$/.test(String(orderId || ""))) {
    return Promise.reject(new Error("A valid saved order is required."));
  }
  return marketplaceCustomerRequest(
    `/marketplace/customer/orders/${encodeURIComponent(orderId)}/payments/test-checkout`,
    { method: "POST", body: {} },
  );
}

// Local, authenticated M6 browser rollback acceptance. Never calls provider checkout.
export function getM6BrowserTestCapability(){return marketplaceCustomerRequest("/marketplace/customer/purchase/test-capability");}
export function reviewM6BrowserPickup(payload){return marketplaceCustomerRequest("/marketplace/customer/purchase/test-review",{method:"POST",body:payload});}
export function rollbackM6BrowserPickup(payload){return marketplaceCustomerRequest("/marketplace/customer/purchase/test-rollback",{method:"POST",body:payload});}


export function prepareM6BrowserPickup(payload){
  return marketplaceCustomerRequest(
    "/marketplace/customer/purchase/test-prepare",
    {method:"POST",body:payload}
  );
}
