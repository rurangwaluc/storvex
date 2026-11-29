import {
  recordMarketplaceAnalyticsEvent,
} from "../../services/marketplaceApi";
import { buildApiUrl } from "../../services/apiClient";
import { getMarketplaceCustomerToken } from "../../services/marketplaceCustomerAuth";
import { currentGuestJourneyGeneration, guestJourneyFor, rememberGuestJourney, queueGuestTracking } from "../../services/marketplaceGuestJourney";

const MARKETPLACE_VISITOR_KEY =
  "storvex_marketplace_visitor_v1";

function cleanString(value) {
  return String(value || "").trim();
}

function randomVisitorId() {
  if (
    typeof crypto !== "undefined" &&
    typeof crypto.randomUUID === "function"
  ) {
    return `visitor_${crypto
      .randomUUID()
      .replaceAll("-", "")}`;
  }

  return `visitor_${Date.now()}_${Math.random()
    .toString(36)
    .slice(2, 18)}`;
}

export function getMarketplaceVisitorId() {
  if (typeof window === "undefined") {
    return "";
  }

  try {
    const existing = cleanString(
      window.localStorage.getItem(
        MARKETPLACE_VISITOR_KEY,
      ),
    );

    if (
      /^[a-zA-Z0-9:_-]{16,80}$/.test(
        existing,
      )
    ) {
      return existing;
    }

    const created = randomVisitorId().slice(
      0,
      80,
    );

    window.localStorage.setItem(
      MARKETPLACE_VISITOR_KEY,
      created,
    );

    return created;
  } catch {
    return randomVisitorId().slice(0, 80);
  }
}

// An owner can also shop at other businesses. Exclude only server-verified
// activity on their own published product. No URL flag or cached role is trusted.
async function verifyOwnListing(storeSlug, productSlug) {
  if (typeof window === "undefined" || !productSlug) return false;
  let token = "";
  try { token = window.localStorage.getItem("tenantToken") || window.localStorage.getItem("token") || ""; }
  catch { return false; }
  if (!token) return false;
  const query = new URLSearchParams({mode:"owner-preview",storeSlug,productSlug});
  const response = await fetch(buildApiUrl("/store/marketplace-products?" + query), {
    method:"GET", headers:{Accept:"application/json",Authorization:`Bearer ${token}`},
    cache:"no-store", signal:AbortSignal.timeout(8000),
  });
  // An unauthenticated or non-owner visitor still uses public tracking.
  if (response.status===401 || response.status===403) return false;
  // Do not silently classify an unverifiable session as an independent buyer.
  if (!response.ok) throw new Error("Owner preview verification unavailable");
  const result = await response.json();
  if (typeof result?.ownListing !== "boolean") throw new Error("Owner preview verification invalid");
  return result.ownListing;
}

export async function trackMarketplaceActivity(
  payload = {},
) {
  const storeSlug = cleanString(
    payload.storeSlug,
  );

  const eventType = cleanString(
    payload.eventType,
  ).toUpperCase();

  if (!storeSlug || !eventType) {
    return {
      recorded: false,
      skipped: true,
    };
  }

  const token = getMarketplaceCustomerToken();
  const version = currentGuestJourneyGeneration();
  const execute = async () => {
  try {
    if (version !== currentGuestJourneyGeneration() || token !== getMarketplaceCustomerToken()) return {recorded:false,skipped:true};
    if (await verifyOwnListing(storeSlug, cleanString(payload.productSlug))) {
      return {recorded:false,skipped:true,ownerPreview:true};
    }
    if (version !== currentGuestJourneyGeneration() || token !== getMarketplaceCustomerToken()) return {recorded:false,skipped:true};
    const event = {...payload,storeSlug,eventType,visitorId:getMarketplaceVisitorId()};
    if (token) return await recordMarketplaceAnalyticsEvent(event,{token});
    const result=await recordMarketplaceAnalyticsEvent({...event,guestJourney:true,journeyToken:guestJourneyFor(storeSlug)},{token:""});
    rememberGuestJourney(storeSlug,result,version);
    return result;
  } catch (error) {
    if (process.env.NODE_ENV === "development") {
      console.warn("[Marketplace analytics] Event recording failed", {
        eventType, status: error?.status || 0, code: error?.code || null,
      });
    }
    /*
     * Analytics must never interrupt customer shopping.
     * The action remains successful even when tracking
     * cannot reach the API.
     */
    return {
      recorded: false,
      failed: true,
    };
  }
  };
  return token ? execute() : queueGuestTracking(execute);
}

export function trackMarketplaceActivityQuietly(
  payload = {},
) {
  void trackMarketplaceActivity(payload).catch(
    () => undefined,
  );
}
