
'use strict';

const {createHash} = require('node:crypto');
const {preparePromotionalRecipient} =
  require('./buyerPromotionalUnsubscribe');

const {sendEmailMessage} = require('./email.provider');
const {brandedEmail,escapeHtml:escape} =
  require('./storvexEmailDesign');

const ENDPOINT =
  'https://www.storvex.rw/api/marketplace/promotions/unsubscribe';

async function verifyPublicEndpoint() {
  const response = await fetch(ENDPOINT + '?token=invalid', {
    redirect:'error',
    signal:AbortSignal.timeout(10000),
    headers:{Accept:'text/html'}
  });

  if(response.status !== 400 ||
     !(await response.text()).includes('Invalid unsubscribe link'))
    throw Error('PUBLIC_UNSUBSCRIBE_ENDPOINT_NOT_READY');
}

async function sendPromotionOnce({
  customerId,
  campaignId,
  subject,
  message
}) {
  if(process.env.MARKETPLACE_PROMOTIONAL_DELIVERY_ENABLED !== 'true')
    throw Error('PROMOTIONAL_DELIVERY_DISABLED');

  if(!/^[A-Za-z0-9_-]{1,80}$/.test(campaignId || ''))
    throw Error('INVALID_CAMPAIGN');

  if(typeof subject !== 'string' ||
     !subject.trim() || subject.length > 150 ||
     /[\r\n]/.test(subject))
    throw Error('INVALID_SUBJECT');

  if(typeof message !== 'string' ||
     !message.trim() || message.length > 10000)
    throw Error('INVALID_MESSAGE');

  await verifyPublicEndpoint();

  const recipient = await preparePromotionalRecipient(customerId);

  if(!recipient)
    return {sent:false,suppressed:true};

  const url = new URL(ENDPOINT);
  url.searchParams.set('token',recipient.unsubscribeToken);

  const unsubscribeUrl = url.toString();

  const bodyHtml = `
    <p style="font-size:15px;line-height:1.7;color:#444">
      ${escape(message).replace(/\r?\n/g,'<br>')}
    </p>
    <p style="font-size:12px;color:#666">
      You received this email because you opted in to
      STORVEX offers and promotions.
    </p>
    <p style="font-size:12px">
      <a href="${escape(unsubscribeUrl)}"
         style="color:#555;text-decoration:underline">
        Unsubscribe from offers and promotions
      </a>
    </p>`;

  const html = brandedEmail({
    preview:subject,
    eyebrow:'Offers and promotions',
    heading:subject,
    bodyHtml,
    footer:'STORVEX — Operated by RURAXIS LTD.'
  }).replace('STORVEX | Run your retail business smarter','');

  const key = createHash('sha256')
    .update(JSON.stringify(['promotion',campaignId,customerId]))
    .digest('hex');

  return sendEmailMessage({
    to:recipient.email,
    subject,
    text:message + '\n\nUnsubscribe: ' + unsubscribeUrl,
    html,
    category:'BUYER_PROMOTION',
    idempotencyKey:'promotion-' + key,
    entityRef:'promotion-' + campaignId
  });
}

module.exports=Object.freeze({
  sendPromotionOnce,
  deliverPromotion: async input =>
    require('./buyerPromotionalWorker').dispatch(input),
  verifyPublicEndpoint
});
