# WEB-03 — Dedicated persistent integration verification

Result: **PASS in a dedicated offline local PostgreSQL 15 cluster**. This is technical acceptance evidence, **not production database/security-owner approval**.

- Source commit before run: `c95c8e0`.
- Cluster: `~/.local/share/storvex/web03-integration-isolated` (private, stopped after tests).
- Only private Unix socket; TCP disabled; no shared PostgreSQL role modified.
- Dedicated database: `storvex_web03_integration`; dedicated restricted app role: `storvex_web03_app`.
- Dedicated NOLOGIN BYPASSRLS function owner: `storvex_web03_integration_owner`, created **only inside the private cluster**.
- All 28 repository migrations and review-only commission parity SQL applied to the dedicated integration database.
- Protected SQL SHA-256: `f1c88f0fe07391436611755c5b6a701d161e4291055ebf27be7b0e00e6ff5b34`.
- Parity SQL SHA-256: `a5f289889032edf3791d873cdaf42743e0628137531d564d9c390266fdcc7f5b`.
- Prisma payment read and buyer tracking with PENDING/SUCCESS/FAILED/CANCELLED, token authorization, role privileges, forced RLS and private-evidence exclusion: PASS.
- Transactional function/grant rollback, absent-function denied read, restore of reviewed function and repeat Prisma verification: PASS.
- `MARKETPLACE_VERIFIED_PAYMENT_STATUS_READ_ENABLED=true` was set **only for the isolated test process**. No app configuration changed; production financial operations remain disabled.
- No existing shared database, production server, migration history or unrelated repository files changed.

**Remaining completion gate:** A responsible database/security owner must explicitly approve the target environment's least-privilege function ownership, BYPASSRLS requirement, installation/rollback procedure and release boundary. This private-cluster result does not authorize installing into `storvex_local` or production. Keep WEB-03 unchecked until the agreed final authorization gate is met; WEB-04 on hold.
