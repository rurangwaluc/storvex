
'use strict';

const prisma = require('../../config/database');

async function readEligibleRecipient(customerId, db = prisma) {
  if (typeof customerId !== 'string' || !customerId.trim())
    return null;

  const rows = await db.$queryRaw`
    SELECT c.id, c.email
    FROM public."MarketplaceCustomer" c
    JOIN public."MarketplaceBuyerPreference" p
      ON p."customerId" = c.id
    WHERE c.id = ${customerId}
      AND c.status::text = 'ACTIVE'
      AND c."emailVerifiedAt" IS NOT NULL
      AND c.email IS NOT NULL
      AND p.offers IS TRUE
  `;

  if (rows.length !== 1) return null;

  return Object.freeze({
    customerId: rows[0].id,
    email: rows[0].email
  });
}

async function unsubscribe(customerId, db = prisma) {
  if (typeof customerId !== 'string' || !customerId.trim())
    throw new Error('INVALID_BUYER_ID');

  await db.$executeRaw`
    UPDATE public."MarketplaceBuyerPreference"
    SET offers = false, "updatedAt" = NOW()
    WHERE "customerId" = ${customerId}
  `;
}

module.exports = Object.freeze({
  readEligibleRecipient,
  unsubscribe
});
