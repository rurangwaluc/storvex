/** Print an independent, store-issued order document, never the application page. */
export function printSellerOrderDocument(source) {
  if (!source || typeof document === "undefined") return false;
  const content = source.querySelector(".svx-orderdoc-v3-content");
  if (!content) return false;
  const frame = document.createElement("iframe");
  frame.setAttribute("title", "Store order summary print document");
  frame.setAttribute("aria-hidden", "true");
  frame.style.cssText = "position:fixed!important;left:-10000px!important;top:0!important;width:1px!important;height:1px!important;border:0!important;opacity:0!important;pointer-events:none!important";
  document.body.appendChild(frame);
  const win = frame.contentWindow;
  const doc = frame.contentDocument;
  if (!win || !doc) { frame.remove(); return false; }
  let cleaned = false;
  const cleanup = () => {
    if (cleaned) return;
    cleaned = true;
    win.removeEventListener("afterprint", cleanup);
    frame.remove();
  };
  const fallbackCleanup = () => window.setTimeout(cleanup, 120000);
  try {
    doc.open();
    doc.write(`<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Store order summary</title><style>
      @page { size: A4; margin: 13mm; }
      *, *::before, *::after { box-sizing: border-box; box-shadow: none !important; text-shadow: none !important; background-image: none !important; }
      html, body { margin: 0 !important; padding: 0 !important; background: #fff !important; color: #20241d !important; color-scheme: only light !important; font: 12px/1.5 Arial, Helvetica, sans-serif; }
      body { width: 100%; }
      .svx-orderdoc-v3-content { width: 100%; padding: 0; margin: 0; background: white !important; }
      .svx-seller-document-heading { display: flex; justify-content: space-between; align-items: flex-start; gap: 22px; padding: 0 0 18px; border-bottom: 1px solid #d9dfd4; }
      .svx-seller-document-store, .svx-seller-document-ref { display: flex; flex-direction: column; gap: 4px; min-width: 0; }
      .svx-seller-document-ref { text-align: right; align-items: flex-end; }
      .svx-seller-document-caption { font-size: 10px; font-weight: 700; letter-spacing: .12em; color: #646d60; }
      .svx-seller-document-store > strong { font-size: 22px; letter-spacing: -.025em; }
      .svx-seller-document-ref > strong { font-size: 12px; overflow-wrap: anywhere; }
      .svx-seller-document-store > span:not(.svx-seller-document-caption), .svx-seller-document-ref > span:not(.svx-seller-document-caption) { font-size: 11px; color: #555d53; }
      .svx-seller-document-facts { display: flex; flex-wrap: wrap; gap: 24px; padding: 14px 0; border-bottom: 1px solid #d9dfd4; }
      .svx-seller-document-facts > div { display: flex; flex-direction: column; gap: 3px; min-width: 125px; }
      .svx-seller-document-facts span { font-size: 11px; color: #555d53; }
      .svx-seller-document-facts strong { font-size: 12px; }
      .svx-orderdoc-v3-section { margin-top: 18px; }
      h3 { font-size: 14px; margin: 0 0 12px; }
      .svx-seller-document-items-head, .svx-seller-document-item { display: grid; grid-template-columns: minmax(0,2.8fr) .45fr 1.35fr 1.4fr; gap: 12px; align-items: start; }
      .svx-seller-document-items-head { padding: 9px 0; border-bottom: 1px solid #d9dfd4; font-size: 10px; font-weight: 700; letter-spacing: .07em; text-transform: uppercase; color: #555d53; }
      .svx-seller-document-items-head span:last-child, .svx-seller-document-item > strong:last-child { text-align: right; }
      .svx-seller-document-item { padding: 13px 0; border-bottom: 1px solid #d9dfd4; break-inside: avoid; }
      .svx-seller-document-item strong { font-size: 12px; overflow-wrap: anywhere; }
      .svx-orderdoc-v3-calculation { width: 48%; margin: 12px 0 14px auto; }
      .svx-orderdoc-v3-calculation > div { display: flex; justify-content: space-between; gap: 18px; padding: 5px 0; }
      .svx-orderdoc-v3-grand-total { border-top: 1px solid #d9dfd4; margin-top: 5px; padding-top: 10px !important; font-size: 14px; font-weight: 700; }
      .svx-seller-document-payment { display: grid; grid-template-columns: minmax(0,1fr) minmax(0,1.6fr); gap: 18px; padding: 15px 0; border-top: 1px solid #d9dfd4; }
      .svx-seller-document-payment p, .svx-seller-document-case p { margin: 4px 0; font-size: 11px; color: #555d53; }
      .svx-seller-document-case { border-top: 1px solid #d9dfd4; padding: 10px 0; }
      .svx-seller-document-footer { display: flex; justify-content: space-between; gap: 24px; border-top: 1px solid #d9dfd4; padding-top: 15px; margin-top: 6px; break-inside: avoid; }
      .svx-seller-document-footer > div { display: flex; flex-direction: column; gap: 3px; flex: 1; }
      .svx-seller-document-footer p { flex: 1; margin: 0; font-size: 11px; color: #555d53; }
      .svx-seller-document-footer span { font-size: 11px; color: #555d53; }
      .svx-seller-document-heading, .svx-seller-document-facts, .svx-seller-document-payment { break-inside: avoid; }
      @media print { html, body, .svx-orderdoc-v3-content { background: white !important; } }
    </style></head><body></body></html>`);
    doc.close();
    doc.body.appendChild(content.cloneNode(true));
    win.addEventListener("afterprint", cleanup, { once: true });
    // Use this isolated frame: it contains no marketplace header, footer, overlay, or global CSS.
    win.focus();
    win.print();
    fallbackCleanup();
    return true;
  } catch (error) {
    cleanup();
    throw error;
  }
}
