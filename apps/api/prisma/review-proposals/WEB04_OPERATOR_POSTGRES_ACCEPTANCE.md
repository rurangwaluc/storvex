# WEB-04 — Operator transition private PostgreSQL acceptance

- Dedicated WEB-03 integration cluster only (`storvex_web03_integration`), using Unix socket, no TCP.
- Tested existing reviewed buyer case, lifecycle, and operator transition SQL in an explicit rolled-back PostgreSQL transaction.
- Checked NOLOGIN function-owner privileges, no PUBLIC function execution, no direct application access to dispute tables.
- Exercised an active owner session, case transition, cross-tenant denial, append-only audit, and revoked-session denial.
- All integration fixtures, added roles, schemas and function changes rolled back; private cluster stopped.
- WEB-04 application security regression tests and Next.js production build passed in the same run.
- This is isolated integration evidence, not production or shared-database authorization.
- Operator feature flags remain disabled. No live payments, refunds, transfers, settlement or payouts.

## Still required for final WEB-04 closeout

Independent concurrent owner revocation acceptance, approved persistent local integration install/rollback,
actual buyer-journey end-to-end verification, and final authorization/Notion closeout.
