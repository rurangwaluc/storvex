# WEB-03 — Local integration authorization decision

Decision: APPROVED — isolated local integration design only
Approval role: STORVEX project owner
Decision recorded (UTC): 2026-11-07T12:04:00Z
Verified Git baseline: e4d22bd

## Boundaries

This approves only the already tested isolated local PostgreSQL integration
cluster at `~/.local/share/storvex/web03-integration-isolated` and its
NOLOGIN, BYPASSRLS protected-function owner, restricted application EXECUTE
permission, forced RLS, and verified rollback/restoration process.

It does **not** authorize production or shared-database installation, migration,
deployment, marketplace financial activation, collection, refund, settlement,
payout, or any change to existing STORVEX production roles.

## Supporting evidence

- Installed function body matched the committed review SQL.
- Actual function owner, membership, effective grants and forced RLS passed.
- All five Prisma commission fields passed disposable and persistent integration parity.
- PENDING, SUCCESS, FAILED and CANCELLED, tenant separation, unknown-token and
  fail-closed buyer tracking passed in the existing integration run.
- Function rollback, denial and restoration passed in the isolated cluster.
- 47/47 focused tests and Next.js production build passed in prior execution.
- SQL SHA-256: `f1c88f0fe07391436611755c5b6a701d161e4291055ebf27be7b0e00e6ff5b34`
- Parity SHA-256: `a5f289889032edf3791d873cdaf42743e0628137531d564d9c390266fdcc7f5b`
- Commits: 1942269, 3b62d67, 4fd8219, 21778a4, 129efc3, c95c8e0, e4d22bd.

## Deferred production gate

Review target runtime DB identity, actual host-specific privileges, provider
verification integration, safe migrations and rollback in the eventual target.
Feature flags and all live financial operations remain disabled pending a
**separate** authorization; this decision is not that authorization.
