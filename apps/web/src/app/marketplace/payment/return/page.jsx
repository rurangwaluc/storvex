import Link from "next/link";
import styles from "./page.module.css";
import OrderLookup from "./OrderLookup";
import AutomaticPaymentVerification from "./AutomaticPaymentVerification";

export const metadata = {
  title: "Payment Verification | STORVEX",
  description: "Secure marketplace payment verification.",
};

export default function MarketplacePaymentReturn() {
  return (
    <main className={styles.page}>
      <section className={styles.panel}>
        <div className={styles.brand}>STORVEX</div>

        
        {process.env.NEXT_PUBLIC_STORVEX_M6_PURCHASE_TEST==="true" ? (
          <AutomaticPaymentVerification />
        ) : (
          <>
        <div className={styles.icon} aria-hidden="true">
          <svg width="30" height="30" viewBox="0 0 24 24"
            fill="none" stroke="currentColor"
            strokeWidth="1.8" strokeLinecap="round"
            strokeLinejoin="round">
            <circle cx="12" cy="12" r="9" />
            <path d="M12 7v5l3 2" />
          </svg>
        </div>

        <h1>Check your payment status</h1>

        <p className={styles.description}>
          You have returned from the payment provider.
          This return page does not independently confirm
          whether your order was paid.
        </p>

        <div className={styles.notice}>
          To see the payment result, open your STORVEX order
          using its tracking token. Only the order's verified
          payment status can confirm success.
        </div>

        
        <OrderLookup />
          </>
        )}


<Link className={styles.button} href="/marketplace">
          Continue shopping
        </Link>

        {process.env.NEXT_PUBLIC_STORVEX_M6_PURCHASE_TEST!=="true" && (
          <p className={styles.footnote}>
            Do not pay again while your order status is pending
            or unavailable. Check the same order before trying again.
          </p>
        )}
      </section>
    </main>
  );
}
