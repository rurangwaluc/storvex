// STORVEX_S06_COST_ENTRY_UI
import { useEffect, useState } from "react";
import inventoryApi from "../../services/inventoryApi";
import { useAuthRole } from "../../auth/useAuthRole";
import "./InventoryCostFields.css";

export function useInventoryCostAccess(enabled = true) {
  const role = useAuthRole();
  const [access, setAccess] = useState(null);

  useEffect(() => {
    let alive = true;
    let generation = 0;

    async function load() {
      const request = ++generation;
      setAccess(null);

      if (!enabled) return;

      try {
        const result = await inventoryApi.getInventorySummary();

        if (alive && request === generation) {
          setAccess({
            active: result?.historicalCostingActive === true,
            owner: role === "OWNER" && result?.canViewCosts === true,
          });
        }
      } catch {
        if (alive && request === generation) {
          setAccess({ unavailable: true });
        }
      }
    }

    load();

    window.addEventListener("storvex:branch-changed", load);
    window.addEventListener("storvex:workspace-refreshed", load);

    return () => {
      alive = false;
      generation++;
      window.removeEventListener("storvex:branch-changed", load);
      window.removeEventListener("storvex:workspace-refreshed", load);
    };
  }, [enabled, role]);

  return {
    ready: access !== null && !access?.unavailable,
    active: access?.active === true,
    owner: role === "OWNER" && access?.owner === true,
  };
}

export function validCost(value) {
  return typeof value === "string" &&
    /^[0-9]+(?:[.][0-9]{1,6})?$/.test(value.trim());
}

export function validEvidence(value) {
  return typeof value === "string" &&
    value.trim().length > 0 &&
    value.trim().length <= 250;
}

export function positiveStockChange(form, currentQty) {
  const type = String(form?.type || "").toUpperCase();

  return type === "RESTOCK" ||
    (type === "CORRECTION" &&
     Number(form?.newStockQty) > Number(currentQty));
}

export function acquisitionError(form, currentQty, access) {
  if (!access.ready) {
    return "Stock cost requirements could not be confirmed. Try again.";
  }

  if (!access.active || !positiveStockChange(form, currentQty)) {
    return "";
  }

  if (![
    "SUPPLIER_DELIVERY",
    "OPENING_STOCK",
    "FOUND_STOCK",
    "OTHER",
  ].includes(String(form?.reason || "").toUpperCase())) {
    return "Use the original return or transfer transaction.";
  }

  if (!access.owner) {
    return "Owner access is required to establish acquisition cost.";
  }

  if (!validCost(form.acquisitionUnitCost) ||
      !validEvidence(form.acquisitionEvidenceReference)) {
    return "Enter the acquisition unit cost and supporting evidence.";
  }

  return "";
}

export function AcquisitionCostFields({
  form, currentQty, access, onChange, saving
}) {
  if (!access.active ||
      !positiveStockChange(form, currentQty)) {
    return null;
  }

  if (!access.owner) {
    return <p className="svx-cost-guidance">
      Owner authorization is required for this stock receipt.
    </p>;
  }

  if (![
    "SUPPLIER_DELIVERY",
    "OPENING_STOCK",
    "FOUND_STOCK",
    "OTHER",
  ].includes(String(form?.reason || "").toUpperCase())) {
    return <p className="svx-cost-guidance">
      Use the original return or transfer transaction.
    </p>;
  }

  return <section className="svx-cost-fields">
    <label>
      <span>Acquisition unit cost</span>
      <input
        type="text"
        inputMode="decimal"
        autoComplete="off"
        value={form.acquisitionUnitCost || ""}
        onChange={e => onChange(
          "acquisitionUnitCost", e.target.value
        )}
        placeholder="0"
        disabled={saving}
      />
    </label>
    <label>
      <span>Supporting evidence</span>
      <input
        type="text"
        maxLength={250}
        autoComplete="off"
        value={form.acquisitionEvidenceReference || ""}
        onChange={e => onChange(
          "acquisitionEvidenceReference", e.target.value
        )}
        placeholder="Invoice or acquisition reference"
        disabled={saving}
      />
    </label>
    <small>Enter the actual acquisition cost, not the selling price.</small>
  </section>;
}
