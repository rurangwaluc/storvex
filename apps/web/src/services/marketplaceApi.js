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

export function listMarketplaceStores(params = {}) {
  return apiFetch(`/marketplace/stores${buildQuery(params)}`);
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
) {
  return marketplaceCustomerRequest(
    "/marketplace/analytics/events",
    {
      method: "POST",
      body: payload,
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
