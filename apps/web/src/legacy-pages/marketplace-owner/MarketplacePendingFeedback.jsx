import { useCallback, useEffect, useState } from "react";
import { Check, MessageSquare, RefreshCw, Star, X } from "lucide-react";
import { apiFetch } from "../../services/apiClient";
import MarketplaceOwnerHeader from "./MarketplaceOwnerHeader";
import "./MarketplaceOwner.css";
import "./MarketplaceFeedbackModeration.css";

const LABELS = { reviews: "Reviews", comments: "Comments" };

export default function MarketplacePendingFeedback() {
  const [kind, setKind] = useState("reviews");
  const [page, setPage] = useState(1);
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [workingId, setWorkingId] = useState("");
  const [message, setMessage] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const result = await apiFetch(`/tenants/marketplace/feedback/pending?kind=${kind}&page=${page}`);
      setData(result);
    } catch (err) {
      setData(null);
      setError(err?.message || "Unable to load pending feedback.");
    } finally {
      setLoading(false);
    }
  }, [kind, page]);

  useEffect(() => { load(); }, [load]);

  async function decide(id, action) {
    if (workingId || !["approve", "reject"].includes(action)) return;
    setWorkingId(id);
    setMessage("");
    setError("");
    try {
      await apiFetch(`/tenants/marketplace/feedback/${kind}/${encodeURIComponent(id)}/${action}`, { method: "POST" });
      setMessage(`Feedback ${action === "approve" ? "approved" : "rejected"}.`);
      await load();
    } catch (err) {
      setError(err?.message || "The moderation decision failed.");
    } finally {
      setWorkingId("");
    }
  }

  const items = Array.isArray(data?.items) ? data.items : [];
  const pagination = data?.pagination || {};
  return (
    <div className="svx-market-owner-page svx-feedback-owner-page">
      <div className="svx-market-owner-shell">
        <h2>Pending feedback moderation</h2>
        <section className="svx-feedback-owner-panel" aria-label="Pending customer feedback">
          <div className="svx-feedback-owner-toolbar">
            <div className="svx-feedback-owner-switch" role="group" aria-label="Feedback type">
              {Object.entries(LABELS).map(([value, label]) => (
                <button key={value} type="button" className={kind === value ? "is-active" : ""}
                  aria-pressed={kind === value} onClick={() => { setKind(value); setPage(1); setMessage(""); }}>
                  {value === "reviews" ? <Star size={17} /> : <MessageSquare size={17} />}{label}
                </button>
              ))}
            </div>
            <button className="svx-feedback-owner-refresh" type="button" onClick={load} disabled={loading || !!workingId}>
              <RefreshCw size={16} /> Refresh
            </button>
          </div>
          {error && <p role="alert" className="svx-feedback-owner-error">{error}</p>}
          {message && <p role="status" className="svx-feedback-owner-message">{message}</p>}
          {loading ? <p className="svx-feedback-owner-notice" role="status">Loading pending feedback…</p> :
            items.length === 0 ? <div className="svx-feedback-owner-empty">No pending {kind} for your store.</div> :
            <div className="svx-feedback-owner-list">
              {items.map(item => <article className="svx-feedback-owner-item" key={item.id}>
                <div className="svx-feedback-owner-details">
                  <div className="svx-feedback-owner-meta"><span>{item.customer?.name || "Customer"}</span><time dateTime={item.createdAt}>{new Date(item.createdAt).toLocaleDateString()}</time></div>
                  <h2>{item.product?.name || "Product"}</h2>
                  {kind === "reviews" && <p className="svx-feedback-owner-rating" aria-label={`${item.rating} out of 5 stars`}><Star size={16} fill="currentColor" /> {item.rating}/5</p>}
                  <p className="svx-feedback-owner-body">{item.body}</p>
                </div>
                <div className="svx-feedback-owner-actions">
                  <button type="button" className="svx-feedback-owner-approve" disabled={!!workingId} onClick={() => decide(item.id, "approve")}><Check size={16} /> Approve</button>
                  <button type="button" className="svx-feedback-owner-reject" disabled={!!workingId} onClick={() => decide(item.id, "reject")}><X size={16} /> Reject</button>
                </div>
              </article>)}
            </div>}
          <div className="svx-feedback-owner-pagination">
            <span>{Number(pagination.total || 0)} pending {kind}</span>
            <div><button type="button" onClick={() => setPage(p => Math.max(1, p - 1))} disabled={page <= 1 || loading || !!workingId}>Previous</button>
              <span>Page {page} of {Math.max(1, Number(pagination.pages || 1))}</span>
              <button type="button" onClick={() => setPage(p => p + 1)} disabled={page >= Number(pagination.pages || 1) || loading || !!workingId}>Next</button></div>
          </div>
        </section>
      </div>
    </div>
  );
}
