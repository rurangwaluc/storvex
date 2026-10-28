"use strict";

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

  const html = [
    '<!doctype html>',
    '<html lang="en"><head><meta charset="utf-8"></head>',
    '<body style="margin:0;padding:32px 16px;',
    'background:#f6f7f9;font-family:Arial,sans-serif;',
    'color:#172033">',
    '<table role="presentation" cellspacing="0" cellpadding="0"',
    ' width="100%" style="max-width:560px;margin:auto;',
    'background:#ffffff;border:1px solid #e5e7eb;',
    'border-radius:12px">',
    '<tr><td style="padding:32px">',
    '<p style="font-size:13px;font-weight:700;',
    'letter-spacing:2px;color:#283b45">STORVEX</p>',
    `<h1 style="font-size:25px;line-height:1.3">` +
      `${escapeHtml(heading)}</h1>`,
    `<p style="font-size:15px;line-height:1.8;` +
      `color:#475569">${escapeHtml(details)}</p>`,
    actionUrl
      ? `<p style="padding-top:16px"><a href="` +
        `${escapeHtml(actionUrl)}" style="` +
        `background:#172033;color:#ffffff;` +
        `padding:13px 20px;text-decoration:none;` +
        `border-radius:7px">` +
        `${escapeHtml(actionText)}</a></p>`
      : "",
    '<p style="font-size:12px;color:#64748b;',
    'padding-top:28px">STORVEX subscription updates</p>',
    '</td></tr></table></body></html>',
  ].join("");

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
