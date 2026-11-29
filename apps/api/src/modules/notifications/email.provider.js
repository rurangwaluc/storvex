// src/modules/notifications/email.provider.js
const {
  buildBrandedOtpEmail,
  withInlineBrandLogo,
} = require("./storvexEmailDesign");

let ResendCtor = null;

try {
  const { Resend } = require("resend");
  ResendCtor = Resend;
} catch (_) {
  ResendCtor = null;
}

function isEmailOtpEchoEnabled() {
  return (
    String(
      process.env.DEV_EMAIL_OTP_ECHO ??
        process.env.DEV_OTP_ECHO ??
        "false",
    ).toLowerCase() === "true"
  );
}

function cleanString(value) {
  return String(value || "").trim();
}

function maskEmail(email) {
  const value = cleanString(email);

  if (!value.includes("@")) return value || "unknown";

  const [name, domain] = value.split("@");
  const safeName = name.length <= 2 ? `${name.slice(0, 1)}***` : `${name.slice(0, 2)}***`;

  return `${safeName}@${domain}`;
}

function buildEmailText(code, ttlMinutes) {
  return [
    `Your Storvex verification code is: ${code}`,
    "",
    `This code expires in ${ttlMinutes} minutes.`,
    "",
    "If you did not request this code, ignore this email.",
  ].join("\n");
}

function buildEmailHtml(code, ttlMinutes) {
  return buildBrandedOtpEmail({
    code,
    ttlMinutes,
    purpose: "verification",
  }).html;
}

function readResendConfig() {
  const apiKey = cleanString(process.env.RESEND_API_KEY);
  const from = cleanString(process.env.RESEND_FROM);

  return {
    apiKey,
    from,
  };
}

async function sendEmailOtp({ to, code, ttlMinutes }) {
  const target = cleanString(to);

  if (!target) {
    return {
      sent: false,
      reason: "EMAIL_TARGET_MISSING",
      provider: "RESEND",
      messageId: null,
    };
  }

  if (isEmailOtpEchoEnabled()) {
    console.log("DEV EMAIL OTP:", { to: maskEmail(target), code });

    return {
      sent: true,
      provider: "DEV_ECHO",
      messageId: null,
    };
  }

  const { apiKey, from } = readResendConfig();

  if (!apiKey) {
    return {
      sent: false,
      reason: "RESEND_API_KEY_MISSING",
      provider: "RESEND",
      messageId: null,
    };
  }

  if (!from) {
    return {
      sent: false,
      reason: "RESEND_FROM_MISSING",
      provider: "RESEND",
      messageId: null,
    };
  }

  if (!ResendCtor) {
    return {
      sent: false,
      reason: "RESEND_SDK_NOT_INSTALLED",
      provider: "RESEND",
      messageId: null,
    };
  }

  try {
    const resend = new ResendCtor(apiKey);

    const response = await resend.emails.send({
      from,
      to: target,
      subject: "Your Storvex verification code",
      text: buildEmailText(code, ttlMinutes),
      ...withInlineBrandLogo({ html: buildEmailHtml(code, ttlMinutes) }),
      headers: {
        "X-Entity-Ref-ID": `storvex-otp-${Date.now()}`,
      },
    });

    if (response?.error) {
      console.error("Resend send failed:", response.error);

      return {
        sent: false,
        reason: response.error?.message || "RESEND_SEND_FAILED",
        provider: "RESEND",
        messageId: null,
      };
    }

    const messageId = response?.data?.id || response?.id || null;

    if (!messageId) {
      console.error("Resend send returned no message id:", response);

      return {
        sent: false,
        reason: "RESEND_NO_MESSAGE_ID",
        provider: "RESEND",
        messageId: null,
      };
    }

    console.log("Resend OTP email sent:", {
      to: maskEmail(target),
      messageId,
    });

    return {
      sent: true,
      provider: "RESEND",
      messageId,
    };
  } catch (err) {
    console.error("Resend send failed:", {
      message: err?.message,
      name: err?.name,
      statusCode: err?.statusCode,
    });

    return {
      sent: false,
      reason: err?.message || "RESEND_SEND_FAILED",
      provider: "RESEND",
      messageId: null,
    };
  }
}


