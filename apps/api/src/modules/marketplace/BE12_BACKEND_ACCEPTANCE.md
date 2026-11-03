# STORVEX — BE-12 backend API contracts, permission matrix and integration acceptance

**Scope:** Backend-only integration acceptance. No production release or financial activation is authorized.

## Verified repository baseline

- Branch: `fix/flutterwave-renewal-concurrency-2026-10-27`
- Starting commit: `9cb426f` (BE-11 recovery integration)
- API entry: `apps/api/src/app.js`
- Public marketplace router: `apps/api/src/modules/marketplace/marketplace.public.routes.js`
- Restricted operational router: `apps/api/src/modules/marketplace/marketplaceBE11Operational.routes.js`
- Commission approval draft router: `apps/api/src/modules/marketplace/marketplaceCommissionApproval.routes.js` (intentionally **not mounted**)

## Mounted HTTP API contract and permission matrix

| API | Method | Identity | Tenant boundary | Result / activation | Financial authority |
| --- | --- | --- | --- | --- | --- |
| `/api/marketplace/markets` | GET | Public | Public configuration | Configured market list | None |
| `/api/marketplace/catalogue`, `/stores`, `/stores/:storeSlug`, `/stores/:storeSlug/products/:productSlug`, `/products` | GET | Public | Public catalogue filter | Public discovery | None |
| `/api/marketplace/customer/register`, `/login`, `/forgot-password`, `/reset-password` | POST | Public customer auth flow | Customer identity validation | Customer auth only | None |
| `/api/marketplace/customer/logout`, `/change-password` | POST | Marketplace customer | Verified marketplace customer | Authentication actions | None |
| `/api/marketplace/customer/me` | GET, PATCH | Marketplace customer | Verified marketplace customer | Customer profile | None |
| `/api/marketplace/customer/orders` | GET | Marketplace customer | Verified marketplace customer | Historical customer orders | No posting |
| `/api/marketplace/requests` | POST | Optional customer auth | Marketplace request validation | Purchase inquiry/request, not payment posting | None |
| `/api/marketplace/requests/:trackingToken` | GET | Tracking-token access | Tracking-token lookup | Request tracking | None |
| `/api/marketplace/analytics/events` | POST | Optional customer auth | Event validation | Analytics recording | None |
| `/api/marketplace-operations/report` | GET | Current tenant OWNER; non-platform | Authoritative active account/session/token/tenant locked inside transaction; separate restricted reporting and audit logins | 503 unless `STORVEX_BE11_REPORTING_ENABLED=true` | No financial execution |
| `/api/marketplace-operations/recovery/reviews` | POST | Current tenant OWNER; non-platform | Server-verified session + PostgreSQL Owner/session verification + restricted recovery login | Non-financial immutable review, 503 unless `STORVEX_BE11_RECOVERY_ENABLED=true` | None |
| `/api/marketplace-operations/recovery/claims` | POST | Current tenant OWNER; non-platform | Same; job tenant check + immutable lease + attempt limits | Non-financial claim, same recovery gate | None |
| Commission-policy approval draft | POST | Platform OWNER draft only | Protected approval chain, **unmounted** | 503 while unavailable | None |
| Marketplace checkout/payment capture, commission approval, verified posting, refunds, chargebacks, payouts and settlements | N/A | No mounted financial API | DB functions and sandbox draft contracts exist, not release-authorized | Unavailable | **Disabled** |

### Non-negotiable permission properties

1. Public marketplace routes do not automatically grant financial authority. Customer identity and tenant Owner identity are independent.
2. The operational router must run `authenticate`, `requireTenant`, and `requireRole("OWNER")`, then independently reject platform actors, missing tenant identity and non-Owner users.
3. The route may accept only the two explicitly enumerated recovery POST paths and one report GET path. No browser-controlled activation, owner/tenant, SQL or split amount is accepted.
4. Server-only feature gates must be disabled if unset; absence/failure of separate restricted DB clients must fail closed; no error may leak DB/secret details.
5. Locked Owner-session authorization and PostgreSQL SECURITY DEFINER revalidation must reject demotion, inactivity, expiry, revocation, wrong tenant and wrong job/claim identity.
6. The restricted login must not receive direct table writes or EXECUTE on financial/underlying recovery functions. Dedicated login and deployment credential provisioning are **not** included in backend-local acceptance.
7. Review and claim evidence must be immutable, tenant-bound, duplicate-safe, and non-financial. No background retry worker or provider payment side effect.
8. The original Flutterwave subscription billing routes are out of marketplace scope and must remain untouched.

## BE-12 acceptance runner

The committed `apps/api/test/marketplaceBE12BackendContract.test.js` checks the mounted route inventory and invariants (and fails on unexpected financial routes). `apps/api/test/marketplaceBE11RuntimeBoundary.test.js` executes authenticated HTTP route assertions; previous BE-01–BE-11 tests validate domain-level and protected PostgreSQL controls.

Run `bash apps/api/test/marketplaceBE12FinalAcceptance.sh` **from the local feature branch**. It performs source checks, all tracked backend root tests (excluding unrelated pre-existing untracked drafts), and disposable PostgreSQL acceptance, then prints the status. It does not commit, enable routes, migrate development/production schemas, or run provider payments.

**Completion threshold:** All selected backend tests and integrated real-schema disposable PostgreSQL acceptance pass; no unintended API route or privilege introduced; evidence recorded in a dedicated BE-12 commit. External GATE/QA/DEPLOY work remains separately open. If any check fails, BE-12 stays unchecked and no commit is made.
