"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { ArrowLeft, ArrowRight, Mail, ShoppingBag, Heart, PackageCheck } from "lucide-react";
import MarketplaceHeader from "./MarketplaceHeader";
import { requestMarketplaceCustomerOtp, verifyMarketplaceCustomerOtp } from "../../services/marketplaceCustomerAuth";
import { useMarketplaceCustomerSession } from "./MarketplaceCustomerSession";
import { pendingGuestJourneyTokens, currentGuestJourneyGeneration } from "../../services/marketplaceGuestJourney";
import "../auth/AccountSignup.css";
import "./MarketplaceCustomerOtpAuth.css";

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const OTP = /^\d{6}$/;
const WAIT_SECONDS = 65;

function safeReturn(value) {
  const path = String(value || "");
  return (path === "/marketplace" || path.startsWith("/marketplace/")) && !path.startsWith("//") && !path.includes("\\") && !/[\u0000-\u001f\u007f]/.test(path)
    ? path : "/marketplace/account";
}

function CodeBoxes({ code, onChange, disabled }) {
  const refs = useRef([]);
  function input(index, value) {
    const digits = value.replace(/\D/g, "");
    const next = Array.from({ length: 6 }, (_, i) => code[i] || "");
    if (digits.length > 1) {
      digits.slice(0, 6 - index).split("").forEach((digit, offset) => { next[index + offset] = digit; });
      onChange(next.join(""));
      refs.current[Math.min(index + digits.length, 5)]?.focus();
    } else {
      next[index] = digits;
      onChange(next.join(""));
      if (digits && index < 5) refs.current[index + 1]?.focus();
    }
  }
  return (
    <div className="svx-signup-codeboxes" role="group" aria-label="Six-digit verification code">
      {Array.from({ length: 6 }, (_, index) => (
        <input
          key={index}
          ref={element => { refs.current[index] = element; }}
          aria-label={`Digit ${index + 1}`}
          type="text"
          inputMode="numeric"
          autoComplete={index === 0 ? "one-time-code" : "off"}
          maxLength={6}
          value={code[index] || ""}
          required
          disabled={disabled}
          onChange={event => input(index, event.target.value)}
          onPaste={event => {
            const pasted = event.clipboardData.getData("text").trim();
            if (/^\d{1,6}$/.test(pasted)) { event.preventDefault(); input(index, pasted); }
          }}
          onKeyDown={event => {
            if (event.key === "Backspace" && !code[index] && index > 0) {
              const next = Array.from({ length: 6 }, (_, i) => code[i] || "");
              next[index - 1] = "";
              onChange(next.join(""));
              refs.current[index - 1]?.focus();
            }
            if (event.key === "ArrowLeft" && index > 0) refs.current[index - 1]?.focus();
            if (event.key === "ArrowRight" && index < 5) refs.current[index + 1]?.focus();
          }}
        />
      ))}
    </div>
  );
}

