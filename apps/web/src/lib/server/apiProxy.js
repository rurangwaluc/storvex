import crypto from "node:crypto";
import net from "node:net";

const PROXY_ASSERTION_VERSION = "v1";
const PROXY_SECRET_MIN_LENGTH = 32;
const MAX_IP_LENGTH = 64;
const MAX_TARGET_LENGTH = 8192;

const PROXY_IP_HEADER =
  "x-storvex-proxy-client-ip";

const PROXY_TIMESTAMP_HEADER =
  "x-storvex-proxy-timestamp";

const PROXY_SIGNATURE_HEADER =
  "x-storvex-proxy-signature";

const FORWARDED_REQUEST_HEADERS = [
  "accept",
  "authorization",
  "content-type",
  "x-branch-id",
  "x-storvex-onboarding-token",
];

const FORWARDED_RESPONSE_HEADERS = [
  "accept-ranges",
  "cache-control",
  "content-disposition",
  "content-language",
  "content-range",
  "content-type",
  "etag",
  "last-modified",
  "location",
  "retry-after",
];

function errorResponse(
  status,
  code,
  message,
) {
  return new Response(
    JSON.stringify({
      message,
      code,
    }),
    {
      status,
      headers: {
        "Content-Type":
          "application/json; charset=utf-8",
        "Cache-Control":
          "private, no-store",
      },
    },
  );
}

function normalizeClientIp(value) {
  let candidate =
    String(value || "").trim();

  if (
    !candidate ||
    candidate.includes(",") ||
    candidate.includes("\r") ||
    candidate.includes("\n")
  ) {
    return null;
  }

  if (
    candidate.startsWith(
      "::ffff:",
    )
  ) {
    candidate =
      candidate.slice(7);
  }

  if (
    candidate.length >
      MAX_IP_LENGTH ||
    !net.isIP(candidate)
  ) {
    return null;
  }

  return candidate;
}

function trustedVercelClientIp(
  request,
  env,
) {
  /*
   * x-forwarded-for is trusted here only
   * because this code runs inside Vercel.
   *
   * Never enable this same trust model on
   * an arbitrary server.
   */
  if (
    env.NODE_ENV === "development" &&
    env.VERCEL !== "1"
  ) {
    return "127.0.0.1";
  }

  if (env.VERCEL !== "1") {
    return null;
  }

  return normalizeClientIp(
    request.headers.get(
      "x-forwarded-for",
    ),
  );
}


// Explicitly enabled isolated M6 financial acceptance.
// Production and ordinary development remain unchanged.
function isM6FinancialAcceptance(env, requestUrl) {
  if (
    env.NODE_ENV !== "development" ||
    env.VERCEL === "1" ||
    env.STORVEX_M6_FINANCIAL_ACCEPTANCE_ONLY !== "true"
  ) return false;

  try {
    const url = new URL(requestUrl);

    return (
      url.protocol === "http:" &&
      ["localhost", "127.0.0.1"].includes(url.hostname) &&
      url.port === "3001"
    );
  } catch {
    return false;
  }
}

function isM6SellerFinancialRead(request) {
  return request.method.toUpperCase() === "GET" &&
    /^\/api\/marketplace\/operator\/tenants\/[A-Za-z0-9_-]{1,128}\/orders\/[A-Za-z0-9_-]{1,128}\/financial-summary$/
      .test(new URL(request.url).pathname);
}

function m6AcceptanceUpstream(env, request) {
  if (!isM6FinancialAcceptance(env, request.url))
    return null;

  const path = new URL(request.url).pathname;

  if (path.startsWith("/api/platform/"))
    return "http://127.0.0.1:5111";

  if (path.startsWith("/api/marketplace/"))
    return "http://127.0.0.1:5109";

  return null;
}

function configuredUpstreamOrigin(
  env,
  requestUrl,
) {
  const configured =
    String(
      env.STORVEX_API_ORIGIN ||
        "",
    ).trim();

  if (!configured) {
    return null;
  }

  let upstream;

  try {
    upstream =
      new URL(configured);
  } catch {
    return null;
  }

  if (
    (
      upstream.protocol !== "https:" &&
      !(
        env.NODE_ENV === "development" &&
        upstream.protocol === "http:" &&
        ["127.0.0.1", "localhost", "[::1]"].includes(upstream.hostname)
      )
    ) ||
    upstream.username ||
    upstream.password ||
    upstream.pathname !== "/" ||
    upstream.search ||
    upstream.hash
  ) {
    return null;
  }

  const currentOrigin =
    new URL(requestUrl).origin;

  if (
    upstream.origin ===
    currentOrigin
  ) {
    return null;
  }

  return upstream.origin;
}

