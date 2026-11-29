import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { changeOwnerDisputeStatus, getOwnerOrderDispute } from "../../services/marketplaceOwnerApi";
import "./MarketplaceOwnerDisputePolish.css";

const STATES = ["UNDER_REVIEW", "WAITING_FOR_BUYER", "RESOLVED", "CLOSED"];
const LABELS = {
  OPEN: "Waiting for review",
  UNDER_REVIEW: "Under review",
  WAITING_FOR_BUYER: "Waiting for customer",
  RESOLVED: "Resolved",
  CLOSED: "Closed",
};
const permittedNextStates = current =>
  STATES.filter(status =>
    status !== current &&
    (current === "OPEN"
      ? ["UNDER_REVIEW", "WAITING_FOR_BUYER"].includes(status)
      : current === "RESOLVED"
        ? status === "CLOSED"
        : true)
  );
const readableDate = value => {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "Date unavailable" : date.toLocaleString();
};

function StatusPicker({ options, value, onChange, disabled }) {
  const [open, setOpen] = useState(false);
  const [position, setPosition] = useState(null);
  const [cursor, setCursor] = useState(0);
  const trigger = useRef(null);
  const menu = useRef(null);
  const id = "svx-web04-owner-status-options";

  useEffect(() => {
    if (!open || disabled) return;
    const update = () => {
      if (!trigger.current) return;
      const bounds = trigger.current.getBoundingClientRect();
      const roomBelow = window.innerHeight - bounds.bottom;
      const desiredHeight = Math.min(options.length * 48 + 12, 228);
      const above = roomBelow < desiredHeight + 10 && bounds.top > roomBelow;
      const available = above ? bounds.top - 12 : roomBelow - 12;
      const height = Math.max(72, Math.min(desiredHeight, available));
      setPosition({
        position: "fixed",
        left: Math.max(8, bounds.left),
        width: Math.min(bounds.width, window.innerWidth - 16),
        maxHeight: height,
        ...(above ? { bottom: window.innerHeight - bounds.top + 5 } : { top: bounds.bottom + 5 }),
      });
    };
    const onPointerDown = event => {
      if (!trigger.current?.contains(event.target) && !menu.current?.contains(event.target)) setOpen(false);
    };
    update();
    window.addEventListener("resize", update);
    window.addEventListener("scroll", update, true);
    document.addEventListener("pointerdown", onPointerDown);
    return () => {
      window.removeEventListener("resize", update);
      window.removeEventListener("scroll", update, true);
      document.removeEventListener("pointerdown", onPointerDown);
    };
  }, [open, disabled, options.length]);

  useEffect(() => {
    if (disabled) setOpen(false);
  }, [disabled]);

  const select = option => {
    onChange(option);
    setOpen(false);
    trigger.current?.focus();
  };
  const onKeyDown = event => {
    if (disabled) return;
    if (event.key === "Escape" && open) {
      event.preventDefault(); setOpen(false); trigger.current?.focus(); return;
    }
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (!open) {
        setCursor(Math.max(0, options.indexOf(value)));
        setOpen(true);
      } else setCursor(old => (old + (event.key === "ArrowDown" ? 1 : -1) + options.length) % options.length);
      return;
    }
    if (event.key === "Home" && open) { event.preventDefault(); setCursor(0); }
    if (event.key === "End" && open) { event.preventDefault(); setCursor(options.length - 1); }
    if ((event.key === "Enter" || event.key === " ") && open) {
      event.preventDefault(); select(options[cursor]);
    }
  };
  return <div className="svx-web04-owner-picker" onKeyDown={onKeyDown}>
    <button ref={trigger} type="button" className="svx-web04-owner-picker-trigger"
      aria-labelledby="svx-web04-owner-status-label" aria-haspopup="listbox" aria-expanded={open} aria-controls={open ? id : undefined}
      disabled={disabled} onClick={() => { setCursor(Math.max(0, options.indexOf(value))); setOpen(!open); }}>
      <span>{value ? LABELS[value] : "Select new status"}</span>
      <span aria-hidden="true" className="svx-web04-owner-picker-chevron">⌄</span>
    </button>
    {open && position && createPortal(<div ref={menu} id={id} role="listbox" tabIndex={-1}
      aria-label="New issue status" className="svx-web04-owner-picker-menu"
      style={position}>
      {options.map((option, index) => <button type="button" key={option} role="option"
        aria-selected={value === option} className={`svx-web04-owner-picker-option${cursor === index ? " is-focused" : ""}`}
        onMouseEnter={() => setCursor(index)} onClick={() => select(option)}>
        <span>{LABELS[option]}</span><span aria-hidden="true">{value === option ? "✓" : ""}</span>
      </button>)}
    </div>, document.body)}
  </div>;
}

