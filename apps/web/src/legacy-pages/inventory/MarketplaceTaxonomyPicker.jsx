"use client";

// STORVEX_P05_MARKETPLACE_PREMIUM_TAXONOMY_V1
// Official Marketplace values only. No Add category control.
import { useEffect, useRef, useState } from "react";
import "./ProductCategoryPicker.css";

export default function MarketplaceTaxonomyPicker({
  value = "", options = [], onChange, placeholder = "Choose option",
  searchLabel = "Search options", disabled = false,
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const [up, setUp] = useState(false);
  const [availableHeight, setAvailableHeight] = useState(326);
  const root = useRef(null);
  const menu = useRef(null);
  const search = useRef(null);
  const entries = options.filter(item => item && item.value && item.label);
  const matches = entries.filter(item =>
    item.label.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase())
  );
  const selected = entries.find(item => item.value === value);

  useEffect(() => {
    if (!open || disabled) return;
    const position = () => {
      const rect = root.current?.getBoundingClientRect();
      if (!rect) return;
      const top = window.visualViewport?.offsetTop ?? 0;
      const bottom = top + (window.visualViewport?.height ?? window.innerHeight);
      const below = Math.max(0, bottom - rect.bottom - 12);
      const above = Math.max(0, rect.top - top - 12);
      const ideal = Math.min(326, menu.current?.scrollHeight || 326);
      const flip = below < ideal && above > below;
      setUp(flip);
      setAvailableHeight(Math.max(90, Math.floor(flip ? above : below)));
    };
    position();
    search.current?.focus();
    const outside = event => {
      if (!root.current?.contains(event.target)) setOpen(false);
    };
    document.addEventListener("pointerdown", outside);
    window.addEventListener("resize", position);
    window.addEventListener("scroll", position, true);
    window.visualViewport?.addEventListener("resize", position);
    window.visualViewport?.addEventListener("scroll", position);
    return () => {
      document.removeEventListener("pointerdown", outside);
      window.removeEventListener("resize", position);
      window.removeEventListener("scroll", position, true);
      window.visualViewport?.removeEventListener("resize", position);
      window.visualViewport?.removeEventListener("scroll", position);
    };
  }, [open, disabled]);

  function choose(next) {
    onChange(next);
    setOpen(false);
    setQuery("");
    setActive(0);
  }
  function onKeyDown(event) {
    if (event.key === "Escape" && open) {
      event.preventDefault(); setOpen(false);
    } else if (event.key === "ArrowDown") {
      event.preventDefault();
      if (!open) setOpen(true);
      else setActive(index => Math.min(index + 1, matches.length - 1));
    } else if (event.key === "ArrowUp" && open) {
      event.preventDefault(); setActive(index => Math.max(0, index - 1));
    } else if (event.key === "Enter" && open && matches[active]) {
      event.preventDefault(); choose(matches[active].value);
    }
  }
  return (
    <div className="svx-p05-category svx-p05-marketplace-picker" ref={root} onKeyDown={onKeyDown}>
      <button type="button" className={`svx-p05-category-trigger${open ? " is-open" : ""}`}
        aria-haspopup="listbox" aria-expanded={open} disabled={disabled}
        onClick={() => { setQuery(""); setActive(0); setOpen(previous => !previous); }}>
        <span className={selected ? "" : "is-placeholder"}>{selected?.label || placeholder}</span>
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true" className={open ? "is-rotated" : ""}>
          <path d="m6 9 6 6 6-6" />
        </svg>
      </button>
      {open && !disabled && (
        <div ref={menu} className={`svx-p05-category-menu${up ? " is-up" : ""}`}
          style={{ "--svx-p05-menu-height": `${availableHeight}px` }}>
          <div className="svx-p05-category-search">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
              <circle cx="10.8" cy="10.8" r="6.8" /><path d="m16 16 4.5 4.5" />
            </svg>
            <input ref={search} type="search" value={query} placeholder={searchLabel}
              aria-label={searchLabel} onChange={event => { setQuery(event.target.value); setActive(0); }} />
          </div>
          <div className="svx-p05-category-options" role="listbox" aria-label={searchLabel}>
            {matches.map((item, index) => (
              <button type="button" key={item.value} role="option" aria-selected={value === item.value}
                className={`svx-p05-category-option${index === active ? " is-active" : ""}`}
                onMouseEnter={() => setActive(index)} onClick={() => choose(item.value)}>
                <span>{item.label}</span>{value === item.value && <span aria-hidden="true">✓</span>}
              </button>
            ))}
            {!matches.length && <p className="svx-p05-category-empty">No matching options</p>}
          </div>
        </div>
      )}
    </div>
  );
}
