import { BuyerPhoto } from "./MarketplaceBuyerPhoto";
import { useEffect, useMemo, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { Heart, PackageCheck, ShoppingBag, UserRound, LayoutDashboard, LogOut, Settings, ChevronDown, ChevronRight } from "lucide-react";

import marketplaceQueryKeys from "../../lib/marketplaceQueryKeys";
import { logoutMarketplaceCustomer } from "../../services/marketplaceCustomerAuth";
import { MarketplaceFooter, MarketplaceHeader } from "./MarketplaceHome";
import MarketplaceCustomerAccountDetails from "./MarketplaceCustomerAccountDetails";
import MarketplaceCustomerOrders from "./MarketplaceCustomerOrders";
import MarketplaceBuyerSaved from "./MarketplaceBuyerSaved";
import { useMarketplaceCustomerStore } from "./marketplaceCustomerStore";
import { useMarketplaceCustomerSession } from "./MarketplaceCustomerSession";
import "../../components/onboarding/Onboarding.css";
import "./MarketplacePublic.css";
import "./MarketplaceCustomerPanel.css";
import "./MarketplaceCustomerAuth.css";
import MarketplaceBuyerOverview from "./MarketplaceBuyerOverview";
import "./MarketplaceBuyerOverview.css";
import "./MarketplaceBuyerMobileNav.css";

function safeReturn(value) {
  const path = String(value || "");
  return (path === "/marketplace" || path.startsWith("/marketplace/")) &&
    !path.startsWith("//") && !path.includes("\\") &&
    !/[\u0000-\u001f\u007f]/.test(path)
    ? path : "/marketplace";
}

function SignedInAccount({ customer, returnPath, signingOut, onSignOut, error }) {
  const [deepLinkParams, setDeepLinkParams] = useSearchParams();
  const rawOrder = deepLinkParams.get("order");
  const deepOrderId = /^[A-Za-z0-9_-]{1,128}$/.test(rawOrder || "") ? rawOrder : null;
  const [section, setSection] = useState(deepOrderId ? "orders" : "overview");
  useEffect(() => { if (deepOrderId) setSection("orders"); }, [deepOrderId]);
  const savedStore = useMarketplaceCustomerStore();
  const name = customer?.name?.trim() || "Buyer";
  const tabs = [["overview", "Overview", LayoutDashboard], ["orders", "My orders", PackageCheck], ["saved", "Saved items", Heart], ["details", "Personal information", UserRound], ["security", "Account settings", Settings]];
  const [moreOpen, setMoreOpen] = useState(false);
  const mobileMenu = useRef(null);
  const moreButton = useRef(null);
  const selectSection = (key) => { if (rawOrder !== null) { const next = new URLSearchParams(deepLinkParams); next.delete("order"); setDeepLinkParams(next); } setSection(key); setMoreOpen(false); };
  useEffect(() => {
    if (!moreOpen) return;
    function outside(event) {
      if (!mobileMenu.current?.contains(event.target)) setMoreOpen(false);
    }
    function escape(event) {
      if (event.key === "Escape") { setMoreOpen(false); moreButton.current?.focus(); }
    }
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", escape);
    const desktop = window.matchMedia("(min-width: 901px)");
    const resize = () => { if (desktop.matches) setMoreOpen(false); };
    desktop.addEventListener("change", resize);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("keydown", escape);
      desktop.removeEventListener("change", resize);
    };
  }, [moreOpen]);
  const additionalTabs = tabs.slice(3);
  const additionalActive = additionalTabs.some(([key]) => key === section);
  return (
    <div className="svx-marketplace-auth-content svx-customer-account ba01">
      <aside className="ba01-side">
        <div className="ba01-profile"><span className="ba01-avatar"><BuyerPhoto id={customer.id} initial={name[0].toUpperCase()}/></span><div><strong>{name}</strong><small>Buyer account</small></div></div>
        <nav aria-label="Customer account" className="ba01-nav">
          {tabs.map(([key,label,Icon]) => <button key={key} type="button" aria-current={section === key ? "page" : undefined} onClick={() => selectSection(key)}><Icon size={19}/><span>{label}</span></button>)}
        </nav>
        <button className="ba01-signout" type="button" disabled={signingOut} onClick={onSignOut}><LogOut size={19}/>{signingOut ? "Signing out…" : "Sign out"}</button>
        <nav className="ba-mobile-nav" aria-label="Customer account mobile" ref={mobileMenu}>
          <div className="ba-mobile-strip">
            {tabs.slice(0, 3).map(([key, label]) => <button key={key} type="button" aria-current={section === key ? "page" : undefined} onClick={() => selectSection(key)}>{label}</button>)}
            <button ref={moreButton} type="button" aria-expanded={moreOpen} aria-controls="ba-mobile-more" aria-current={additionalActive ? "page" : undefined} onClick={() => setMoreOpen(value => !value)}>More <ChevronDown size={14} aria-hidden="true"/></button>
          </div>
          <div id="ba-mobile-more" className="ba-mobile-more" hidden={!moreOpen}>
            {additionalTabs.map(([key,label,Icon]) => <button key={key} type="button" aria-current={section === key ? "page" : undefined} onClick={() => { selectSection(key); moreButton.current?.focus(); }}><Icon size={18} aria-hidden="true"/><span>{label}</span><ChevronRight size={15} aria-hidden="true"/></button>)}
            <button className="ba-mobile-logout" type="button" disabled={signingOut} onClick={onSignOut}><LogOut size={18} aria-hidden="true"/><span>{signingOut ? "Signing out…" : "Sign out"}</span></button>
          </div>
        </nav>
        {error && <p role="alert">{error}</p>}
      </aside>
      <div className="ba01-main">
        {!(section === "orders" && deepOrderId) && <header className="ba01-heading"><div><h1>{({overview:"My account",orders:"My orders",saved:`Saved items (${savedStore.wishlist.length})`,details:"Personal information",security:"Account settings"})[section]}</h1><p>{({overview:"Manage your purchases, saved items and account details.",orders:"Manage and track purchases from different stores.",saved:"Products you saved for later.",details:"Manage your personal details and contact information.",security:"Manage your security, notifications and account data."})[section]}</p></div>{section!=="details"&&section!=="security"&&<Link className="ba01-primary" to={returnPath}><ShoppingBag size={17}/> Continue shopping</Link>}</header>}
        {section === "overview" ? <MarketplaceBuyerOverview onSection={setSection}/> : section === "orders" ? <MarketplaceCustomerOrders key={customer?.id || "buyer"} deepOrderId={deepOrderId}/> : section === "saved" ? <MarketplaceBuyerSaved/> : <MarketplaceCustomerAccountDetails key={section} securityOnly={section === "security"} customer={customer} signingOut={signingOut} onSignOut={onSignOut} signOutError={error}/>}
      </div>
    </div>
  );
}

// Account dashboard only. Buyer sign-in and sign-up are always routed to OTP in App.jsx.
export default function MarketplaceCustomerAuth() {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const returnPath = useMemo(() => safeReturn(params.get("returnTo")), [params]);
  const requestedOrder = params.get("order");
  const accountPath = /^[A-Za-z0-9_-]{1,128}$/.test(requestedOrder || "") ? `/marketplace/account?order=${encodeURIComponent(requestedOrder)}` : "/marketplace/account";
  const session = useMarketplaceCustomerSession({ verify: true });
  const [signingOut, setSigningOut] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!session.checking && !session.signedIn) {
      navigate(`/marketplace/account/sign-in?returnTo=${encodeURIComponent(accountPath)}`, { replace: true });
    }
  }, [session.checking, session.signedIn, navigate, accountPath]);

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
