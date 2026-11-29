import { NextResponse } from "next/server";

import {
  isKnownLegacyRoute,
  isMarketplaceProductRoute,
} from "./lib/knownLegacyRoutes";
import { isSolutionPageSlug } from "./lib/seo/solutionPages";
import { isIndustryPageSlug } from "./lib/seo/industryPages";
import { isMarketplaceProductIndexable } from "./lib/seo/marketplaceProductSeoApprovals";

const EXPLICIT_APP_ROUTES = new Set([
  "offline",
  "privacy",
  "terms",
  "data-deletion",
]);

export function proxy(request) {
  const segments = request.nextUrl.pathname
    .split("/")
    .filter(Boolean);

  // Isolated M6 financial acceptance page.
  const isM6PlatformCommission =
    process.env.NODE_ENV === "development" &&
    process.env.VERCEL !== "1" &&
    process.env.STORVEX_M6_FINANCIAL_ACCEPTANCE_ONLY === "true" &&
    ["localhost", "127.0.0.1"].includes(
      request.nextUrl.hostname
    ) &&
    request.nextUrl.port === "3001" &&
    segments.join("/") === "platform/commission";

  if (isM6PlatformCommission) {
    const response = NextResponse.next();

    response.headers.set(
      "X-Robots-Tag",
      "noindex, nofollow, noarchive"
    );

    response.headers.set(
      "Cache-Control",
      "private, no-store"
    );

    return response;
  }

  const isSolutionPage =
    segments.length === 2 &&
    segments[0] === "solutions" &&
    isSolutionPageSlug(segments[1]);

  const isIndustryPage =
    segments.length === 2 &&
    segments[0] === "industries" &&
    isIndustryPageSlug(segments[1]);

  if (
    EXPLICIT_APP_ROUTES.has(segments.join("/")) ||
    isIndustryPage ||
    isSolutionPage ||
    isKnownLegacyRoute(segments)
  ) {
    const response = NextResponse.next();

    const isProductRoute = isMarketplaceProductRoute(segments);
    const productIndexable = isProductRoute && isMarketplaceProductIndexable({
      storeSlug: segments[1],
      productSlug: segments[2],
      searchParams: request.nextUrl.searchParams,
    });

    if (segments.join("/") === "marketplace/shop" || (isProductRoute && !productIndexable)) {
      response.headers.set("X-Robots-Tag", "noindex, follow");
    }

    return response;
  }

  return new NextResponse(
    "<!doctype html><html lang=\"en\"><head><meta charset=\"utf-8\"><meta name=\"robots\" content=\"noindex,nofollow,noarchive\"><title>Page not found — Storvex</title></head><body><main><h1>Page not found</h1><p>The page you requested does not exist.</p><a href=\"/\">Return to Storvex</a></main></body></html>",
    {
      status: 404,
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "X-Robots-Tag": "noindex, nofollow, noarchive",
      },
    },
  );
}

export const config = {
  matcher: [
    "/((?!api|_next|favicon.ico|.*\\..*).*)",
  ],
};
