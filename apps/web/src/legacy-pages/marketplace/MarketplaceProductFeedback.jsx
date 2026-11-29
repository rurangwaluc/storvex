import { useEffect, useState } from "react";
import {
  MessageSquare,
  Star,
} from "lucide-react";

import {
  getMarketplaceCustomerSession,
  MARKETPLACE_CUSTOMER_SESSION_EVENT,
  marketplaceCustomerRequest,
} from "../../services/marketplaceCustomerAuth";

import "./MarketplaceProductFeedback.css";

const PAGE_SIZE = 5;

function feedbackPath(storeSlug, productSlug, kind) {
  return (
    `/marketplace/stores/${encodeURIComponent(storeSlug)}` +
    `/products/${encodeURIComponent(productSlug)}/${kind}`
  );
}

function RatingStars({ rating, size = 16 }) {
  const value = Number(rating) || 0;

  return (
    <span
      className="svx-feedback-stars"
      aria-label={`${value} out of 5 stars`}
    >
      {Array.from({ length: 5 }, (_, index) => (
        <Star
          key={index}
          size={size}
          fill={index < Math.round(value) ? "currentColor" : "none"}
          aria-hidden="true"
        />
      ))}
    </span>
  );
}

export default function MarketplaceProductFeedback({
  storeSlug,
  productSlug,
}) {
  const [kind, setKind] = useState("reviews");
  const [page, setPage] = useState(1);
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [unavailable, setUnavailable] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [refresh, setRefresh] = useState(0);

  const [rating, setRating] = useState(5);
  const [body, setBody] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [message, setMessage] = useState("");
  const [formError, setFormError] = useState("");

  const [customerSession, setCustomerSession] = useState(
    () => getMarketplaceCustomerSession()
  );
  useEffect(() => {
    if (typeof window === "undefined") return undefined;
    const updateSession = () =>
      setCustomerSession(getMarketplaceCustomerSession());
    window.addEventListener(MARKETPLACE_CUSTOMER_SESSION_EVENT, updateSession);
    window.addEventListener("storage", updateSession);
    return () => {
      window.removeEventListener(MARKETPLACE_CUSTOMER_SESSION_EVENT, updateSession);
      window.removeEventListener("storage", updateSession);
    };
  }, []);
  const signedIn = Boolean(
    customerSession?.token && customerSession?.customer?.id &&
    (!customerSession.expiresAt ||
      new Date(customerSession.expiresAt).getTime() > Date.now())
  );

  useEffect(() => {
    let active = true;
    const abort = new AbortController();

    async function loadFeedback() {
      setLoading(true);
      setLoadError("");
      setUnavailable(false);
      setData(null);

      try {
        const result = await marketplaceCustomerRequest(
          `${feedbackPath(storeSlug, productSlug, kind)}` +
          `?page=${page}&limit=${PAGE_SIZE}`,
          { signal: abort.signal, token: "" },
        );

        if (active) {
          setData(result);
        }
      } catch (error) {
        if (!active || abort.signal.aborted) return;

        if (
          error?.status === 503 ||
          error?.code === "MARKETPLACE_FEEDBACK_NOT_ENABLED"
        ) {
          setUnavailable(true);
        } else {
          setLoadError(
            "We couldn't load feedback. Please try again."
          );
        }
      } finally {
        if (active) setLoading(false);
      }
    }

    if (storeSlug && productSlug) {
      loadFeedback();
    }

    return () => {
      active = false;
      abort.abort();
    };
  }, [storeSlug, productSlug, kind, page, refresh]);

  useEffect(() => {
    setPage(1);
    setBody("");
    setMessage("");
    setFormError("");
  }, [storeSlug, productSlug]);

  async function submitFeedback(event) {
    event.preventDefault();
    setFormError("");
    setMessage("");

    if (!signedIn) {
      setFormError("Sign in to leave feedback.");
      return;
    }

    const trimmed = body.trim();
    const minimum = kind === "reviews" ? 10 : 1;

    if (trimmed.length < minimum || trimmed.length > 2000) {
      setFormError(
        kind === "reviews"
          ? "Write between 10 and 2,000 characters."
          : "Write between 1 and 2,000 characters."
      );
      return;
    }

    setSubmitting(true);

    try {
      await marketplaceCustomerRequest(
        feedbackPath(storeSlug, productSlug, kind),
        {
          method: "POST",
          body: kind === "reviews"
            ? { rating, body: trimmed }
            : { body: trimmed },
        },
      );

      setBody("");
      setMessage(
        "Submitted successfully. Your feedback will appear after approval."
      );
      setRefresh((value) => value + 1);
    } catch (error) {
      if (
        error?.status === 503 ||
        error?.code === "MARKETPLACE_FEEDBACK_NOT_ENABLED"
      ) {
        setUnavailable(true);
      } else {
        setFormError(
          error?.message || "Feedback could not be submitted."
        );
      }
    } finally {
      setSubmitting(false);
    }
  }

  const items = Array.isArray(data?.items) ? data.items : [];
  const pages = Math.max(1, Number(data?.pagination?.pages) || 1);
  const total = Number(data?.pagination?.total) || 0;
  const reviewAverage = Number(data?.rating?.average) || 0;

  function changeKind(next) {
    if (next === kind) return;
    setKind(next);
    setPage(1);
    setBody("");
    setMessage("");
    setFormError("");
  }

  return (
    <section
      id="product-reviews"
      className="svx-product-feedback"
      aria-labelledby="svx-feedback-title"
    >
      <header className="svx-product-feedback__heading">
        <div>
          <small>Customer feedback</small>
          <h2 id="svx-feedback-title">Reviews & Comments</h2>
          <p>See what customers think and ask about this product.</p>
        </div>
        {kind === "reviews" && total > 0 && (
          <div className="svx-product-feedback__summary">
            <strong>{reviewAverage.toFixed(1)}</strong>
            <RatingStars rating={reviewAverage} />
            <span>{total} {total === 1 ? "review" : "reviews"}</span>
          </div>
        )}
      </header>

      <div
        className="svx-product-feedback__tabs"
        aria-label="Feedback type"
      >
        <button
          type="button"
          className={kind === "reviews" ? "is-active" : ""}
          aria-pressed={kind === "reviews"}
          onClick={() => changeKind("reviews")}
        >
          <Star size={16} aria-hidden="true" />
          Reviews
        </button>
        <button
          type="button"
          className={kind === "comments" ? "is-active" : ""}
          aria-pressed={kind === "comments"}
          onClick={() => changeKind("comments")}
        >
          <MessageSquare size={16} aria-hidden="true" />
          Comments
        </button>
      </div>

      {loading ? (
        <p className="svx-product-feedback__state" role="status">
          Loading customer feedback…
        </p>
      ) : unavailable ? (
        <p className="svx-product-feedback__state" role="status">
          Product reviews and comments are not available yet.
        </p>
      ) : loadError ? (
        <div className="svx-product-feedback__state" role="alert">
          <p>{loadError}</p>
          <button
            type="button"
            onClick={() => setRefresh((value) => value + 1)}
          >
            Try again
          </button>
        </div>
      ) : (
        <div className="svx-product-feedback__layout">
          <div className="svx-product-feedback__list">
            <h3>
              {kind === "reviews" ? "Customer reviews" : "Product comments"}
              <span> ({total})</span>
            </h3>

            {items.length === 0 ? (
              <div className="svx-product-feedback__empty">
                <MessageSquare size={22} aria-hidden="true" />
                <strong>
                  {kind === "reviews"
                    ? "No reviews yet"
                    : "No comments yet"}
                </strong>
                <p>
                  {kind === "reviews"
                    ? "Be the first to share your experience."
                    : "Be the first to ask a question or leave a comment."}
                </p>
              </div>
            ) : (
              <div className="svx-product-feedback__items">
                {items.map((item) => (
                  <article
                    key={item.id}
                    className="svx-product-feedback__item"
                  >
                    <div className="svx-product-feedback__item-top">
                      <strong>{item.author || "Customer"}</strong>
                      <time dateTime={item.createdAt}>
                        {item.createdAt
                          ? new Date(item.createdAt).toLocaleDateString()
                          : ""}
                      </time>
                    </div>
                    {kind === "reviews" && (
                      <RatingStars rating={item.rating} />
                    )}
                    {kind === "reviews" && item.verified && <small>✓ Verified purchase</small>}
                    <p>{item.body}</p>
                    {kind === "reviews" && item.reply && <div className="svx-product-feedback__seller-reply"><strong>Store response</strong><p>{item.reply}</p></div>}
                  </article>
                ))}
              </div>
            )}

            {pages > 1 && (
              <div className="svx-product-feedback__pagination">
                <button
                  type="button"
                  disabled={page <= 1}
                  onClick={() => setPage((value) => value - 1)}
                >
                  Previous
                </button>
                <span>Page {page} of {pages}</span>
                <button
                  type="button"
                  disabled={page >= pages}
                  onClick={() => setPage((value) => value + 1)}
                >
                  Next
                </button>
              </div>
            )}
          </div>

          <form
            className="svx-product-feedback__form"
            onSubmit={submitFeedback}
          >
            <h3>
              {kind === "reviews"
                ? "Write a review"
                : "Leave a comment"}
            </h3>
            <p>
              {kind === "reviews"
                ? "Rate your experience and share your thoughts."
                : "Ask a question or share useful product feedback."}
            </p>

            {!signedIn ? (
              <p className="svx-product-feedback__signin">
                Sign in to your Storvex customer account to submit feedback.
              </p>
            ) : (
              <>
                {kind === "reviews" && (
                  <fieldset className="svx-product-feedback__rating">
                    <legend>Your rating</legend>
                    <div className="svx-product-feedback__rating-buttons">
                      {Array.from({ length: 5 }, (_, index) => (
                        <button
                          type="button"
                          key={index}
                          aria-label={`${index + 1} stars`}
                          aria-pressed={rating === index + 1}
                          onClick={() => setRating(index + 1)}
                        >
                          <Star
                            size={25}
                            fill={
                              index < rating
                                ? "currentColor"
                                : "none"
                            }
                          />
                        </button>
                      ))}
                    </div>
                  </fieldset>
                )}

                <label htmlFor="svx-feedback-body">
                  {kind === "reviews"
                    ? "Your review"
                    : "Your comment"}
                </label>
                <textarea
                  id="svx-feedback-body"
                  value={body}
                  onChange={(event) => setBody(event.target.value)}
                  maxLength={2000}
                  rows={5}
                  required
                  minLength={kind === "reviews" ? 10 : 1}
                  placeholder={
                    kind === "reviews"
                      ? "What did you like about this product?"
                      : "Write your question or comment…"
                  }
                />
                <div className="svx-product-feedback__form-bottom">
                  <span>{body.length}/2000</span>
                  <button type="submit" disabled={submitting}>
                    {submitting
                      ? "Submitting…"
                      : kind === "reviews"
                        ? "Submit review"
                        : "Post comment"}
                  </button>
                </div>
              </>
            )}

            {message && (
              <p className="svx-product-feedback__success" role="status">
                {message}
              </p>
            )}
            {formError && (
              <p className="svx-product-feedback__error" role="alert">
                {formError}
              </p>
            )}
            <small className="svx-product-feedback__notice">
              Submissions are reviewed before appearing publicly.
            </small>
          </form>
        </div>
      )}
    </section>
  );
}
