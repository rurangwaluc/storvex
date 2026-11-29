# STORVEX Marketplace Financial Authorization Architecture

Status: REVIEW ONLY / NOT APPROVED FOR DEPLOYMENT

## 1. Existing application infrastructure

The application uses Prisma for PostgreSQL access.

The existing application database role, `storvex_user`, owns
the four authoritative authentication tables:

- StorvexAccount
- StorvexAccountSession
- StorvexBusinessMembership
- Tenant

Existing Flutterwave subscription checkout, renewal, recovery,
and webhook workflows must not be changed by this proposal.

## 2. Confirmed security experiments

The isolated PostgreSQL experiments demonstrated:

- Restricted financial callers can be denied direct table access.
- SECURITY DEFINER function execution can be narrowly granted.
- Dedicated non-login function ownership protects against
  unauthorized ALTER, GRANT, and DROP attempts.
- SELECT-only roles cannot acquire the tested authorization
  row locks.
- Limited column UPDATE grants can permit row locking.
- Such UPDATE grants also introduce real write authority.
- A separate coordination lock can be bypassed when existing
  revocation writers do not participate in its protocol.
- Function owners retain powers over execution grants and
  function configuration.
- Fictional financial-state changes and audit inserts can
  execute atomically within a PostgreSQL transaction.

These experiments are not production authorization proofs.

## 3. Rejected designs

### Ordinary application role owns financial authorization

Rejected because the application role already has broad
permissions and function ownership allows privileged changes.

### Separate coordination lock without writer integration

Rejected because direct updates to authoritative authentication
records can bypass the separate lock.

### SELECT-only authorization row locking

Not viable for the PostgreSQL lock forms tested.

### UPDATE grants on existing authentication columns

Not approved. Existing columns carry meaningful application
or security state and are not safe generic lock markers.

## 4. Preferred security principles

- A dedicated non-login function owner.
- A separate, tightly restricted financial database identity.
- No unrestricted authentication-table access for financial callers.
- No permission for ordinary application roles to alter
  financial authorization or protected financial functions.
- Real account, session, membership, and tenant verification.
- Trusted server-side identity, not browser-provided claims.
- Session revocation, expiry, Owner role, and tenant status
  checked inside the authorized transaction.
- Protected financial state transitions and audit evidence
  written atomically.
- Replay protection and idempotency for future financial writes.
- Financial audit changes protected from ordinary callers.
- Marketplace financial features disabled by default.

## 5. Unresolved design problem

A dedicated authorization function owner needs a safe way to
coordinate with updates to all four authoritative authentication
records without obtaining inappropriate write permissions.

No safe production permission model has yet been approved.

Possible designs require additional review of their privilege
boundaries, concurrency semantics, and effects on existing
authentication workflows.

No grants, triggers, schema columns, or function deployment
are authorized by this document.

## 6. Release blockers

Before any financial activation:

1. Approve the exact PostgreSQL ownership and privilege model.
2. Verify real session hashing and authenticated identity.
3. Prove concurrency behavior against existing revocation paths.
4. Protect financial tables from direct application-role writes.
5. Prove authorization, financial state, and audit atomicity.
6. Verify audit integrity and replay/idempotency protection.
7. Verify actual database credentials and transport security.
8. Verify payment-provider account and recipient ownership.
9. Complete integration and subscription regression tests.
10. Obtain explicit activation approval.

## 7. Operational restrictions

Marketplace split checkout, ledger posting, settlement changes,
and payouts remain disabled.

No Flutterwave subscription infrastructure changes.

This document records decisions and outstanding risks only.
