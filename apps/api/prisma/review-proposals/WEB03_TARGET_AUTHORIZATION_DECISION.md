# WEB-03 — Target-environment authorization and schema decision record

Status: **BLOCKED for full completion; isolated functional/security acceptance previously passed.**

## Source findings (uploaded 7 November 2026)

1. The committed, tested buyer-status function uses `SECURITY DEFINER` and token-bound tenant lookup. Its file remains a **review proposal**, not an installed production migration.
2. The current acceptance harness had an obsolete `4fd8219` Git HEAD assertion and required two staged files. This package removes both test-harness-only prerequisites and adds direct assertions of the disposable PostgreSQL owner's flags, function ownership, exact invocation ACL, `PUBLIC` denial, function owner table write denials and forced RLS. No change is made to the actual financial read SQL.
3. `schema.prisma` declares `MarketplacePaymentIntent.commissionPolicyId`, `commissionBaseAmount`, `commissionRateBps`, `commissionBaseKind`, `commissionApprovedAt`; **none of the six bundled marketplace migration SQL files adds these fields**. Before approval, reconcile the exact target database schema with the full migration history and generated Prisma client. This package intentionally does not guess whether these fields should be added or removed because they belong to financial commission policy work outside WEB-03.
4. Supplied live inspection of `storvex_local` shows only `MarketplaceRequest`; no protected buyer-status function or four financial tables. `storvex_marketplace_security_test` has none of these tables/functions. Neither is a suitable target for automatically installing this design.
5. The existing `storvex_marketplace_auth_function_owner` PostgreSQL role has `BYPASSRLS=false`, unlike the disposable owner used by this design. Do **not** elevate that existing role. A dedicated owner requires an approved security decision (or a separately designed and verified non-BYPASSRLS RLS-policy approach).

## Mandatory acceptance before WEB-03 checkbox

- [ ] Confirm exact intended *persistent* integration target and its own migration state; **not production by default**.
- [ ] Resolve Prisma/migration drift, or formally scope the discrepancy and prove full API compatibility using real target-schema introspection.
- [ ] Record reviewed `SECURITY DEFINER` SQL checksum, owner identity, BYPASSRLS necessity and privilege separation; prevent direct application access and role membership.
- [ ] Approve a reversible, transaction-controlled function installation and effective grant script against that target, with pre-install privilege snapshot and rollback verification.
- [ ] Execute approved target-environment installation/permission tests with feature flags off and no payment activity; verify actual function owner, ACLs, RLS, runtime identity, unknown-token fail-closed and safe four-state response.
- [ ] Commit all scoped changes and attach verifiable evidence; only then update Notion WEB-03.

**Separation of duties:** Completing WEB-03 does not authorize live payment initiation, provider callbacks, settlement, refunds, finance posting or production deployment. Keep all financial activation flags off.

## Test execution

`bash apps/api/test/marketplaceWeb03Authorization.postgres.sh`

Creates and drops only `storvex_web03_acceptance_disposable` and `storvex_web03_protected_reader_owner`, after explicit collision checks; it does not touch `storvex_local` or activate financial operations.
