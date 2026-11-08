import { useEffect, useState } from "react";
import { changeOwnerDisputeStatus, getOwnerOrderDispute } from "../../services/marketplaceOwnerApi";
const STATES = ["UNDER_REVIEW", "WAITING_FOR_BUYER", "RESOLVED", "CLOSED"];
const LABELS = { OPEN: "Case opened", UNDER_REVIEW: "Under review", WAITING_FOR_BUYER: "Waiting for buyer", RESOLVED: "Resolved", CLOSED: "Closed" };
export default function MarketplaceOwnerDispute({ request }) {
  const tenantId = request?.tenantId;
  const orderId = request?.id;
  const [result, setResult] = useState(null);
  const [busy, setBusy] = useState(false);
  const [next, setNext] = useState("");
  const [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    setResult(null); setError(""); setNext("");
    if (!tenantId || !orderId) return () => { active = false; };
    getOwnerOrderDispute(tenantId, orderId)
      .then(data => { if (active) setResult(data); })
      .catch(err => { if (active) setError(err?.status === 403 || err?.status === 401 ? "Owner access required for dispute review." : "Dispute review is not available yet."); });
    return () => { active = false; };
  }, [tenantId, orderId]);
  const refresh = async () => {
    const data = await getOwnerOrderDispute(tenantId, orderId);
    setResult(data);
  };
  async function submit(event) {
    event.preventDefault();
    if (busy || !next || !result?.caseId || !window.confirm(`Update nonfinancial case progress to ${LABELS[next]}?`)) return;
    setBusy(true); setError("");
    try {
      await changeOwnerDisputeStatus(tenantId, result.caseId, next);
      await refresh(); setNext("");
    } catch { setError("Case update could not be verified. No outcome is confirmed. Refresh to review the case."); }
    finally { setBusy(false); }
  }
  return <section className="svx-web04-owner-case" aria-label="Dispute review">
    <h3>Dispute review</h3>
    <p className="svx-web04-owner-muted">Case progress only. This cannot approve a refund, confirm payment, or move funds.</p>
    {error ? <p role="status">{error}</p> : null}
    {!result && !error ? <p role="status">Checking authorized dispute records…</p> : null}
    {result?.status === "NONE_RECORDED" ? <p>No dispute case is recorded for this order.</p> : null}
    {result?.caseId ? <>
      <p><strong>Recorded case:</strong> {LABELS[result.status] || "Unavailable"}</p>
      <p className="svx-web04-owner-muted">Case reference: {result.caseId}</p>
      {Array.isArray(result.history) && result.history.length ? <div><strong>Recorded history</strong><ul>
        {result.history.map((entry, i) => <li key={`${entry.at}-${i}`}>{LABELS[entry.status] || "Status unavailable"} · {entry.actor === "BUYER" ? "Buyer" : "Authorized owner"} · {new Date(entry.at).toLocaleString()}</li>)}
      </ul></div> : null}
      {result.status !== "CLOSED" ? <form onSubmit={submit} className="svx-web04-owner-case-controls">
        <label>Update nonfinancial status
          <select value={next} onChange={event => setNext(event.target.value)} disabled={busy}>
            <option value="">Choose a status</option>
            {STATES.filter(status => status !== result.status && (result.status === "OPEN" ? ["UNDER_REVIEW", "WAITING_FOR_BUYER"].includes(status) : result.status === "RESOLVED" ? status === "CLOSED" : true)).map(status => <option value={status} key={status}>{LABELS[status]}</option>)}
          </select>
        </label>
        <button type="submit" disabled={busy || !next}>{busy ? "Checking…" : "Confirm update"}</button>
      </form> : null}
    </> : null}
  </section>;
}
