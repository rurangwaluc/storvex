# STORVEX WEB-03 — Database Authorization Approval

Status: REVIEW ONLY — NOT APPROVED FOR PRODUCTION INSTALLATION
Feature: Buyer payment status
Implementation commits: 1942269, 3b62d67

## 1. Verified implementation

- PostgreSQL authorization acceptance passed in a disposable database.
- Real Prisma and buyer tracking passed PENDING, SUCCESS, FAILED and CANCELLED.
- Repeat reads, unknown tokens, cross-tenant access and private-data exclusion passed.
- Direct payment-table SELECT was denied to the application role.
- All 47 focused regression tests passed.
- Website production build passed.
- Live marketplace payments remain disabled.

These results establish isolated test acceptance, not production authorization.

## 2. Security approval requirements

Approval must confirm:

- The function source has been reviewed in full.
- The function owner is NOLOGIN, NOSUPERUSER, NOCREATEDB,
  NOCREATEROLE and NOINHERIT.
- BYPASSRLS is permitted only after explicit security approval.
- No application or ordinary user role can assume the function owner.
- The function owner receives SELECT only on:
  MarketplaceRequest,
  MarketplacePaymentIntent,
  MarketplacePaymentAttempt,
  MarketplaceVerifiedTransaction,
  MarketplaceRefund.
- The function owner has no INSERT, UPDATE, DELETE or TRUNCATE grants.
- The application role has no direct financial-table SELECT privileges.
- The application role receives EXECUTE only on the approved function.
- PUBLIC has no EXECUTE privilege on that function.
- Other function overloads and default privileges are reviewed.
- The SECURITY DEFINER function uses a controlled search_path.
- Tracking tokens are sufficiently unpredictable, handled as secrets,
  and protected by appropriate rate limiting and logging safeguards.
- Unknown, revoked, malformed and unauthorized tokens fail closed.
- Private payment evidence, provider identifiers and database errors
  are never returned to buyers.
- The intended production schema matches the generated Prisma client.
- The application's runtime database identity is verified.

Approval must be recorded by the responsible database/security owner.

## 3. Installation prerequisites

Before installation:

1. Obtain written approval for the privileged function owner.
2. Confirm the target database, identity, backup and rollback readiness.
3. Verify migration history and all required financial tables.
4. Confirm the protected function's reviewed SQL checksum.
5. Confirm the application role and its current effective privileges.
6. Confirm payment processing, settlements and payouts remain disabled.
7. Schedule installation separately from feature activation.

Never use a production database for disposable acceptance tests.

## 4. Controlled installation sequence

This is a procedure, not authorization to execute it.

1. Record current database roles, grants, policies and function definitions.
2. Establish the approved NOLOGIN function-owner role.
3. Grant only the approved SELECT and required schema privileges.
4. Install the reviewed SECURITY DEFINER function under its approved owner.
5. Explicitly revoke function EXECUTE from PUBLIC.
6. Grant EXECUTE solely to the approved application runtime role.
7. Confirm the app role cannot SELECT the private payment tables.
8. Verify function ownership, memberships, effective grants and overloads.
9. Test all payment states, tenant separation, unknown-token handling,
   error behavior, refund handling and safe public output.
10. Confirm application payment-status reads remain disabled.
11. Record approval evidence and installation verification separately.

Production installation must be performed through a separately reviewed,
transaction-controlled deployment procedure with a reliable recovery plan.

## 5. Rollback and recovery

The installation procedure must provide:

- A pre-install snapshot of relevant roles, grants and function definitions.
- An immediately reversible function/grant change.
- A way to remove newly introduced EXECUTE permissions.
- Reinstatement of previously approved function definitions, if any.
- A verified response to partially completed installation.
- Post-rollback checks of table permissions and financial operations.
- No deletion or modification of existing unrelated roles or records.

Rollback must never restore unsafe PUBLIC access.

## 6. Independent activation gate

Installing the database function does NOT activate marketplace payments.

MARKETPLACE_VERIFIED_PAYMENT_STATUS_READ_ENABLED remains false until
separate runtime authorization, provider-verification dependencies,
deployment readiness and production approval are satisfied.

Payment collection, posting, refunds, settlements and payouts have
their own independent authorization and activation requirements.

## 7. WEB-03 completion gate

WEB-03 may be checked in Notion only when:

- All feature behavior and security acceptance requirements are met.
- The privileged database authorization design receives approval.
- The safe installation and rollback procedure is reviewed.
- No outstanding blocking security findings remain.
- Final scoped source changes are committed.
- Completion evidence is recorded in Notion.

Do not start WEB-04 until WEB-03 is completed.
