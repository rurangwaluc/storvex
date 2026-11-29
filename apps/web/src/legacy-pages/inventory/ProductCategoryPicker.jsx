"use client";

import { useEffect, useRef, useState } from "react";
import "./ProductCategoryPicker.css";

export default function ProductCategoryPicker({
  value = "",
  options = [],
  onChange,
  disabled = false,
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const [opensUp, setOpensUp] = useState(false);
  const [availableHeight, setAvailableHeight] = useState(320);
  const root = useRef(null);
  const search = useRef(null);
  const menu = useRef(null);

  const categories = [...new Set(
    options.filter((item) => item && item !== "Other")
  )];

  const matches = categories.filter((item) =>
    item.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase())
  );

  // STORVEX_P05_CATEGORY_VIEWPORT_FLIP_V1
  useEffect(() => {
    if (!open) return;

    const position = () => {
      if (!root.current) return;
      const rect = root.current.getBoundingClientRect();
      const topEdge = window.visualViewport?.offsetTop ?? 0;
      const bottomEdge = topEdge + (window.visualViewport?.height ?? window.innerHeight);
      const below = Math.max(0, bottomEdge - rect.bottom - 12);
      const above = Math.max(0, rect.top - topEdge - 12);
      const idealHeight = Math.min(326, menu.current?.scrollHeight || 326);
      const flip = below < idealHeight && above > below;
      setOpensUp(flip);
      setAvailableHeight(Math.max(90, Math.floor(flip ? above : below)));
    };

    position();
    window.addEventListener("resize", position);
    window.addEventListener("scroll", position, true);
    window.visualViewport?.addEventListener("resize", position);
    window.visualViewport?.addEventListener("scroll", position);

    return () => {
      window.removeEventListener("resize", position);
      window.removeEventListener("scroll", position, true);
      window.visualViewport?.removeEventListener("resize", position);
      window.visualViewport?.removeEventListener("scroll", position);
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;

    search.current?.focus();

    const outside = (event) => {
      if (!root.current?.contains(event.target)) setOpen(false);
    };

    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, [open]);

  function choose(next) {
    onChange(next);
    setOpen(false);
    setQuery("");
    setActive(0);
  }

  function keyboard(event) {
    if (event.key === "Escape") {
      event.preventDefault();
      setOpen(false);
      return;
    }

    if (event.key === "ArrowDown") {
      event.preventDefault();
      if (!open) {
        setOpen(true);
      } else {
        setActive((index) => Math.min(index + 1, matches.length));
      }
    }

    if (event.key === "ArrowUp" && open) {
      event.preventDefault();
      setActive((index) => Math.max(index - 1, 0));
    }

    if (event.key === "Enter" && open) {
      event.preventDefault();
      choose(active < matches.length ? matches[active] : "Other");
    }
  }

  return (
    <div className="svx-p05-category" ref={root} onKeyDown={keyboard}>
      <button
        type="button"
        className={`svx-p05-category-trigger${open ? " is-open" : ""}`}
        aria-haspopup="listbox"
        aria-expanded={open}
        disabled={disabled}
        onClick={() => {
          setQuery("");
          setActive(0);
          setOpen((previous) => !previous);
        }}
      >
        <span className={value ? "" : "is-placeholder"}>
          {value === "Other"
            ? "New category"
            : value || "Select or add category"}
        </span>
        <svg
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          aria-hidden="true"
          className={open ? "is-rotated" : ""}
        >
          <path d="m6 9 6 6 6-6" />
        </svg>
      </button>

      {open && !disabled && (
        <div
          ref={menu}
          className={`svx-p05-category-menu${opensUp ? " is-up" : ""}`}
          style={{ "--svx-p05-menu-height": `${availableHeight}px` }}
        >
          <div className="svx-p05-category-search">
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              aria-hidden="true"
            >
              <circle cx="10.8" cy="10.8" r="6.8" />
              <path d="m16 16 4.5 4.5" />
            </svg>
            <input
              ref={search}
              type="search"
              value={query}
              placeholder="Search categories"
              aria-label="Search product categories"
              onChange={(event) => {
                setQuery(event.target.value);
                setActive(0);
              }}
            />
          </div>

          <div
            className="svx-p05-category-options"
            role="listbox"
            aria-label="Product categories"
          >
            {matches.map((item, index) => (
              <button
                key={item}
                type="button"
                role="option"
                aria-selected={value === item}
                className={`svx-p05-category-option${
                  index === active ? " is-active" : ""
                }`}
                onMouseEnter={() => setActive(index)}
                onClick={() => choose(item)}
              >
                <span>{item}</span>
                {value === item && <span aria-hidden="true">✓</span>}
              </button>
            ))}
            {matches.length === 0 && (
              <p className="svx-p05-category-empty">
                No matching categories
              </p>
            )}
          </div>

          <div className="svx-p05-category-footer">
            <button
              type="button"
              className={`svx-p05-category-add${
                active === matches.length ? " is-active" : ""
              }`}
              onMouseEnter={() => setActive(matches.length)}
              onClick={() => choose("Other")}
            >
              <span className="svx-p05-category-plus">+</span>
              Add category
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
