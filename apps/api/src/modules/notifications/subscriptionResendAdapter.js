"use strict";

const {
  withInlineBrandLogo,
} = require("./storvexEmailDesign");

function createSubscriptionResendSender({
  env = process.env,
  ResendClass,
  timeoutMs = 30000,
} = {}) {
  if (
    !Number.isInteger(timeoutMs) ||
    timeoutMs < 1 ||
    timeoutMs > 30000
  ) {
    throw new Error("Invalid subscription email timeout");
  }
  // This is intentionally OFF until integration acceptance.
  const enabled =
    env.STORVEX_SUBSCRIPTION_EMAIL_DELIVERY_ENABLED === "true";

  if (!enabled) {
    return async function disabledSender() {
      return {
        sent: false,
        reason: "SUBSCRIPTION_EMAIL_DELIVERY_DISABLED",
      };
    };
  }

  const apiKey = String(env.RESEND_API_KEY || "").trim();
  const from = String(env.RESEND_FROM || "").trim();

  if (!apiKey || !from) {
    throw new Error("Subscription Resend configuration missing");
  }

  // Injected fake is used in isolated tests.
  // Production loads the existing installed Resend SDK.
  const Client = ResendClass || require("resend").Resend;

  if (typeof Client !== "function") {
    throw new Error("Resend client unavailable");
  }

  const resend = new Client(apiKey);

  if (typeof resend.emails?.send !== "function") {
    throw new Error("Resend email interface unavailable");
  }

  return async function sendSubscriptionEmail({
    to,
    subject,
    text,
    html,
    idempotencyKey,
  }) {
    if (
      typeof to !== "string" ||
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to) ||
      typeof subject !== "string" ||
      !subject.trim() ||
      typeof text !== "string" ||
      !text.trim() ||
      typeof html !== "string" ||
      !html.trim() ||
      typeof idempotencyKey !== "string" ||
      !/^[a-f0-9]{64}$/.test(idempotencyKey)
    ) {
      throw new Error("Invalid subscription email payload");
    }

    // Same payload and same idempotency key for each retry.
    // A timeout means the provider result is unknown. It does
    // NOT prove that Resend rejected the message.
    //
    // The SDK call may still finish after this deadline.
    // The outbox therefore must not automatically retry
    // an unknown outcome.
    let timeoutHandle;

    const timeout = new Promise((_, reject) => {
      timeoutHandle = setTimeout(() => {
        const error = new Error(
          "SUBSCRIPTION_EMAIL_OUTCOME_UNKNOWN"
        );
        error.code = "SUBSCRIPTION_EMAIL_OUTCOME_UNKNOWN";
        reject(error);
      }, timeoutMs);
    });

    let response;

    try {
      response = await Promise.race([
        Promise.resolve().then(() =>
          resend.emails.send(
            {
              from,
              to,
              subject,
              text,
              ...withInlineBrandLogo({ html }),
            },
            {
              idempotencyKey,
            }
          )
        ),
        timeout,
      ]);
    } finally {
      clearTimeout(timeoutHandle);
    }

    if (response?.error) {
      return {
        sent: false,
        reason: String(
          response.error.name ||
          response.error.message ||
          "RESEND_SEND_FAILED"
        ).slice(0, 200),
      };
    }

    const messageId = response?.data?.id || response?.id;

    if (
      typeof messageId !== "string" ||
      !messageId.trim()
    ) {
      return {
        sent: false,
        reason: "RESEND_MESSAGE_ID_MISSING",
      };
    }

    return {
      sent: true,
      provider: "RESEND",
      messageId,
    };
  };
}

module.exports = {
  createSubscriptionResendSender,
};