function sharedSecret(env) {
  const secret =
    String(
      env.STORVEX_PROXY_SHARED_SECRET ||
        "",
    );

  if (
    secret.length <
    PROXY_SECRET_MIN_LENGTH
  ) {
    return null;
  }

  return secret;
}

function requestTarget(request) {
  const url =
    new URL(request.url);

  const target =
    `${url.pathname}${url.search}`;

  if (
    !url.pathname.startsWith(
      "/api",
    ) ||
    target.length >
      MAX_TARGET_LENGTH ||
    target.includes("\r") ||
    target.includes("\n")
  ) {
    return null;
  }

  return target;
}

function isBlockedPath(
  request,
) {
  const pathname =
    new URL(
      request.url,
    ).pathname;

  return (
    pathname ===
      "/api/whatsapp/webhook" ||
    pathname.startsWith(
      "/api/whatsapp/webhook/",
    )
  );
}

export function buildProxyAssertionPayload({
  timestamp,
  method,
  target,
  ip,
}) {
  return [
    PROXY_ASSERTION_VERSION,
    String(timestamp),
    String(
      method || "",
    ).toUpperCase(),
    target,
    ip,
  ].join("\n");
}

function signProxyAssertion({
  secret,
  timestamp,
  method,
  target,
  ip,
}) {
  return crypto
    .createHmac(
      "sha256",
      secret,
    )
    .update(
      buildProxyAssertionPayload({
        timestamp,
        method,
        target,
        ip,
      }),
    )
    .digest("hex");
}


const ACCOUNT_COOKIE = "storvex_account_session";

function isAccountAuthRoute(request) {
  const path = new URL(request.url).pathname;
  return path === "/api/auth/account" ||
    path.startsWith("/api/auth/account/");
}

function accountRequestCookie(request, env) {
  const sellerRead =
    isM6FinancialAcceptance(env, request.url) &&
    isM6SellerFinancialRead(request);

  if (!isAccountAuthRoute(request) && !sellerRead)
    return null;

  const matches = (request.headers.get("cookie") || "")
    .split(";")
    .map(value => value.trim())
    .filter(value => value.startsWith(ACCOUNT_COOKIE + "="));

  if (matches.length !== 1) return null;

  const token = matches[0].slice(ACCOUNT_COOKIE.length + 1);
  return /^[a-f0-9]{64}$/.test(token)
    ? ACCOUNT_COOKIE + "=" + token
    : null;
}

function allowedAccountSetCookie(value) {
  if (typeof value !== "string" || /[\r\n]/.test(value)) {
    return false;
  }

  const parts = value.split(";").map(value => value.trim());

  return (
    /^storvex_account_session=/.test(parts[0]) &&
    parts.some(part => /^path=\/api(?:\/auth\/account)?$/i.test(part)) &&
    parts.some(part => /^httponly$/i.test(part)) &&
    !parts.some(part => /^domain=/i.test(part))
  );
}

function buildUpstreamHeaders(
  request,
  {
    clientIp,
    timestamp,
    signature,
    env,
  },
) {
  const headers =
    new Headers();

  for (
    const name of
    FORWARDED_REQUEST_HEADERS
  ) {
    const value =
      request.headers.get(name);

    if (value) {
      headers.set(
        name,
        value,
      );
    }
  }

  const accountCookie = accountRequestCookie(request, env);

  if (accountCookie) {
    headers.set("cookie", accountCookie);
  }

  headers.set(
    PROXY_IP_HEADER,
    clientIp,
  );

  headers.set(
    PROXY_TIMESTAMP_HEADER,
    String(timestamp),
  );

  headers.set(
    PROXY_SIGNATURE_HEADER,
    signature,
  );

  return headers;
}

function buildResponseHeaders(
  upstreamResponse,
  request,
) {
  const headers =
    new Headers();

  for (
    const name of
    FORWARDED_RESPONSE_HEADERS
  ) {
    const value =
      upstreamResponse.headers.get(
        name,
      );

    if (value) {
      headers.set(
        name,
        value,
      );
    }
  }

  const pathname = new URL(request.url).pathname;

  if (
    isAccountAuthRoute(request) ||
    pathname === "/api/auth/login/unified/verify"
  ) {
    const values =
      typeof upstreamResponse.headers.getSetCookie === "function"
        ? upstreamResponse.headers.getSetCookie()
        : [upstreamResponse.headers.get("set-cookie")];

    for (const value of values) {
      if (allowedAccountSetCookie(value)) {
        headers.append("Set-Cookie", value);
      }
    }
  }

  /*
   * Browser-facing API responses are never
   * cached at the BFF boundary.
   *
   * Some existing Storvex document routes
   * still carry access tokens in the query
   * string, so Authorization headers alone
   * cannot identify every sensitive response.
   */
  headers.set(
    "Cache-Control",
    "private, no-store",
  );

  return headers;
}

