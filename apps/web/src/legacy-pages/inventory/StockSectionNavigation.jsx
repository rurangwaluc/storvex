import StockCorrectionsPanel from "./StockCorrectionsPanel";
// STORVEX_STOCK_RESPONSIVE_CORRECTIONS_V1_20261123 — responsive stock workspace; no authorization bypass.
// STORVEX_STOCK_APPROVED_SECTION_04A_20261123 — one unified activity heading in the existing movement board.
// STORVEX_STOCK_APPROVED_SECTION_03_20261123
// Three visible destinations. Do not invent correction permissions or mutation endpoints.
import { useState } from "react";
import { Boxes, ArrowLeftRight, ClipboardCheck } from "lucide-react";
import "./StockSectionNavigation.css";

const sections = [
  { id: "levels", label: "Stock levels", Icon: Boxes },
  { id: "movements", label: "Movements", Icon: ArrowLeftRight },
  { id: "corrections", label: "Corrections", Icon: ClipboardCheck },
];

export default function StockSectionNavigation({ onOpenProducts, children, levels }) {
  const [section, setSection] = useState("levels");
  return (
    <section className="svx-stock-v3" aria-label="Stock workspace sections">
      <div className="svx-stock-v3-nav" role="tablist" aria-label="Stock sections">
        {sections.map(({ id, label, Icon }) => (
          <button key={id} type="button" role="tab"
            id={`svx-stock-v3-tab-${id}`}
            aria-selected={section === id}
            aria-controls={`svx-stock-v3-panel-${id}`}
            className={section === id ? "is-active" : ""}
            onClick={() => setSection(id)}>
            <Icon size={18} strokeWidth={1.9} aria-hidden="true" />
            <span>{label}</span>
          </button>
        ))}
      </div>
      {/* STORVEX_STOCK_SECTION_04D_SINGLE_PANEL_20261123: mount one active panel only.
          No inactive hidden panels occupy space or mount duplicate movement requests. */}
      {section === "levels" && (
        <div role="tabpanel" id="svx-stock-v3-panel-levels" aria-labelledby="svx-stock-v3-tab-levels">
          {levels || children}
        </div>
      )}
      {section === "movements" && (
        <div role="tabpanel" id="svx-stock-v3-panel-movements" aria-labelledby="svx-stock-v3-tab-movements">
          {children}
        </div>
      )}
      {section === "corrections" && (
        <div role="tabpanel" id="svx-stock-v3-panel-corrections" aria-labelledby="svx-stock-v3-tab-corrections">
          <StockCorrectionsPanel />
        </div>
      )}
    </section>
  );
}