export default function MarketplaceCustomerOtpAuth({ mode = "login" }) {
  const creating = mode === "register";
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const returnPath = useMemo(() => safeReturn(params.get("returnTo")), [params]);
  const session = useMarketplaceCustomerSession({ verify: true });
  const [data, setData] = useState({ name: "", email: "" });
  const [stage, setStage] = useState("email");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [resendWait, setResendWait] = useState(0);
  const [hasGuestJourney,setHasGuestJourney]=useState(false);
  const [includeGuestJourney,setIncludeGuestJourney]=useState(false);
  const journeyReceipt=useRef(null);
  const journeyGeneration=useRef(-1);
  useEffect(()=>{const refresh=()=>setHasGuestJourney(pendingGuestJourneyTokens().length>0);refresh();window.addEventListener("storvex:guest-journey-change",refresh);return ()=>window.removeEventListener("storvex:guest-journey-change",refresh);},[stage]);
  const pending = useRef(false);
  const lastAutoAttempt = useRef("");

  // STORVEX_MARKETPLACE_OTP_AUTO_02I
  useEffect(() => {
    if (stage !== "otp" || busy || pending.current) return;

    if (!OTP.test(code)) {
      lastAutoAttempt.current = "";
      return;
    }

    const attempt = `${data.email}:${creating ? "SIGNUP" : "LOGIN"}:${code}`;
    if (lastAutoAttempt.current === attempt) return;

    lastAutoAttempt.current = attempt;
    void verifyCode();
  }, [stage, busy, code, data.email, creating]);


  useEffect(() => {
    if (session.signedIn && !session.checking) navigate(returnPath, { replace: true });
  }, [session.signedIn, session.checking, navigate, returnPath]);

  useEffect(() => {
    if (resendWait <= 0) return undefined;
    const timer = window.setTimeout(() => setResendWait(value => Math.max(0, value - 1)), 1000);
    return () => window.clearTimeout(timer);
  }, [resendWait]);

  function change(name, value) {
    setData(previous => ({ ...previous, [name]: value }));
    setError("");
  }

  async function requestCode(event) {
    event?.preventDefault();
    if (pending.current) return;
    const email = data.email.trim().toLowerCase();
    if (!EMAIL.test(email) || email.length > 254) { setError("Enter a valid email address."); return; }
    if (creating && data.name.trim().length < 2) {
      setError("Enter your full name."); return;
    }
    pending.current = true;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      journeyGeneration.current=currentGuestJourneyGeneration();
      const result = await requestMarketplaceCustomerOtp({
        ...data,
        name: data.name.trim(),
        email,
        purpose: creating ? "SIGNUP" : "LOGIN",
        guestJourneys: includeGuestJourney ? pendingGuestJourneyTokens() : []
      });
      journeyReceipt.current=result?.journeyReceipt||null;
      setData(previous => ({ ...previous, email }));
      lastAutoAttempt.current = "";
      setCode("");
      setStage("otp");
      setResendWait(WAIT_SECONDS);
      setNotice(result?.message || "If the request is eligible, a code will arrive shortly. Check your inbox and spam folder.");
    } catch (err) { setError(err?.message || "Could not request a verification code."); }
    finally { pending.current = false; setBusy(false); }
  }

  async function verifyCode(event) {
    event?.preventDefault();
    if (pending.current) return;
    if (!OTP.test(code)) { setError("Enter the complete six-digit code."); return; }
    pending.current = true;
    setBusy(true);
    setError("");
    try {
      await verifyMarketplaceCustomerOtp({ email: data.email, purpose: creating ? "SIGNUP" : "LOGIN", code, journeyReceipt:journeyGeneration.current===currentGuestJourneyGeneration()?journeyReceipt.current:null });
      setCode("");
      navigate(returnPath, { replace: true });
    } catch (err) { setError(err?.message || "Could not verify the code."); }
    finally { pending.current = false; setBusy(false); }
  }

  function back() {
    if (busy) return;
    lastAutoAttempt.current = "";
    journeyReceipt.current=null; setIncludeGuestJourney(false);
    setStage("email"); setCode(""); setError(""); setNotice(""); setResendWait(0);
  }

  const otherPath = creating ? "/marketplace/account/sign-in" : "/marketplace/account/create";
  return (
    <div className="svx-customer-auth-viewport">
      <MarketplaceHeader />
      <main className="svx-signup svx-market-customer-login">
      <div className="svx-signup-shell">

        <div className="svx-signup-layout">
          <section className="svx-signup-brand" aria-label="Explore Storvex Marketplace">
            <div className="svx-signup-brand__copy">
              <span className="svx-market-customer-eyebrow">STORVEX MARKETPLACE</span>
              <h1>Shopping starts here.</h1>
              <p>Discover products from local stores. Save your favorites and keep track of your orders in one place.</p>

              <div
                className="svx-market-customer-feature-card"
                aria-hidden="true"
              >
                <strong>
                  Everything you love,
                  <span> in one place.</span>
                </strong>
                <div className="svx-market-customer-feature-card__icons">
                  <span><ShoppingBag size={21} strokeWidth={1.8} /></span>
                  <span><Heart size={21} strokeWidth={1.8} /></span>
                  <span><PackageCheck size={21} strokeWidth={1.8} /></span>
                </div>
              </div>


              <p className="svx-market-customer-assurance">No password needed. Verify your email with a one-time code.</p>
            </div>
          </section>
          <div className="svx-signup-main">
            <div className="svx-signup-card">
              {stage === "email" ? (
                <form onSubmit={requestCode}>
                  <span className="svx-signup-kicker">{creating ? "Get started with Storvex Marketplace" : "Welcome back to Storvex Marketplace"}</span>
                  <h2>{creating ? "Create your account." : "Sign in to your account."}</h2>
                  <p className="svx-signup-description">{creating ? "Enter your details to get started. We'll verify your email with a one-time code." : "Enter your email address. We'll send you a code to sign in securely."}</p>
                  {creating ? <>
                    <label htmlFor="svx-market-name">Full name</label>
                    <input id="svx-market-name" type="text" autoComplete="name" required minLength={2} maxLength={160} placeholder="Your full name" disabled={busy} value={data.name} onChange={event => change("name", event.target.value)} />
                  </> : null}
                  <label htmlFor="svx-market-email">Email address</label>
                  <input id="svx-market-email" type="email" inputMode="email" autoComplete="email" required placeholder="you@example.com" disabled={busy} value={data.email} onChange={event => change("email", event.target.value)} />
                  {hasGuestJourney ? <label className="svx-guest-journey-choice"><input type="checkbox" checked={includeGuestJourney} disabled={busy} onChange={event=>setIncludeGuestJourney(event.target.checked)} /><span>Include my recent shopping activity from this tab. Leave unchecked on a shared device.</span></label> : null}
                  {error ? <p className="svx-signup-error" role="alert">{error}</p> : null}
                  <button className="svx-signup-primary" type="submit" disabled={busy || session.checking}>
                    {busy ? "Sending code..." : creating ? "Continue" : "Continue with email"}<ArrowRight size={17} aria-hidden="true" />
                  </button>
                  {creating ? <p className="svx-signup-legal">By continuing, you agree to our <Link to="/terms">Terms of Service</Link> and <Link to="/privacy">Privacy Policy</Link>.</p> : null}
                </form>
              ) : (
                <form className="svx-signup-otp" onSubmit={verifyCode}>
                  <button type="button" className="svx-signup-back" disabled={busy} onClick={back}><ArrowLeft size={16} /> Back</button>
                  <div className="svx-signup-state-icon svx-signup-state-icon--mail"><Mail size={28} aria-hidden="true" /></div>
                  <h2>Check your email</h2>
                  <p className="svx-signup-description">Enter the six-digit verification code for <strong>{data.email}</strong>.</p>
                  <CodeBoxes code={code} onChange={value => { setCode(value); setError(""); }} disabled={busy} />
                  {notice ? <p className="svx-signup-notice" role="status">{notice}</p> : null}
                  {error ? <p className="svx-signup-error" role="alert">{error}</p> : null}
                  <button className="svx-signup-primary" type="submit" disabled={busy || !OTP.test(code)}>
                    {busy ? "Verifying..." : "Verify and continue"}<ArrowRight size={17} aria-hidden="true" />
                  </button>
                  <p className="svx-signup-otp-help">Didn't receive the code? <button type="button" disabled={busy || resendWait > 0} onClick={requestCode}>{resendWait ? `Resend in ${resendWait}s` : "Resend code"}</button></p>
                  <button type="button" className="svx-signup-text-action" disabled={busy} onClick={back}>Change email address</button>
                </form>
              )}
            </div>
            <p className="svx-market-customer-bottom">{creating ? "Already registered?" : "New to Storvex Marketplace?"} <Link to={`${otherPath}?returnTo=${encodeURIComponent(returnPath)}`}>{creating ? "Sign in to your account" : "Create an account"}</Link></p>
            <Link to="/marketplace" className="svx-market-customer-shop">Continue shopping without signing in</Link>
          </div>
        </div>
      </div>
      </main>
    </div>
  );
}
