// Browser session snapshots are display hints, never an authorization decision.
export function isMarketplaceSessionExpired(expiresAt, now = Date.now()) {
  if (!expiresAt) return false;
  const timestamp = Date.parse(expiresAt);
  return !Number.isFinite(timestamp) || timestamp <= now;
}

export function verifiedSessionReady({
  hydrated,
  usableToken,
  verify,
  serverVerified,
  storedCustomer,
}) {
  return Boolean(
    hydrated && usableToken &&
    (verify ? serverVerified : storedCustomer?.id),
  );
}
