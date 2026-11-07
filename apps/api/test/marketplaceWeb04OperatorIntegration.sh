#!/usr/bin/env bash
# WEB-04: dedicated private PostgreSQL integration cluster only.
set -euo pipefail
umask 077
cd "$(git rev-parse --show-toplevel)"
BIN=/usr/lib/postgresql/15/bin
ROOT="$HOME/.local/share/storvex/web03-integration-isolated"
DATA="$ROOT/data"
SOCK="$ROOT/socket"
DB=storvex_web03_integration
PORT=55483
SQL=apps/api/test/marketplaceWeb04Operator.postgres.sql
for f in "$BIN/pg_ctl" "$BIN/psql" "$SQL"; do test -s "$f" || { echo "STOP: missing $f"; exit 1; }; done
[ "$(id -u)" -ne 0 ] || { echo 'STOP: Do not run as root'; exit 1; }
[ -d "$DATA" ] && [ -d "$SOCK" ] || { echo 'STOP: Private WEB-03 integration cluster missing'; exit 1; }
[ "$(stat -c %u "$DATA")" = "$(id -u)" ] || { echo 'STOP: Private cluster ownership mismatch'; exit 1; }
[ "$(stat -c %a "$SOCK")" = '700' ] || { echo 'STOP: Private socket directory is not 0700'; exit 1; }
[ ! -S "$SOCK/.s.PGSQL.$PORT" ] || { echo 'STOP: Existing live cluster; do not interfere'; exit 1; }
# Guard expected private configuration before starting anything.
grep -Eq "^[[:space:]]*listen_addresses[[:space:]]*=[[:space:]]*''" "$DATA/postgresql.conf" || { echo 'STOP: TCP isolation not verified'; exit 1; }
STARTED=0
stop(){
  code=$?
  trap - EXIT
  if [ "$STARTED" = 1 ]; then
    "$BIN/pg_ctl" -D "$DATA" -m fast -w stop >/dev/null || code=1
  fi
  if [ "$code" -eq 0 ]; then echo 'PASS: Private integration cluster stopped'; else echo 'STOP: Operator acceptance failed; no shared database modified'; fi
  exit "$code"
}
trap stop EXIT
"$BIN/pg_ctl" -D "$DATA" -l "$ROOT/postgres.log" -o "-c listen_addresses=''" -w start >/dev/null
STARTED=1
# Verify both the server and database target; never import application .env.
"$BIN/psql" -X -w -h "$SOCK" -p "$PORT" -U "$(id -un)" -d "$DB" -v ON_ERROR_STOP=1 -Atqc \
 "SELECT CASE WHEN current_database() = '$DB' AND inet_server_addr() IS NULL THEN 'PRIVATE' ELSE 'STOP' END" | grep -qx PRIVATE || { echo 'STOP: Target isolation failed'; exit 1; }
"$BIN/psql" -X -w -h "$SOCK" -p "$PORT" -U "$(id -un)" -d "$DB" -v ON_ERROR_STOP=1 -f "$SQL"
echo 'PASS: PostgreSQL owner transitions, isolation, audit and transaction rollback'