export default function MarketplaceOwnerDispute({ request, relevantOnly = false }) {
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
      .catch(err => { if (active) setError(err?.status === 403 || err?.status === 401 ? "You need owner access to review customer issues." : "Customer issue information is temporarily unavailable."); });
    return () => { active = false; };
  }, [tenantId, orderId]);
  const refresh = async () => {
    const data = await getOwnerOrderDispute(tenantId, orderId);
    setResult(data);
  };
  async function submit(event) {
    event.preventDefault();
    if (busy || !next || !result?.caseId || !window.confirm(`Save this update as “${LABELS[next]}”?`)) return;
    setBusy(true); setError("");
    try {
      await changeOwnerDisputeStatus(tenantId, result.caseId, next);
      await refresh(); setNext("");
    } catch { setError("We couldn't confirm this update. Refresh the page to check the current issue status."); }
    finally { setBusy(false); }
  }
  const hasIssue = Boolean(result?.caseId);
  const currentLabel = LABELS[result?.status] || "Status unavailable";
  if (relevantOnly && !hasIssue) {
    if (!error || error === "You need owner access to review customer issues.") return null;
    return <p className="svx-mp03-support-warning" role="status">{error} <button type="button" onClick={async()=>{try{await refresh();setError("");}catch{setError("Customer issue information is temporarily unavailable.");}}}>Retry</button></p>;
  }
  return <section className="svx-web04-owner-case svx-web04-owner-issue" aria-label="Customer issue">
    <header className="svx-issue-head">
      <div>
        <span className="svx-issue-eyebrow">ORDER SUPPORT</span>
        <h3>Customer issue</h3>
        <p>See what's happening and keep your customer informed.</p>
      </div>
      {hasIssue ? <span className={`svx-issue-badge${result.status === "RESOLVED" || result.status === "CLOSED" ? " is-complete" : ""}`}>
        <span className="svx-issue-badge-dot" aria-hidden="true" />{currentLabel}
      </span> : null}
    </header>
    {error ? <p className="svx-issue-feedback" role="status">{error}</p> : null}
    {!result && !error ? <p className="svx-issue-feedback" role="status">Loading issue details…</p> : null}
    {result?.status === "NONE_RECORDED" ? <p className="svx-issue-empty">There are no reported issues for this order.</p> : null}
    {hasIssue ? <>
      <div className="svx-issue-overview">
        <span className="svx-issue-small-label">CURRENT PROGRESS</span>
        <strong>{currentLabel}</strong>
        <p>{result.status === "OPEN" ? "The customer has reported an issue. Review it and choose what happens next."
          : result.status === "UNDER_REVIEW" ? "Your store is reviewing the customer's issue."
          : result.status === "WAITING_FOR_BUYER" ? "You're waiting for the customer to respond."
          : result.status === "RESOLVED" ? "The issue has been marked as resolved."
          : result.status === "CLOSED" ? "This issue has been closed."
          : "Check the latest progress below."}</p>
      </div>
      {Array.isArray(result.history) && result.history.length ? <div className="svx-issue-history">
        <h4>What's happened so far</h4>
        <ol>
          {result.history.map((entry, i) => <li key={`${entry.at}-${i}`}>
            <span className="svx-issue-history-marker" aria-hidden="true" />
            <div className="svx-issue-history-body">
              <strong>{entry.status === "OPEN" && entry.actor === "BUYER" ? "Customer reported an issue" : LABELS[entry.status] || "Progress updated"}</strong>
              <span>{readableDate(entry.at)}</span>
            </div>
          </li>)}
        </ol>
      </div> : null}
      {result.status !== "CLOSED" ? <form onSubmit={submit} className="svx-web04-owner-case-controls svx-web04-owner-issue-controls svx-issue-action">
        <div className="svx-issue-action-heading">
          <h4>What happens next?</h4>
          <p>Choose the next step to keep your customer updated.</p>
        </div>
        <div className="svx-issue-action-fields">
          <div className="svx-issue-select-wrap">
            <label id="svx-web04-owner-status-label" className="svx-web04-owner-issue-label">Next step</label>
            <StatusPicker options={permittedNextStates(result.status)} value={next} onChange={setNext} disabled={busy}/>
          </div>
          <button type="submit" className="svx-web04-owner-issue-save" disabled={busy || !next}>{busy ? "Saving…" : "Save update"}</button>
        </div>
        <p className="svx-issue-safety-note">Payment and refunds are handled separately.</p>
      </form> : <p className="svx-issue-safety-note svx-issue-closed">This issue is closed. Payment and refunds are handled separately.</p>}
    </> : null}
  </section>;
}
