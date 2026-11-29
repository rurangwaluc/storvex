
'use strict';

const crypto = require('node:crypto');
const prisma = require('../../config/database');

const {
  readEligibleRecipient
} = require('./buyerPromotionalConsent');

function validate(input) {
  if (!input ||
      !/^[A-Za-z0-9_-]{1,80}$/.test(input.campaignId || '') ||
      !/^[A-Za-z0-9_-]{1,128}$/.test(input.customerId || ''))
    throw Error('INVALID_PROMOTIONAL_DISPATCH');

  if (typeof input.subject !== 'string' ||
      !input.subject.trim() ||
      input.subject.length > 150 ||
      /[\r\n]/.test(input.subject))
    throw Error('INVALID_SUBJECT');

  if (typeof input.message !== 'string' ||
      !input.message.trim() ||
      input.message.length > 10000)
    throw Error('INVALID_MESSAGE');
}

function createWorker({
  db = prisma,
  eligible = readEligibleRecipient,
  send = input =>
    require('./buyerPromotionalDelivery').sendPromotionOnce(input)
} = {}) {

  async function recoverInterrupted() {
    /*
     * An interrupted provider request may already have
     * delivered an email. Never replay it blindly.
     */
    return db.$executeRaw`
      UPDATE public."MarketplacePromotionalDispatch"
      SET state='REVIEW', "updatedAt"=NOW()
      WHERE state='SENDING'
        AND "updatedAt" < NOW() - INTERVAL '15 minutes'
    `;
  }

  async function dispatch(input) {
    if (process.env.MARKETPLACE_PROMOTIONAL_DELIVERY_ENABLED !== 'true')
      throw Error('PROMOTIONAL_DELIVERY_DISABLED');

    validate(input);

    const {campaignId, customerId} = input;

    await recoverInterrupted();

    const recipient = await eligible(customerId, db);

    if (!recipient)
      return {sent:false, suppressed:true};

    await db.$executeRaw`
      INSERT INTO public."MarketplacePromotionalDispatch"
        ("id","campaignId","customerId")
      VALUES (
        ${crypto.randomUUID()},
        ${campaignId},
        ${customerId}
      )
      ON CONFLICT ("campaignId","customerId") DO NOTHING
    `;

    const claimed = await db.$queryRaw`
      UPDATE public."MarketplacePromotionalDispatch"
      SET state='SENDING',
          attempts=attempts+1,
          "updatedAt"=NOW()
      WHERE "campaignId"=${campaignId}
        AND "customerId"=${customerId}
        AND state='PENDING'
      RETURNING id
    `;

    if (claimed.length !== 1)
      return {sent:false, duplicate:true};

    const id = claimed[0].id;

    async function finish(state, messageId = null) {
      const count = await db.$executeRaw`
        UPDATE public."MarketplacePromotionalDispatch"
        SET state=${state},
            "messageId"=${messageId},
            "updatedAt"=NOW()
        WHERE id=${id} AND state='SENDING'
      `;

      if (count !== 1)
        throw Error('PROMOTIONAL_DISPATCH_STATE_CHANGED');
    }

    try {
      if (!await eligible(customerId, db)) {
        await finish('SUPPRESSED');
        return {sent:false, suppressed:true};
      }

      const result = await send(input);

      if (result?.suppressed === true) {
        await finish('SUPPRESSED');
        return result;
      }

      if (result?.sent === true && result?.messageId) {
        await finish('SENT', String(result.messageId));
        return result;
      }

      await finish('REVIEW');

      return {sent:false, requiresReview:true};

    } catch(error) {
      await db.$executeRaw`
        UPDATE public."MarketplacePromotionalDispatch"
        SET state='REVIEW',"updatedAt"=NOW()
        WHERE id=${id} AND state='SENDING'
      `;

      throw error;
    }
  }

  return Object.freeze({dispatch,recoverInterrupted});
}

module.exports=Object.freeze({
  createWorker,
  ...createWorker()
});