export async function proxyApiRequest(
  request,
  {
    env = process.env,
    nowMs = Date.now(),
    fetchImpl =
      globalThis.fetch,
  } = {},
) {
  if (
    typeof fetchImpl !==
    "function"
  ) {
    return errorResponse(
      503,
      "API_PROXY_UNAVAILABLE",
      "The service is temporarily unavailable.",
    );
  }

  // Account state-changing requests must originate from
  // this browser-facing application, not another website.
  if (
    isAccountAuthRoute(request) &&
    !["GET", "HEAD", "OPTIONS"].includes(request.method.toUpperCase())
  ) {
    const origin = request.headers.get("origin");
    const expected = new URL(request.url).origin;
    const fetchSite = request.headers.get("sec-fetch-site");

    if (
      (origin && origin !== expected) ||
      fetchSite === "cross-site"
    ) {
      return errorResponse(
        403,
        "ACCOUNT_ORIGIN_FORBIDDEN",
        "Request origin not permitted.",
      );
    }
  }

  if (isBlockedPath(request)) {
    return errorResponse(
      404,
      "NOT_FOUND",
      "Not found.",
    );
  }

  if (
    isM6FinancialAcceptance(env, request.url) &&
    !m6AcceptanceUpstream(env, request)
  ) {
    return errorResponse(
      403,
      "M6_ACCEPTANCE_ROUTE_DENIED",
      "Request unavailable in financial acceptance."
    );
  }

  const upstreamOrigin =
    m6AcceptanceUpstream(env, request) ||
    configuredUpstreamOrigin(
      env,
      request.url,
    );

  const secret =
    sharedSecret(env);

  const clientIp =
    trustedVercelClientIp(
      request,
      env,
    );

  const target =
    requestTarget(request);

  const method =
    String(
      request.method || "",
    )
      .trim()
      .toUpperCase();

  if (
    !upstreamOrigin ||
    !secret
  ) {
    return errorResponse(
      503,
      "API_PROXY_NOT_CONFIGURED",
      "The service is temporarily unavailable.",
    );
  }

  if (!clientIp) {
    return errorResponse(
      503,
      "API_PROXY_CLIENT_IP_UNAVAILABLE",
      "The service is temporarily unavailable.",
    );
  }

  if (
    !target ||
    !/^[A-Z]+$/.test(
      method,
    )
  ) {
    return errorResponse(
      400,
      "API_PROXY_REQUEST_INVALID",
      "The request could not be processed.",
    );
  }

  const timestamp =
    Math.floor(
      Number(nowMs) / 1000,
    );

  if (
    !Number.isSafeInteger(
      timestamp,
    )
  ) {
    return errorResponse(
      503,
      "API_PROXY_CLOCK_INVALID",
      "The service is temporarily unavailable.",
    );
  }

  const signature =
    signProxyAssertion({
      secret,
      timestamp,
      method,
      target,
      ip: clientIp,
    });

  const headers =
    buildUpstreamHeaders(
      request,
      {
        clientIp,
        timestamp,
        signature,
        env,
      },
    );

  const init = {
    method,
    headers,
    redirect: "manual",
    cache: "no-store",
  };

  if (
    method !== "GET" &&
    method !== "HEAD" &&
    request.body
  ) {
    init.body =
      request.body;

    /*
     * Required by Node fetch when
     * forwarding a ReadableStream body.
     */
    init.duplex = "half";
  }

  let upstreamResponse;

  try {
    upstreamResponse =
      await fetchImpl(
        `${upstreamOrigin}${target}`,
        init,
      );
  } catch {
    return errorResponse(
      502,
      "API_UPSTREAM_UNAVAILABLE",
      "The service is temporarily unavailable.",
    );
  }

  return new Response(
    upstreamResponse.body,
    {
      status:
        upstreamResponse.status,
      statusText:
        upstreamResponse.statusText,
      headers:
        buildResponseHeaders(
          upstreamResponse,
          request,
        ),
    },
  );
}

export const proxyContract = Object.freeze({
  version:
    PROXY_ASSERTION_VERSION,
  clientIpHeader:
    PROXY_IP_HEADER,
  timestampHeader:
    PROXY_TIMESTAMP_HEADER,
  signatureHeader:
    PROXY_SIGNATURE_HEADER,
});
