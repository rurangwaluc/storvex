# STORVEX — BE-02 Operational Acceptance

## Current checkpoint

Application-level isolated Prisma/TLS/restricted PostgreSQL
integration passed and was committed at `64d7980`.

This document does not authorize live financial operations.

## Operational requirements

- [ ] Select and document the actual deployment environment.
- [ ] Financial executor runs as a separate restricted process.
- [ ] Financial executor does not mount the ordinary API secret files.
- [ ] Ordinary API cannot read executor database credentials.
- [ ] Executor cannot read platform JWT private keys, Flutterwave
      credentials, or the ordinary application database URL.
- [ ] Dedicated PostgreSQL role has only the required database
      privileges, with no superuser or BYPASSRLS capability.
- [ ] PostgreSQL TLS certificate and hostname verification are enforced.
- [ ] Private service socket and nonce storage have restricted ownership
      and permissions.
- [ ] Runtime credentials are delivered through an approved secret
      management mechanism, not committed files.
- [ ] Signing-key rotation works across independently restarted services.
- [ ] Revoked signing keys are rejected after the rotation window.
- [ ] Database credentials can be rotated and revoked without falling
      back to ordinary API credentials.
- [ ] Failed startup, secret loss, database denial, or invalid TLS
      terminates execution safely.
- [ ] Operational logs exclude credentials, proof contents, and
      sensitive request data.
- [ ] Independent process tests prove isolation and recovery.
- [ ] Deployment-specific procedures and rollback have been reviewed.
- [ ] Explicit owner approval is obtained before any live activation.

## Current implementation boundary

The checked-in launch configuration is for local acceptance only.
It does not start an executor process or provision credentials.
The current worker only permits `local-test-only` startup.

A production launcher, process supervisor, secret provider, and
deployment permission model are not yet accepted.

## Completion rule

BE-02 remains OPEN until each requirement has verified evidence.
No marketplace financial operation may be enabled through this work.
Existing Flutterwave subscription billing must remain unaffected.
