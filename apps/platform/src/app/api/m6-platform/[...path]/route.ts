
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const prefix = "/api/m6-platform/";

async function handle(request: Request) {
  const url = new URL(request.url);

  if (
    process.env.NODE_ENV !== "development" ||
    process.env.STORVEX_M6_PLATFORM_ACCEPTANCE_ONLY !== "true" ||
    !["localhost", "127.0.0.1"].includes(url.hostname) ||
    url.port !== "3002"
  ) return new Response(null, {status:404});

  if (!url.pathname.startsWith(prefix) || url.search)
    return new Response(null, {status:403});

  const path = "/" + url.pathname.slice(prefix.length);
  const method = request.method.toUpperCase();

  const allowed =
    (method === "GET" && [
      "/auth/me",
      "/marketplace/commission-policies/recorded-summary"
    ].includes(path)) ||
    (method === "POST" && [
      "/auth/otp/request",
      "/auth/otp/verify"
    ].includes(path));

  if (!allowed)
    return Response.json({
      code:"M6_PLATFORM_ACCEPTANCE_ROUTE_DENIED"
    }, {status:403});

  if (method === "POST") {
    const origin = request.headers.get("origin");

    const allowedOrigins = new Set([
      "http://127.0.0.1:3002",
      "http://localhost:3002"
    ]);

    const host = request.headers.get("host");
    const fetchSite = request.headers.get("sec-fetch-site");

    if (
      !origin ||
      !allowedOrigins.has(origin) ||
      !host ||
      !["127.0.0.1:3002", "localhost:3002"].includes(host) ||
      new URL(origin).host !== host ||
      fetchSite === "cross-site"
    ) return Response.json({
      code: "M6_PLATFORM_ORIGIN_DENIED",
      message: "Request origin not permitted."
    }, {status:403});

  }

  const headers = new Headers({
    Accept:"application/json"
  });

  const authorization = request.headers.get("authorization");

  if (authorization && method === "GET")
    headers.set("Authorization",authorization);

  let body: string | undefined;

  if (method === "POST") {
    const type = request.headers.get("content-type") || "";

    if (!type.startsWith("application/json"))
      return new Response(null,{status:415});

    body = await request.text();

    if (Buffer.byteLength(body,"utf8") > 8192)
      return new Response(null,{status:413});

    headers.set("Content-Type","application/json");
  }

  try {
    const upstream = await fetch(
      "http://127.0.0.1:5111/api/platform"+path,
      {
        method,
        headers,
        body,
        redirect:"manual",
        cache:"no-store",
        signal:AbortSignal.timeout(20000)
      }
    );

    return new Response(upstream.body,{
      status:upstream.status,
      headers:{
        "Content-Type":
          upstream.headers.get("content-type") ||
          "application/json",
        "Cache-Control":"private, no-store",
        "X-Robots-Tag":"noindex, nofollow, noarchive"
      }
    });
  } catch {
    return Response.json({
      code:"M6_PLATFORM_API_UNAVAILABLE"
    },{status:502});
  }
}

export {
  handle as GET,
  handle as POST,
  handle as PUT,
  handle as PATCH,
  handle as DELETE
};
