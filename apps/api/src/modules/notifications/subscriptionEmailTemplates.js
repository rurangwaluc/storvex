"use strict";

const {
  brandedEmail,
} = require("./storvexEmailDesign");

function escapeHtml(value) {
  return String(value ?? "").replace(
    /[&<>"']/g,
    character => ({
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;",
    })[character]
  );
}

function safeLink(value) {
  try {
    const url = new URL(value);
    if (
      url.protocol !== "https:" ||
      url.username ||
      url.password
    ) return null;

    return url.href;
  } catch {
    return null;
  }
}

function formatAmount(amount, currency) {
  if (
    typeof amount !== "number" ||
    !Number.isFinite(amount) ||
    amount < 0 ||
    !/^[A-Z]{3}$/.test(String(currency || ""))
  ) {
    throw new Error("Invalid payment amount or currency");
  }

  return `${amount.toLocaleString("en-US", {
    maximumFractionDigits: 2,
  })} ${currency}`;
}

function buildSubscriptionEmail({
  type,
  businessName,
  expiryDate,
  planName,
  amount,
  currency,
  paymentReference,
  queuedAfterTrial = false,
  renewalUrl,
}) {
  const business = String(businessName || "your business").trim();
  const plan = String(planName || "your subscription").trim();

  let subject;
  let heading;
  let details;

  switch (type) {
    case "EXPIRY_REMINDER_5_DAYS":
      subject = "Your STORVEX subscription expires in 5 days";
      heading = "Your subscription renewal is coming up";
      details =
        `${plan} for ${business} is due to expire on ` +
        `${expiryDate}. Renew in advance to avoid interruptions.`;
      break;

    case "EXPIRY_REMINDER_1_DAY":
      subject = "Your STORVEX subscription expires tomorrow";
      heading = "Your subscription expires tomorrow";
      details =
        `${plan} for ${business} expires on ${expiryDate}. ` +
        "Please review your renewal before the expiry date.";
      break;

    case "SUBSCRIPTION_EXPIRED":
      subject = "Your STORVEX subscription has expired";
      heading = "Your subscription period has ended";
      details =
        `${plan} for ${business} reached its expiry date ` +
        `${expiryDate}. Access may be affected according to ` +
        "your subscription's grace-period rules. Renew to continue.";
      break;

    case "PAYMENT_CONFIRMED":
      if (
        typeof paymentReference !== "string" ||
        !/^RENEW_[A-Za-z0-9_-]{2,94}$/.test(paymentReference)
      ) {
        throw new Error("Valid payment reference required");
      }

      subject = "STORVEX payment confirmed";
      heading = "Your payment is confirmed";
      details =
        `We have confirmed your payment of ` +
        `${formatAmount(amount, currency)} for ${plan}. ` +
        `Business: ${business}. ` +
        `Payment reference: ${paymentReference}. ` +
        (queuedAfterTrial
          ? "Your purchased plan is scheduled to activate " +
            "after your current trial ends."
          : "Your verified renewal has been applied " +
            "to your STORVEX subscription.");
      break;

    default:
      throw new Error("Unknown subscription email type");
  }

  if (
    type !== "PAYMENT_CONFIRMED" &&
    !/^\d{4}-\d{2}-\d{2}$/.test(String(expiryDate))
  ) {
    throw new Error("Valid expiry date required");
  }

  const actionUrl = safeLink(renewalUrl);
  const actionText =
    type === "PAYMENT_CONFIRMED"
      ? "View your billing"
      : "Review subscription";

  const isReceipt = type === "PAYMENT_CONFIRMED";

  const eyebrow = isReceipt
    ? "Payment confirmation"
    : type === "SUBSCRIPTION_EXPIRED"
      ? "Subscription status"
      : "Subscription reminder";

  const informationRows = isReceipt
    ? [
        ["Payment status", "Confirmed"],
        ["Business", business],
        ["Subscription plan", plan],
        ["Amount paid", formatAmount(amount, currency)],
        ["Payment reference", paymentReference],
      ]
    : [
        ["Business", business],
        ["Subscription plan", plan],
        ["Expiry date", expiryDate],
      ];

  const rowsHtml = informationRows.map(([label, value]) => [
    '<tr>',
    '<td style="padding:12px 0;border-bottom:1px solid #edf0f3;',
    'font-size:13px;line-height:1.5;color:#697586;',
    'vertical-align:top;">',
    escapeHtml(label),
    '</td>',
    '<td align="right" style="padding:12px 0;',
    'border-bottom:1px solid #edf0f3;',
    'font-size:13px;line-height:1.5;font-weight:600;',
    'color:#18212e;vertical-align:top;',
    'overflow-wrap:anywhere;word-break:break-word;">',
    escapeHtml(value),
    '</td>',
    '</tr>',
  ].join("")).join("");

  const bodyHtml = [
    '<p style="margin:0 0 24px;font-size:15px;',
    'line-height:1.75;color:#536071;">',
    escapeHtml(
      isReceipt
        ? queuedAfterTrial
          ? "Your payment is confirmed. Your purchased plan will activate after your current trial ends."
          : "Your payment is confirmed and your subscription renewal has been applied."
        : details
    ),
    '</p>',

    '<table role="presentation" width="100%"',
    ' cellpadding="0" cellspacing="0" border="0"',
    ' style="border-collapse:collapse;margin:0 0 24px;">',
    rowsHtml,
    '</table>',

    actionUrl
      ? [
          '<table role="presentation" cellspacing="0"',
          ' cellpadding="0" border="0"><tr><td',
          ' bgcolor="#ff5961" style="background:#ff5961;',
          'border-radius:7px;">',
          '<a href="',
          escapeHtml(actionUrl),
          '" style="display:inline-block;padding:14px 21px;',
          'color:#ffffff;text-decoration:none;',
          'font-size:14px;font-weight:700;line-height:1.4;">',
          escapeHtml(actionText),
          '</a></td></tr></table>',
        ].join("")
      : "",

    '<p style="margin:24px 0 0;font-size:13px;',
    'line-height:1.7;color:#697586;">',
    isReceipt
      ? "Keep this confirmation for your records."
      : "Sign in to STORVEX to review your subscription and available renewal options.",
    '</p>',
  ].join("");

  const html = brandedEmail({
    preview: subject,
    eyebrow,
    heading,
    bodyHtml,
    footer: isReceipt
      ? "This confirmation relates to your STORVEX subscription."
      : "This is an automated STORVEX subscription notice.",
  });

  return {
    subject,
    text: [
      heading,
      "",
      details,
      actionUrl ? `${actionText}: ${actionUrl}` : "",
      "",
      "STORVEX subscription updates",
    ].join("\n"),
    html,
  };
}

module.exports = {
  escapeHtml,
  safeLink,
  formatAmount,
  buildSubscriptionEmail,
};
