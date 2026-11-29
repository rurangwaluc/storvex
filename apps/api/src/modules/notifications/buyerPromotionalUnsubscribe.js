
'use strict';

const crypto = require('node:crypto');
const {
  readEligibleRecipient,
  unsubscribe
} = require('./buyerPromotionalConsent');

function secret() {
  const key = process.env.MARKETPLACE_PROMOTIONAL_TOKEN_SECRET;
  if (!key || !/^[a-f0-9]{64}$/i.test(key))
    throw Error('PROMOTIONAL_TOKEN_SECRET_UNAVAILABLE');
  return Buffer.from(key, 'hex');
}

function sign(payload) {
  return crypto.createHmac('sha256', secret())
    .update('storvex-promotional-unsubscribe-v1.' + payload)
    .digest('base64url');
}

function createUnsubscribeToken(customerId) {
  if (typeof customerId !== 'string' ||
      !/^[A-Za-z0-9_-]{1,128}$/.test(customerId))
    throw Error('INVALID_CUSTOMER_ID');

  const payload = Buffer.from(JSON.stringify({
    purpose: 'UNSUBSCRIBE_OFFERS',
    customerId
  })).toString('base64url');

  return payload + '.' + sign(payload);
}

function verifyUnsubscribeToken(token) {
  if (typeof token !== 'string' || token.length > 1024)
    throw Error('INVALID_UNSUBSCRIBE_TOKEN');

  const parts = token.split('.');
  if (parts.length !== 2)
    throw Error('INVALID_UNSUBSCRIBE_TOKEN');

  const [payload, signature] = parts;
  const actual = Buffer.from(signature);
  const expected = Buffer.from(sign(payload));

  if (actual.length !== expected.length ||
      !crypto.timingSafeEqual(actual, expected))
    throw Error('INVALID_UNSUBSCRIBE_SIGNATURE');

  const data = JSON.parse(
    Buffer.from(payload, 'base64url').toString('utf8')
  );

  if (data.purpose !== 'UNSUBSCRIBE_OFFERS' ||
      typeof data.customerId !== 'string' ||
      !/^[A-Za-z0-9_-]{1,128}$/.test(data.customerId))
    throw Error('INVALID_UNSUBSCRIBE_PAYLOAD');

  return data.customerId;
}

async function unsubscribeWithToken(token, db) {
  const customerId = verifyUnsubscribeToken(token);
  await unsubscribe(customerId, db);
  return { unsubscribed: true };
}

async function preparePromotionalRecipient(customerId, db) {
  const recipient = await readEligibleRecipient(customerId, db);

  if (!recipient) return null;

  return Object.freeze({
    ...recipient,
    unsubscribeToken: createUnsubscribeToken(customerId)
  });
}

module.exports = Object.freeze({
  createUnsubscribeToken,
  verifyUnsubscribeToken,
  unsubscribeWithToken,
  preparePromotionalRecipient
});
