'use strict';
/** Fixed Flutterwave GET transport. No redirect or arbitrary URL capability. */
const BASE = 'https://api.flutterwave.com/v3/';
const PATH = /^(?:refunds|transactions)\/[0-9]{1,19}(?:\/verify)?$/;
function fail(code) { const e = new Error(code); e.code = code; throw e; }
function createWeb05FlutterwaveTransport({ fetchImpl = globalThis.fetch, timeoutMs = 8000, maxBytes = 128 * 1024 } = {}) {
  if (typeof fetchImpl !== 'function') fail('WEB05_TRANSPORT_UNAVAILABLE');
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1000 || timeoutMs > 20000) fail('WEB05_TIMEOUT_INVALID');
  if (!Number.isInteger(maxBytes) || maxBytes < 1024 || maxBytes > 256 * 1024) fail('WEB05_RESPONSE_LIMIT_INVALID');
  return async function transport(request) {
    if (!request || request.method !== 'GET' || typeof request.url !== 'string' ||
        !request.url.startsWith(BASE) || !PATH.test(request.url.slice(BASE.length)) ||
        !(request.url.startsWith(BASE + 'refunds/') || request.url.startsWith(BASE + 'transactions/'))) {
      fail('WEB05_ENDPOINT_FORBIDDEN');
    }
    const path = request.url.slice(BASE.length);
    if (!(/^(?:refunds\/[0-9]{1,19}|transactions\/[0-9]{1,19}\/verify)$/.test(path))) fail('WEB05_ENDPOINT_FORBIDDEN');
    const auth = request.headers?.Authorization;
    if (typeof auth !== 'string' || !/^Bearer FLWSECK_[A-Za-z0-9_-]{12,}$/.test(auth)) fail('WEB05_BEARER_INVALID');
    const ac = new AbortController();
    const timeout = setTimeout(() => ac.abort(), timeoutMs);
    try {
      // Never pass untrusted headers through to the network.
      const response = await fetchImpl(request.url, {
        method: 'GET', redirect: 'error', cache: 'no-store', signal: ac.signal,
        headers: { Authorization: auth, Accept: 'application/json' },
      });
      if (!response || response.ok !== true) fail('WEB05_PROVIDER_HTTP_REJECTED');
      const ct = response.headers?.get?.('content-type');
      if (typeof ct !== 'string' || !ct.toLowerCase().includes('application/json')) fail('WEB05_PROVIDER_CONTENT_TYPE');
      const length = response.headers?.get?.('content-length');
      if (length !== null && length !== undefined && (/^\d+$/.test(length)) && Number(length) > maxBytes) fail('WEB05_RESPONSE_TOO_LARGE');
      if (!response.body?.getReader) fail('WEB05_RESPONSE_STREAM_REQUIRED');
      const reader = response.body.getReader();
      const chunks = []; let total = 0;
      try {
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          if (!(value instanceof Uint8Array)) fail('WEB05_PROVIDER_STREAM_INVALID');
          total += value.byteLength;
          if (total > maxBytes) fail('WEB05_RESPONSE_TOO_LARGE');
          chunks.push(value);
        }
      } finally { reader.releaseLock(); }
      const data = Buffer.concat(chunks, total).toString('utf8');
      let parsed;
      try { parsed = JSON.parse(data); } catch { fail('WEB05_PROVIDER_JSON_INVALID'); }
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) fail('WEB05_PROVIDER_JSON_INVALID');
      return parsed;
    } catch (error) {
      if (error?.code?.startsWith('WEB05_')) throw error;
      fail('WEB05_PROVIDER_NETWORK_FAILED');
    } finally { clearTimeout(timeout); }
  };
}
module.exports = Object.freeze({ createWeb05FlutterwaveTransport });
