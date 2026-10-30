-- STORVEX DB-01 / PROTECTED POSTED LEDGER READER
-- REVIEW ONLY / NOT A MIGRATION / DO NOT EXECUTE
--
-- Prerequisites NOT YET APPROVED:
-- 1. Financial ledger tables installed and verified.
-- 2. Dedicated NOLOGIN function owner.
-- 3. Owner has narrowly scoped SELECT privileges.
-- 4. Restricted finance role has EXECUTE only.
-- 5. Ledger RLS and ownership reviewed.
-- 6. Real session and Prisma integration verified.
--
-- IMPORTANT:
-- This read-only function does not authorize settlement,
-- payment, ledger posting or payout.
-- Each invocation uses one SELECT statement snapshot.
-- Concurrent revocation after the snapshot is not
-- guaranteed to invalidate an already-running read.
--
-- No CREATE/ALTER/GRANT permission is provided here.

BEGIN;

CREATE FUNCTION public."marketplaceProtectedLedgerReadDraft"(
  p_raw_session_token text,
  p_tenant_id text,
  p_request_id text
)
RETURNS TABLE (
  "eventId" text,
  "eventReference" text,
  "eventType" text,
  "postedAt" timestamp without time zone,
  "entryId" text,
  "accountCode" text,
  "side" text,
  "amount" bigint
)
LANGUAGE sql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog
AS $function$

  SELECT
    e.id::text,
    e."eventReference"::text,
    e."eventType"::text,
    e."postedAt"::timestamp,
    le.id::text,
    le."accountCode"::text,
    le.side::text,
    le.amount
  FROM public."MarketplaceLedgerEvent" e
  JOIN public."MarketplaceLedgerEntry" le
    ON le."eventId" = e.id
   AND le."tenantId" = e."tenantId"
  JOIN public."MarketplaceRequest" mr
    ON mr.id = e."requestId"
   AND mr."tenantId" = e."tenantId"
  WHERE
    p_raw_session_token ~ '^[a-f0-9]{64}$'
    AND p_tenant_id IS NOT NULL
    AND p_request_id IS NOT NULL
    AND e."tenantId" = p_tenant_id
    AND e."requestId" = p_request_id
    AND e.status = 'POSTED'
    AND e.currency = 'RWF'
    AND e."postedAt" IS NOT NULL
    AND EXISTS (
      SELECT 1
      FROM public."StorvexAccount" a
      JOIN public."StorvexAccountSession" s
        ON s."accountId" = a.id
      JOIN public."StorvexBusinessMembership" m
        ON m."accountId" = a.id
      JOIN public."Tenant" t
        ON t.id = m."tenantId"
      WHERE s."tokenId" =
        encode(
          sha256(
            convert_to(p_raw_session_token, 'UTF8')
          ),
          'hex'
        )
        AND a.status = 'ACTIVE'
        AND a."emailVerifiedAt" IS NOT NULL
        AND s."isRevoked" = false
        AND s."expiresAt" > clock_timestamp()
        AND m."tenantId" = p_tenant_id
        AND m.role::text = 'OWNER'
        AND m.status::text = 'ACTIVE'
        AND t.status::text = 'ACTIVE'
    )
  ORDER BY e."createdAt", e.id, le.id;

$function$;

-- Intentionally no GRANT EXECUTE.
-- Intentionally no ALTER OWNER.
-- Intentionally no migration or activation.


-- Rollback-only source safety boundary.
-- PostgreSQL functions otherwise receive default PUBLIC EXECUTE.
REVOKE ALL ON FUNCTION
  public."marketplaceProtectedLedgerReadDraft"(text, text, text)
FROM PUBLIC;

-- This specification must never persist database changes.
ROLLBACK;