async function sendEmailMessage({
  to,
  subject,
  text,
  html = null,
  entityRef = null,
  category = null,
  idempotencyKey = null,
}) {
  const target = cleanString(to);
  const emailSubject = cleanString(subject);

  if (!target) {
    return {
      sent: false,
      reason: "EMAIL_TARGET_MISSING",
      provider: "RESEND",
      messageId: null,
    };
  }

  if (!emailSubject || !cleanString(text)) {
    return {
      sent: false,
      reason: "EMAIL_CONTENT_MISSING",
      provider: "RESEND",
      messageId: null,
    };
  }

  const devEcho =
    process.env.NODE_ENV !== "production" &&
    (
      String(
        process.env.DEV_EMAIL_ECHO ||
        process.env.DEV_OTP_ECHO ||
        "false",
      ).toLowerCase() === "true"
    );

  if (devEcho) {
    console.log("DEV EMAIL:", {
      to: maskEmail(target),
      subject: emailSubject,
    });

    return {
      sent: true,
      provider: "DEV_ECHO",
      messageId: null,
    };
  }

  const { apiKey, from: defaultFrom } = readResendConfig();
  let from = defaultFrom;
  // STORVEX_BA07_PROMOTIONAL_SENDER
  if (category === 'BUYER_PROMOTION') {
    const configured = cleanString(process.env.RESEND_OFFERS_FROM);
    if (configured !== 'offers@mail.storvex.rw') {
      return {
        sent:false,
        reason:'PROMOTIONAL_SENDER_UNAVAILABLE',
        provider:'RESEND',
        messageId:null
      };
    }
    from = `STORVEX Offers <${configured}>`;
  }

  if (category === 'BUYER_ORDER') {
    const configured = cleanString(process.env.RESEND_ORDERS_FROM);
    const match = defaultFrom.match(/(?:^|<)([^<>\s]+@[^<>\s]+)>?$/);
    if (configured && configured !== 'orders@mail.storvex.rw') {
      return {sent:false,reason:'INVALID_ORDER_SENDER',provider:'RESEND',messageId:null};
    }
    if (configured) from = `STORVEX Orders <${configured}>`;
    else if (match) from = `STORVEX Orders <${match[1]}>`;
  }

  if (!apiKey) {
    return {
      sent: false,
      reason: "RESEND_API_KEY_MISSING",
      provider: "RESEND",
      messageId: null,
    };
  }

  if (!from) {
    return {
      sent: false,
      reason: "RESEND_FROM_MISSING",
      provider: "RESEND",
      messageId: null,
    };
  }

  if (!ResendCtor) {
    return {
      sent: false,
      reason: "RESEND_SDK_NOT_INSTALLED",
      provider: "RESEND",
      messageId: null,
    };
  }

  try {
    const resend = new ResendCtor(apiKey);

    const response =
      await resend.emails.send({
        from,
        to: target,
        subject: emailSubject,
        text: String(text),
        ...(html
          ? withInlineBrandLogo({ html: String(html) })
          : {}),
        headers: {
          "X-Entity-Ref-ID":
            cleanString(entityRef) ||
            `storvex-email-${Date.now()}`,
        },
      }, ...(['BUYER_ORDER','BUYER_PROMOTION'].includes(category) && idempotencyKey ? [{idempotencyKey}] : []));

    if (response?.error) {
      return {
        sent: false,
        retryable: category === 'BUYER_ORDER' && Boolean(idempotencyKey) && (response.error?.statusCode === 429 || response.error?.name === 'rate_limit_exceeded'),
        reason:
          response.error?.message ||
          "RESEND_SEND_FAILED",
        provider: "RESEND",
        messageId: null,
      };
    }

    const messageId =
      response?.data?.id ||
      response?.id ||
      null;

    if (!messageId) {
      return {
        sent: false,
        reason:
          "RESEND_NO_MESSAGE_ID",
        provider: "RESEND",
        messageId: null,
      };
    }

    return {
      sent: true,
      provider: "RESEND",
      messageId,
    };
  } catch (error) {
    console.error(
      "Resend email failed:",
      error,
    );

    return {
      sent: false,
      reason:
        error?.message ||
        "RESEND_SEND_FAILED",
      provider: "RESEND",
      messageId: null,
    };
  }
}

module.exports = {
  sendEmailOtp,
  sendEmailMessage,
};
