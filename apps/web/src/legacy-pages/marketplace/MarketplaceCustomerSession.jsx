import {
  useQuery,
} from "@tanstack/react-query";
import {
  useEffect,
  useState,
} from "react";

import marketplaceQueryKeys from "../../lib/marketplaceQueryKeys";
import { isMarketplaceSessionExpired, verifiedSessionReady } from "./marketplaceSessionVerification.mjs";
import {
  getMarketplaceCustomerSession,
  clearMarketplaceCustomerSession,
  loadMarketplaceCustomer,
  MARKETPLACE_CUSTOMER_SESSION_EVENT,
} from "../../services/marketplaceCustomerAuth";

function readSession() {
  const session =
    getMarketplaceCustomerSession();

  return {
    token: session.token || "",
    customer:
      session.customer || null,
    expiresAt:
      session.expiresAt || null,
  };
}

export function useMarketplaceCustomerSession({
  verify = false,
} = {}) {
  // Keep the initial server and client markup identical.
  // Restore the browser session after hydration.
  const [session, setSession] = useState(() => ({
    token: "",
    customer: null,
    expiresAt: null,
  }));

  const [hydrated, setHydrated] = useState(false);

  useEffect(() => {
    function refreshSession() {
      setSession(readSession());
    }

    // Browser storage is available only after hydration.
    refreshSession();
    setHydrated(true);

    window.addEventListener(
      MARKETPLACE_CUSTOMER_SESSION_EVENT,
      refreshSession,
    );

    window.addEventListener(
      "storage",
      refreshSession,
    );

    return () => {
      window.removeEventListener(
        MARKETPLACE_CUSTOMER_SESSION_EVENT,
        refreshSession,
      );

      window.removeEventListener(
        "storage",
        refreshSession,
      );
    };
  }, []);

  const expired = isMarketplaceSessionExpired(session.expiresAt);
  const usableToken = Boolean(hydrated && session.token && !expired);

  useEffect(() => {
    if (hydrated && expired && session.token) {
      clearMarketplaceCustomerSession();
    }
  }, [hydrated, expired, session.token]);

  const customerQuery = useQuery({
    // A cached customer is never proof that this browser token is valid.
    // Bind query identity to the token and require a fresh server response.
    queryKey: [...marketplaceQueryKeys.customerSession(), session.token],
    queryFn: loadMarketplaceCustomer,
    enabled: Boolean(verify && usableToken),
    retry: false,
    staleTime: 0,
    refetchOnMount: "always",
    refetchOnWindowFocus: false,
  });

  const serverVerified = Boolean(
    verify &&
      customerQuery.isSuccess &&
      customerQuery.isFetchedAfterMount &&
      customerQuery.data?.id,
  );
  const verifiedCustomer = verify
    ? serverVerified ? customerQuery.data : null
    : session.customer;

  const checking = !hydrated || Boolean(
    verify &&
      usableToken &&
      !customerQuery.isFetchedAfterMount &&
      !customerQuery.isError,
  );

  return {
    ...session,
    customer: verifiedCustomer || null,
    checking,
    signedIn: verifiedSessionReady({
      hydrated,
      usableToken,
      verify,
      serverVerified,
      storedCustomer: session.customer,
    }),
  };
}
