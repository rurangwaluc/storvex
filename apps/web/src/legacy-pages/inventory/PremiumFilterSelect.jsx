// STORVEX_MP03_MODAL_DROPDOWN_FIX
import { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";

// STORVEX_P03_PORTAL_V1
export default function PremiumFilterSelect({
  label, value, options, onChange, disabled = false, drawer = false, required = false,
}) {
  const [open, setOpen] = useState(false);
  const [position, setPosition] = useState(null);
  const [retained, setRetained] = useState(false);
  useEffect(() => {
    if (open) { setRetained(true); return; }
    const timer = window.setTimeout(() => setRetained(false), 150);
    return () => window.clearTimeout(timer);
  }, [open]);
  useEffect(() => { if (disabled) setOpen(false); }, [disabled]);
  const root = useRef(null);
  const trigger = useRef(null);
  const menu = useRef(null);
  const id = useId();
  const selectedIndex = Math.max(
    0, options.findIndex((item) => item.value === value)
  );
  const selected = options[selectedIndex];

  useEffect(() => {
    const siblingOpen = (event) => {
      if (event.detail !== id) setOpen(false);
    };
    document.addEventListener("svx-p03-menu-open", siblingOpen);
    return () => {
      document.removeEventListener("svx-p03-menu-open", siblingOpen);
    };
  }, [id]);

  useEffect(() => {
    if (!open) return undefined;

    const update = () => {
      const rect = trigger.current?.getBoundingClientRect();
      if (!rect) return;
      // STORVEX_P03_PORTAL_STYLE_FIX
      const panel = trigger.current?.closest(
        ".svx-p03-filter-panel"
      );
      const theme = window.getComputedStyle(
        panel || trigger.current
      );
      const surface = drawer ? (theme.getPropertyValue("--drawer-surface").trim() || theme.backgroundColor) : theme.backgroundColor;
      const foreground = theme.color;
      const borderColor = theme.getPropertyValue(
        drawer ? "--drawer-line" : "--inventory-line-soft"
      ).trim() || "rgba(128,128,128,.25)";

      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const width = Math.min(
        Math.max(rect.width, 180), vw - 24
      );
      const left = Math.max(
        12, Math.min(rect.left, vw - width - 12)
      );
      const desired = Math.min(options.length * (drawer ? 46 : 39) + 12, drawer ? 290 : 228);
      const below = vh - rect.bottom - 12;
      const above = rect.top - 12;
      const upward = below < desired && above > below;
      const space = upward ? above : below;
      const height = Math.max(48, Math.min(desired, space - 6));

      setPosition({
        left,
        width,
        top: upward
          ? Math.max(8, rect.top - height - 6)
          : rect.bottom + 6,
        maxHeight: height,
        surface,
        foreground,
        borderColor,
      });
    };

    const outside = (event) => {
      if (!root.current?.contains(event.target) &&
          !menu.current?.contains(event.target)) {
        setOpen(false);
      }
    };

    const escape = (event) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopImmediatePropagation();
      setOpen(false);
      trigger.current?.focus({ preventScroll: true });
    };

    update();
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", escape);
    window.addEventListener("resize", update);
    window.addEventListener("scroll", update, true);

    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("keydown", escape);
      window.removeEventListener("resize", update);
      window.removeEventListener("scroll", update, true);
    };
  }, [open, options.length, drawer]);

  const insideModal = Boolean(
    trigger.current?.closest("dialog[open]")
  );

  const ready = Boolean(position);
  useEffect(() => {
    if ((drawer || insideModal) && open && ready) {
      const option = menu.current?.querySelectorAll('[role="option"]')[selectedIndex];
      option?.focus({ preventScroll: true });
      option?.scrollIntoView({ block: "nearest" });
    }
  }, [drawer, insideModal, open, ready, selectedIndex]);

  function toggle() {
    if (disabled) return;
    if (!open) {
      document.dispatchEvent(
        new CustomEvent("svx-p03-menu-open", { detail: id })
      );
    }
    setOpen((current) => !current);
  }

  function choose(item) {
    if (disabled || !open) return;
    onChange(item.value);
    setOpen(false);
    trigger.current?.focus({ preventScroll: true });
  }

  function moveFocus(event, index) {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      setOpen(false);
      trigger.current?.focus({ preventScroll: true });
      return;
    }

    const next = event.key === "ArrowDown"
      ? (index + 1) % options.length
      : event.key === "ArrowUp"
        ? (index - 1 + options.length) % options.length
        : event.key === "Home"
          ? 0
          : event.key === "End"
            ? options.length - 1
            : null;

    if (next === null) return;
    event.preventDefault();
    menu.current?.querySelectorAll('[role="option"]')[next]
      ?.focus({ preventScroll: true });
    if (drawer) menu.current?.querySelectorAll('[role="option"]')[next]?.scrollIntoView({ block: "nearest" });
  }

  return (
    <div className="svx-premium-select" ref={root}>
      <span className="svx-premium-select-label" id={`${id}-label`}>{label}{required && <b aria-hidden="true"> *</b>}</span>
      <button
        ref={trigger}
        type="button"
        className={`svx-premium-select-trigger${
          open ? " is-open" : ""
        }`}
        disabled={disabled}
        aria-labelledby={`${id}-label ${id}-value`}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={toggle}
        onKeyDown={(event) => {
          if (event.key === "ArrowDown" ||
              event.key === "ArrowUp") {
            event.preventDefault();
            if (!open) toggle();
          }
        }}
      >
        <span id={`${id}-value`}>{selected?.label || "Select"}</span>
        <svg width="16" height="16" viewBox="0 0 24 24"
          fill="none" stroke="currentColor" strokeWidth="1.8"
          aria-hidden="true">
          <path d="m6 9 6 6 6-6" />
        </svg>
      </button>

      {(open || (drawer && retained)) && position && createPortal(
        <div
          ref={menu}
          id={id}
          data-svx-p03-portal=""
          role="listbox"
          aria-label={label}
          className={`svx-premium-select-options${drawer ? " svx-restock-reason-menu" : ""}${open ? " is-open" : " is-closing"}`}
          aria-hidden={!open}
          aria-required={required}
          style={insideModal ? {
            position: "relative",
            inset: "auto",
            width: "100%",
            maxHeight: 190,
            overflowY: "auto",
            boxSizing: "border-box",
            background: "var(--mp03-surface)",
            color: "var(--mp03-text)",
            border: "1px solid var(--mp03-line)",
            borderRadius: 8,
            padding: 4,
            boxShadow: "none",
          } : {
            position: "fixed",
            top: position.top,
            left: position.left,
            width: position.width,
            maxHeight: position.maxHeight,
            overflowY: "auto",
            zIndex: drawer ? 2147483647 : 2147483000,
            background: position.surface,
            color: position.foreground,
            border: `1px solid ${position.borderColor}`,
            borderRadius: 11,
            padding: 5,
            boxShadow: drawer ? "0 4px 16px rgba(0,0,0,.10)" : "0 12px 30px rgba(0,0,0,.16)",
          }}
        >
          {options.map((item, index) => (
            <button
              key={item.value}
              type="button"
              role="option"
              aria-selected={value === item.value}
              disabled={disabled || !open}
              className={`svx-premium-select-option${
                value === item.value ? " is-selected" : ""
              }`}
              onClick={() => choose(item)}
              onKeyDown={(event) => moveFocus(event, index)}
            >
              <span>{item.label}</span>
              {value === item.value && <span aria-hidden="true">✓</span>}
            </button>
          ))}
        </div>,
        insideModal ? root.current : document.body
      )}
    </div>
  );
}
