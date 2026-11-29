"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import styles from "./page.module.css";

const TOKEN = /^[A-Za-z0-9_-]{20,240}$/;

export default function OrderLookup() {
  const router = useRouter();
  const [token, setToken] = useState("");
  const [error, setError] = useState("");

  function submit(event) {
    event.preventDefault();
    const value = token.trim();

    if (!TOKEN.test(value)) {
      setError("Enter a valid STORVEX order tracking token.");
      return;
    }

    setError("");
    router.push(
      `/marketplace/orders/${encodeURIComponent(value)}`
    );
  }

  return (
    <form onSubmit={submit} className={styles.lookup}>
      <label htmlFor="storvex-order-token">
        Order tracking token
      </label>

      <input
        id="storvex-order-token"
        type="text"
        value={token}
        onChange={(event) => {
          setToken(event.target.value);
          setError("");
        }}
        placeholder="Enter your order tracking token"
        autoComplete="off"
        maxLength={240}
        spellCheck={false}
        required
      />

      {error && <p role="alert">{error}</p>}

      <button type="submit">
        Open order and check payment
      </button>
    </form>
  );
}
