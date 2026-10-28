"use strict";

const LOGO_URL =
  "https://www.storvex.rw/storvex-header-tricolor.png";

function escapeHtml(value) {
  return String(value ?? "").replace(
    /[&<>"']/g,
    c => ({
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;",
    })[c]
  );
}

function brandedEmail({
  preview,
  eyebrow,
  heading,
  bodyHtml,
  footer = "This is an automated STORVEX message.",
}) {
  if (
    typeof preview !== "string" ||
    typeof heading !== "string" ||
    typeof bodyHtml !== "string" ||
    !heading.trim() ||
    !bodyHtml.trim()
  ) {
    throw new Error("Invalid branded email content");
  }

  return [
    '<!doctype html>',
    '<html lang="en">',
    '<head>',
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width,initial-scale=1">',
    '<meta name="color-scheme" content="light">',
    '<title>STORVEX</title>',
    '</head>',
    '<body style="margin:0;padding:0;background:#f5f6f8;',
    'font-family:Arial,Helvetica,sans-serif;color:#18212e;">',

    '<div style="display:none;font-size:1px;line-height:1px;',
    'max-height:0;max-width:0;opacity:0;overflow:hidden;">',
    escapeHtml(preview),
    '</div>',

    '<table role="presentation" cellpadding="0" cellspacing="0"',
    ' border="0" width="100%" style="background:#f5f6f8;">',
    '<tr><td align="center" style="padding:36px 16px 44px;">',

    '<table role="presentation" cellpadding="0" cellspacing="0"',
    ' border="0" width="100%"',
    ' style="max-width:560px;border-collapse:separate;">',

    '<tr><td style="padding:0 2px 22px;">',
    `<img src="${LOGO_URL}" alt="STORVEX" width="148"`,
    ' style="display:block;width:148px;max-width:100%;',
    'height:auto;border:0;" />',
    '</td></tr>',

    '<tr><td style="background:#ffffff;',
    'border:1px solid #e5e8ed;border-radius:12px;',
    'padding:30px 22px 30px;">',

    '<p style="margin:0 0 14px;',
    'font-size:11px;line-height:1.5;',
    'font-weight:700;letter-spacing:1.6px;',
    'text-transform:uppercase;color:#d94b54;">',
    escapeHtml(eyebrow),
    '</p>',

    '<h1 style="margin:0 0 18px;',
    'font-size:26px;line-height:1.25;',
    'font-weight:700;letter-spacing:-0.5px;',
    'color:#18212e;">',
    escapeHtml(heading),
    '</h1>',

    bodyHtml,

    '</td></tr>',

    '<tr><td style="padding:24px 12px 0;',
    'text-align:center;">',
    '<p style="margin:0 0 10px;',
    'font-size:12px;line-height:1.7;color:#697586;">',
    escapeHtml(footer),
    '</p>',
    '<p style="margin:0;font-size:12px;',
    'line-height:1.7;color:#697586;">',
    'STORVEX | Run your retail business smarter',
    '</p>',
    '<p style="margin:5px 0 0;font-size:12px;',
    'line-height:1.7;color:#697586;">',
    '<a href="https://www.storvex.rw/"',
    ' style="color:#465367;text-decoration:underline;">',
    'www.storvex.rw</a>',
    '</p>',
    '</td></tr>',

    '</table></td></tr></table>',
    '</body></html>',
  ].join("");
}

const PURPOSES = Object.freeze({
  signup: {
    eyebrow: "Account verification",
    heading: "Verify your email address",
    intro:
      "Enter the verification code below to continue creating your STORVEX account.",
  },
  login: {
    eyebrow: "Secure sign-in",
    heading: "Your sign-in code",
    intro:
      "Use this one-time code to securely sign in to your STORVEX account.",
  },
  retail: {
    eyebrow: "Retail workspace sign-in",
    heading: "Your sign-in code",
    intro:
      "Enter this code to continue signing in to your STORVEX retail workspace.",
  },
  verification: {
    eyebrow: "Email verification",
    heading: "Confirm your email",
    intro:
      "Use this verification code to continue setting up your STORVEX business.",
  },
});

function buildBrandedOtpEmail({
  code,
  ttlMinutes,
  purpose = "verification",
} = {}) {
  if (
    !/^[0-9]{6}$/.test(String(code)) ||
    !Number.isInteger(ttlMinutes) ||
    ttlMinutes < 1 ||
    ttlMinutes > 60 ||
    !Object.prototype.hasOwnProperty.call(PURPOSES, purpose)
  ) {
    throw new Error("Invalid OTP email input");
  }

  const content = PURPOSES[purpose];

  const text = [
    content.heading,
    "",
    content.intro,
    "",
    String(code),
    "",
    `This code expires in ${ttlMinutes} minutes.`,
    "Never share this code with anyone.",
    "",
    "If you did not request this code, you can ignore this email.",
    "",
    "STORVEX account security",
  ].join("\n");

  const bodyHtml = [
    '<p style="margin:0 0 24px;',
    'font-size:15px;line-height:1.75;color:#536071;">',
    escapeHtml(content.intro),
    '</p>',

    '<table role="presentation" width="100%"',
    ' cellpadding="0" cellspacing="0" border="0">',
    '<tr><td align="center" style="',
    'background:#f8f9fb;border:1px solid #e5e8ed;',
    'border-radius:10px;padding:23px 8px;">',

    '<p style="margin:0 0 10px;',
    'font-size:11px;font-weight:700;',
    'letter-spacing:1.5px;color:#697586;">',
    'YOUR VERIFICATION CODE</p>',

    '<p style="margin:0;font-size:32px;',
    'line-height:1.3;font-weight:700;',
    'letter-spacing:5px;color:#18212e;white-space:nowrap;">',
    escapeHtml(code),
    '</p>',

    '</td></tr></table>',

    '<p style="margin:22px 0 0;',
    'font-size:14px;line-height:1.7;color:#536071;">',
    'This code expires in <strong style="color:#18212e;">',
    escapeHtml(ttlMinutes),
    ' minutes</strong>.</p>',

    '<table role="presentation" cellpadding="0"',
    ' cellspacing="0" border="0" width="100%"',
    ' style="margin-top:24px;">',
    '<tr><td style="border-top:1px solid #e5e8ed;',
    'padding-top:20px;">',
    '<p style="margin:0;font-size:13px;',
    'line-height:1.75;color:#697586;">',
    '<strong style="color:#354052;">Security reminder:</strong> ',
    'Never share this code. STORVEX will never ask you ',
    'to disclose it by phone or message.',
    '</p>',
    '<p style="margin:12px 0 0;font-size:13px;',
    'line-height:1.75;color:#697586;">',
    'Did not request this? You can safely ignore this email.',
    '</p>',
    '</td></tr></table>',
  ].join("");

  return {
    text,
    html: brandedEmail({
      preview: `Your STORVEX verification code expires in ${ttlMinutes} minutes.`,
      eyebrow: content.eyebrow,
      heading: content.heading,
      bodyHtml,
      footer: "Sent to help keep your STORVEX account secure.",
    }),
  };
}

const fs = require("node:fs");
const path = require("node:path");

const INLINE_LOGO_ID = "storvex-official-logo";
const INLINE_LOGO_PATH = path.join(
  __dirname,
  "assets",
  "storvex-header-tricolor.png"
);

function withInlineBrandLogo(email) {
  if (!email || typeof email !== "object") {
    throw new TypeError("Email content required");
  }

  if (
    typeof email.html !== "string" ||
    !email.html.includes(LOGO_URL)
  ) {
    return email;
  }

  const image = fs.readFileSync(INLINE_LOGO_PATH);

  if (
    image.length < 8 ||
    !image.subarray(0, 8).equals(
      Buffer.from("89504e470d0a1a0a", "hex")
    )
  ) {
    throw new Error("Invalid STORVEX email logo");
  }

  return {
    ...email,
    html: email.html.replaceAll(
      LOGO_URL,
      `cid:${INLINE_LOGO_ID}`
    ),
    attachments: [
      ...(email.attachments || []),
      {
        filename: "storvex-header-tricolor.png",
        content: image,
        contentType: "image/png",
        contentId: INLINE_LOGO_ID,
      },
    ],
  };
}

module.exports = {
  LOGO_URL,
  withInlineBrandLogo,
  escapeHtml,
  brandedEmail,
  buildBrandedOtpEmail,
};
