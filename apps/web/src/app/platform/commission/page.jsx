"use client";

import { useState, useEffect } from "react";

const POLICY = "svx_rw_platform_3pct_v1";
const API = "/api/platform";
const CONFIRM = "APPROVE_STORVEX_RW_RWF_3_PERCENT";

const panel = {
  maxWidth: 540,
  margin: "64px auto",
  padding: 28,
  border: "1px solid #d8dee7",
  borderRadius: 16,
  background: "#ffffff",
  color: "#172438",
  fontFamily: "Arial, sans-serif",
};

const field = {
  boxSizing: "border-box",
  width: "100%",
  padding: "13px 14px",
  border: "1px solid #b7c2d1",
  borderRadius: 8,
  fontSize: 15,
};

const action = {
  width: "100%",
  padding: "13px 16px",
  marginTop: 18,
  border: 0,
  borderRadius: 8,
  background: "#123d75",
  color: "white",
  fontWeight: 700,
  cursor: "pointer",
};

async function request(path, body, token) {
  const response = await fetch(`${API}${path}`, {
    method: "POST",
    cache: "no-store",
    credentials: "same-origin",
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(body),
  });

  const data = await response.json().catch(() => ({}));

  if (!response.ok) {
    throw new Error(
      data.code || data.message || `Request failed (${response.status})`
    );
  }

  return data;
}

