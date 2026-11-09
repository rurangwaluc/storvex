import { useEffect, useMemo, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { Heart, PackageCheck, ShoppingBag, UserRound } from "lucide-react";

import marketplaceQueryKeys from "../../lib/marketplaceQueryKeys";
import { logoutMarketplaceCustomer } from "../../services/marketplaceCustomerAuth";
import { MarketplaceFooter, MarketplaceHeader } from "./MarketplaceHome";
import MarketplaceCustomerAccountDetails from "./MarketplaceCustomerAccountDetails";
import MarketplaceCustomerOrders from "./MarketplaceCustomerOrders";
import MarketplaceCustomerSavedProducts from "./MarketplaceCustomerSavedProducts";
import { useMarketplaceCustomerSession } from "./MarketplaceCustomerSession";
import "../../components/onboarding/Onboarding.css";
import "./MarketplacePublic.css";
import "./MarketplaceCustomerPanel.css";
import "./MarketplaceCustomerAuth.css";

function safeReturn(value) {
  const path = String(value || "");
  return (path === "/marketplace" || path.startsWith("/marketplace/")) &&
    !path.startsWith("//") && !path.includes("\\") &&
    !/[\u0000-\u001f\u007f]/.test(path)
    ? path : "/marketplace";
}

function SignedInAccount({ customer, returnPath, signingOut, onSignOut, error }) {
  const [section, setSection] = useState("orders");
  return (
    <div className="svx-marketplace-auth-content svx-customer-account">
      <header className="svx-customer-account-hero">
        <div>
          <span className="svx-account17-eyebrow">YOUR STORVEX ACCOUNT</span>
          <h1>Welcome{customer?.name ? `, ${customer.name.trim().split(/\s+/)[0]}` : ""}.</h1>
          <p>Manage your orders, saved products and personal details in one place.</p>
        </div>
        <Link to={returnPath} className="svx-customer-account-shop-link">
          <ShoppingBag size={17} /> Continue shopping
        </Link>
      </header>
      <nav className="svx-customer-account-nav" aria-label="Customer account">
        <button type="button" aria-current={section === "orders" ? "page" : undefined} className={section === "orders" ? "is-active" : ""} onClick={() => setSection("orders")}> <PackageCheck size={17} /> Orders </button>
        <button type="button" aria-current={section === "saved" ? "page" : undefined} className={section === "saved" ? "is-active" : ""} onClick={() => setSection("saved")}> <Heart size={17} /> Saved products </button>
        <button type="button" aria-current={section === "details" ? "page" : undefined} className={section === "details" ? "is-active" : ""} onClick={() => setSection("details")}> <UserRound size={17} /> Account details </button>
      </nav>
      {section === "orders" ? <MarketplaceCustomerOrders /> :
       section === "saved" ? <MarketplaceCustomerSavedProducts /> :
       <MarketplaceCustomerAccountDetails customer={customer} signingOut={signingOut} onSignOut={onSignOut} signOutError={error} />}
    </div>
  );
}

// Account dashboard only. Buyer sign-in and sign-up are always routed to OTP in App.jsx.
export default function MarketplaceCustomerAuth() {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const returnPath = useMemo(() => safeReturn(params.get("returnTo")), [params]);
  const session = useMarketplaceCustomerSession({ verify: true });
  const [signingOut, setSigningOut] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!session.checking && !session.signedIn) {
      navigate(`/marketplace/account/sign-in?returnTo=${encodeURIComponent("/marketplace/account")}`, { replace: true });
    }
  }, [session.checking, session.signedIn, navigate]);

  async function signOut() {
    if (signingOut) return;
    setSigningOut(true);
    setError("");
    try {
      await logoutMarketplaceCustomer();
      queryClient.removeQueries({ queryKey: marketplaceQueryKeys.customer() });
      navigate("/marketplace/account/sign-in", { replace: true });
    } catch (err) {
      setError(err?.message || "Could not sign out.");
    } finally {
      setSigningOut(false);
    }
  }

  return (
    <div className="storvex-landing storvex-marketplace svx-marketplace-auth-page">
      <MarketplaceHeader />
      <main className="storvex-onboarding svx-marketplace-auth-main">
        {session.checking || !session.signedIn ? (
          <div className="svx-marketplace-auth-content" aria-busy="true" aria-label="Loading customer account">
            <div className="svx-marketplace-auth-skeleton">
              <div className="svx-marketplace-auth-skeleton-heading">
                <span className="svx-marketplace-skeleton-line is-title" />
                <span className="svx-marketplace-skeleton-line is-subtitle" />
              </div>
              <div className="svx-marketplace-auth-skeleton-card">
                <span className="svx-marketplace-skeleton-line is-name" />
                <span className="svx-marketplace-skeleton-line is-email" />
              </div>
            </div>
          </div>
        ) : (
          <SignedInAccount customer={session.customer} returnPath={returnPath} signingOut={signingOut} onSignOut={signOut} error={error} />
        )}
      </main>
      <MarketplaceFooter showCta={false} showShoppingCta={false} />
    </div>
  );
}
