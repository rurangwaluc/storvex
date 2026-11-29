
'use strict';

const express = require('express');
const {
  verifyUnsubscribeToken,
  unsubscribeWithToken
} = require('./buyerPromotionalUnsubscribe');

const router = express.Router();

router.use((req,res,next)=>{
  res.set({
    'Cache-Control':'no-store',
    'Referrer-Policy':'no-referrer',
    'X-Content-Type-Options':'nosniff',
    'X-Robots-Tag':'noindex, nofollow',
    'Content-Security-Policy':
      "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'"
  });
  next();
});

const escape = value => String(value).replace(
  /[&<>"']/g,
  c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c]
);

function page(title,content){
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escape(title)} | STORVEX</title>
<style>
*{box-sizing:border-box}
body{margin:0;padding:24px;background:#f6f6f6;color:#171717;font:15px/1.6 Arial,sans-serif}
main{max-width:440px;margin:8vh auto;padding:28px;background:#fff;border:1px solid #ddd;border-radius:14px}
h1{font-size:22px;line-height:1.4}
button{background:#ff5961;color:#171717;border:0;border-radius:9px;padding:13px 20px;font:inherit;font-weight:700;cursor:pointer;width:100%}
footer{margin-top:24px;color:#666;font-size:12px}
@media(prefers-color-scheme:dark){
body{background:#171717;color:#eee}
main{background:#242424;border-color:#444}
footer{color:#aaa}
}
</style>
</head>
<body><main>
<h1>${escape(title)}</h1>
${content}
<footer>STORVEX — RURAXIS LTD</footer>
</main></body>
</html>`;
}

router.get('/',(req,res)=>{
  try{
    const token=req.query.token;
    verifyUnsubscribeToken(token);

    return res.type('html').send(page(
      'Unsubscribe from offers',
      `<p>You will stop receiving promotional emails.
      Your order and account notifications will remain unchanged.</p>
      <form method="POST">
      <input type="hidden" name="token" value="${escape(token)}">
      <button type="submit">Unsubscribe</button>
      </form>`
    ));
  }catch{
    return res.status(400).type('html').send(page(
      'Invalid unsubscribe link',
      '<p>Manage your notification preferences in your account.</p>'
    ));
  }
});

router.post('/',express.urlencoded({
  extended:false,
  limit:'4kb',
  parameterLimit:5
}),async(req,res)=>{
  try{
    verifyUnsubscribeToken(req.body?.token);
  }catch{
    return res.status(400).type('html').send(page(
      'Invalid unsubscribe link',
      '<p>This link is invalid.</p>'
    ));
  }

  try{
    await unsubscribeWithToken(req.body.token);

    return res.type('html').send(page(
      'Successfully unsubscribed',
      '<p>You will no longer receive offers and promotions.</p><p>You can change your preferences in your account at any time.</p>'
    ));
  }catch{
    return res.status(503).type('html').send(page(
      'Unable to update preferences',
      '<p>Please try again or update your account settings.</p>'
    ));
  }
});

module.exports=router;