export default function PlatformCommissionPage() {
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [stage, setStage] = useState("email");
  const [token, setToken] = useState("");
  const [user, setUser] = useState(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [approved, setApproved] = useState(false);
  const [summary,setSummary]=useState(null);
  const [summaryLoading,setSummaryLoading]=useState(false);
  const [summaryError,setSummaryError]=useState("");

  useEffect(()=>{
    if(stage!=="owner" || !token) return;

    const controller=new AbortController();
    let active=true;

    setSummary(null);
    setSummaryLoading(true);
    setSummaryError("");

    (async()=>{
      try {
        const response=await fetch(
          `${API}/marketplace/commission-policies/recorded-summary`,
          {
            method:"GET",
            headers:{Authorization:`Bearer ${token}`},
            cache:"no-store",
            credentials:"same-origin",
            signal:controller.signal
          }
        );

        if(!response.ok)
          throw new Error("Financial records are unavailable.");

        const result=await response.json();

        if(result.environment!=="TEST" ||
           result.currency!=="RWF" ||
           result.commissionRateBps!==300 ||
           result.financialReleaseAuthorized!==false ||
           result.payoutAuthorized!==false ||
           result.settlementStatus!=="PENDING" ||
           !Array.isArray(result.records))
          throw new Error("Financial response could not be verified.");

        if(active)setSummary(result);

      } catch(error) {
        if(active && error.name!=="AbortError")
          setSummaryError("Recorded commission information is unavailable.");
      } finally {
        if(active)setSummaryLoading(false);
      }
    })();

    return ()=>{
      active=false;
      controller.abort();
    };
  },[stage,token]);

  function money(value) {
    if(typeof value!=="string" ||
       !/^(0|[1-9][0-9]*)$/.test(value))
      return "Not available";
    return "RWF "+BigInt(value).toLocaleString("en-US");
  }

  async function run(work) {
    if (busy) return;
    setBusy(true);
    setMessage("");
    try {
      await work();
    } catch (error) {
      setMessage(error.message || "Request failed.");
    } finally {
      setBusy(false);
    }
  }

  function signOut() {
    setToken("");
    setSummary(null);
    setSummaryLoading(false);
    setSummaryError("");
    setUser(null);
    setCode("");
    setStage("email");
    setApproved(false);
    setMessage("Signed out of this page.");
  }

  async function sendCode(event) {
    event.preventDefault();
    await run(async () => {
      await request("/auth/otp/request", {
        email: email.trim().toLowerCase(),
      });
      setStage("code");
      setMessage(
        "If this is an eligible Platform Owner email, a sign-in code will be sent."
      );
    });
  }

  async function verifyCode(event) {
    event.preventDefault();
    await run(async () => {
      const result = await request("/auth/otp/verify", {
        email: email.trim().toLowerCase(),
        code: code.trim(),
      });

      if (!result.token) {
        throw new Error("Platform session was not returned.");
      }

      const response = await fetch(`${API}/auth/me`, {
        headers: { Authorization: `Bearer ${result.token}` },
        cache: "no-store",
        credentials: "same-origin",
      });

      if (!response.ok) {
        throw new Error("Platform session verification failed.");
      }

      const identity = await response.json();
      const owner = identity.platformUser || identity.user;

      if (
        !owner ||
        owner.role !== "PLATFORM_OWNER" ||
        owner.isActive !== true
      ) {
        throw new Error("An active Platform Owner account is required.");
      }

      setToken(result.token);
      setUser(owner);
      setCode("");
      setStage("owner");
      setMessage("Platform Owner verified.");
    });
  }

  async function approve() {
    if (
      !token ||
      !user ||
      user.role !== "PLATFORM_OWNER" ||
      approved
    ) return;

    if (!window.confirm(
      "Approve the STORVEX standard 3% Rwanda/RWF commission? " +
      "This submits a real, audited commercial approval only if the backend permits it. Existing approvals cannot be repeated."
    )) return;

    await run(async () => {
      const result = await request(
        `/marketplace/commission-policies/${POLICY}/approve-platform-default-3-percent`,
        { policyId: POLICY, confirmation: CONFIRM },
        token
      );

      if (
        result.policyId !== POLICY ||
        result.status !== "APPROVED" ||
        result.rateBps !== 300
      ) {
        throw new Error("Approval response verification failed.");
      }

      setApproved(true);
      setMessage("The server confirmed the platform-wide 3% policy approval for this session.");
    });
  }

  return (
    <main style={{
      minHeight: "100vh",
      padding: "24px 16px",
      background: "#f5f7fa",
    }}>
      <section style={panel}>
        <div style={{
          fontSize: 13,
          fontWeight: 700,
          letterSpacing: 1.3,
          color: "#46617e",
        }}>
          STORVEX / PLATFORM OWNER
        </div>

        <h1 style={{ fontSize: 28, margin: "16px 0 8px" }}>
          Marketplace Commission
        </h1>

        <p style={{ color: "#526174", lineHeight: 1.6 }}>
          Review the Rwanda marketplace commission policy.
          Only an authenticated Platform Owner can submit a policy approval.
          This page does not automatically load the current approval status.
        </p>

        {stage === "email" && (
          <form onSubmit={sendCode}>
            <label htmlFor="owner-email">Platform Owner email</label>
            <input
              id="owner-email"
              type="email"
              required
              autoComplete="email"
              style={{ ...field, marginTop: 8 }}
              value={email}
              onChange={(event) => setEmail(event.target.value)}
            />
            <button type="submit" style={action} disabled={busy}>
              {busy ? "Sending…" : "Send sign-in code"}
            </button>
          </form>
        )}

        {stage === "code" && (
          <form onSubmit={verifyCode}>
            <p>Enter the six-digit code sent to your email.</p>
            <label htmlFor="owner-code">Verification code</label>
            <input
              id="owner-code"
              type="text"
              inputMode="numeric"
              pattern="[0-9]{6}"
              maxLength={6}
              required
              autoComplete="one-time-code"
              style={{ ...field, marginTop: 8 }}
              value={code}
              onChange={(event) =>
                setCode(event.target.value.replace(/\D/g, ""))
              }
            />
            <button type="submit" style={action} disabled={busy}>
              {busy ? "Verifying…" : "Verify and continue"}
            </button>
            <button type="button" onClick={signOut}
              style={{ ...action, background: "#64748b" }}>
              Start again
            </button>
          </form>
        )}

        {stage === "owner" && (
          <>
            <p style={{ fontSize: 13 }}>
              Signed in as {user?.email}
            </p>
            <div style={{
              padding: 20,
              border: "1px solid #d8dee7",
              borderRadius: 12,
              marginTop: 20,
            }}>
              <div style={{ color: "#526174" }}>
                Standard marketplace commission
              </div>
              <strong style={{ fontSize: 44 }}>3%</strong>
              <p>Rwanda / RWF</p>
              <p style={{ lineHeight: 1.6 }}>
                Calculated on the product subtotal,
                excluding delivery charges.
                Verified Flutterwave processing fees
                are borne by the seller.
              </p>
              <p>
                This session: <strong>
                  {approved ? "Approval confirmed by server" : "Current approval status not checked"}
                </strong>
              </p>
            </div>

            <section style={{
              marginTop:20,
              border:"1px solid currentColor",
              borderRadius:12,
              padding:16
            }} aria-label="Recorded marketplace commissions">

              <h2 style={{fontSize:18,margin:"0 0 12px"}}>
                Recorded commissions
              </h2>

              {summaryLoading && (
                <div aria-busy="true" role="status">
                  {[0,1,2].map(i=>(
                    <div key={i} style={{
                      height:20,
                      width:i===0?"65%":"85%",
                      borderRadius:6,
                      marginBottom:12,
                      background:"currentColor",
                      opacity:0.08
                    }}/>
                  ))}
                  <span>Checking payment records…</span>
                </div>
              )}

              {summaryError && (
                <p role="status">{summaryError}</p>
              )}

              {summary && (
                <>
                  <p style={{fontSize:12}}>
                    TEST environment / Rwanda / RWF
                  </p>

                  <div style={{fontSize:13}}>
                    Recorded commission
                  </div>

                  <strong style={{
                    fontSize:26,
                    display:"block",
                    marginTop:6
                  }}>
                    {money(summary.recordedCommission)}
                  </strong>

                  <p>Pending settlement</p>

                  <dl style={{
                    display:"grid",
                    gridTemplateColumns:"1fr auto",
                    gap:12,
                    fontSize:14
                  }}>
                    <dt>Recorded customer payments</dt>
                    <dd style={{margin:0}}>
                      {money(summary.recordedCustomerPayments)}
                    </dd>
                    <dt>Recorded transactions</dt>
                    <dd style={{margin:0}}>
                      {summary.recordedTransactions}
                    </dd>
                  </dl>

                  {summary.truncated && (
                    <p>Totals cover only the displayed records.</p>
                  )}

                  <div style={{marginTop:18}}>
                    {summary.records.map(row=>(
                      <div
                        key={`${row.tenantId}:${row.orderId}`}
                        style={{
                          borderTop:"1px solid currentColor",
                          padding:"12px 0",
                          overflowWrap:"anywhere"
                        }}
                      >
                        <strong>{money(row.commission)}</strong>
                        <div style={{fontSize:12,marginTop:6}}>
                          Order reference: {row.orderId}
                        </div>
                        <small>Pending settlement</small>
                      </div>
                    ))}
                  </div>

                  <p style={{fontSize:12,lineHeight:1.6}}>
                    Recorded commission is not settled revenue.
                    No funds have been released.
                  </p>
                </>
              )}
            </section>

            {!approved && (
              <button
                type="button"
                style={action}
                disabled={busy}
                onClick={approve}
              >
                {busy ? "Submitting…" : "Submit 3% policy approval"}
              </button>
            )}

            <button
              type="button"
              onClick={signOut}
              style={{ ...action, background: "#64748b" }}
            >
              Sign out
            </button>
          </>
        )}

        {message && (
          <p role="status" aria-live="polite"
            style={{
              marginTop: 18,
              padding: 12,
              background: "#eef2f7",
              borderRadius: 8,
              overflowWrap: "anywhere",
            }}>
            {message}
          </p>
        )}

        <p style={{
          marginTop: 24,
          fontSize: 12,
          color: "#64748b",
        }}>
          This is the platform-wide policy approval, not the one-time M3
          test fee-policy reconciliation. Approval is checked by the backend;
          payment posting, settlement and payouts remain separate.
        </p>
      </section>
    </main>
  );
}
