#!/usr/bin/env python3
"""Disposable clone only; proves authorization/revocation races with real PostgreSQL locks."""
from pathlib import Path
import os, re, subprocess, sys, time

SOCK = os.environ['WEB04_PRIVATE_SOCKET']
PORT = os.environ['WEB04_PRIVATE_PORT']
DB = os.environ['WEB04_PRIVATE_DB']
USER = os.environ['WEB04_PRIVATE_USER']
assert re.fullmatch(r'storvex_web04_race_[0-9]+', DB), 'STOP: Invalid isolated database name'


def psql(sql, *, timeout=55):
    args = ['psql','-X','-w','-q','-At','-v','ON_ERROR_STOP=1','-h',SOCK,'-p',PORT,'-U',USER,'-d',DB,'-c',sql]
    r = subprocess.run(args, text=True, capture_output=True, timeout=timeout)
    if r.returncode: raise RuntimeError('PostgreSQL acceptance failed: '+r.stderr[-1600:])
    return r.stdout.strip()


def async_sql(sql):
    return subprocess.Popen(['psql','-X','-w','-q','-At','-v','ON_ERROR_STOP=1','-h',SOCK,'-p',PORT,'-U',USER,'-d',DB,'-c',sql], text=True, stdout=subprocess.PIPE, stderr=subprocess.PIPE)


SCRIPT=Path('apps/api/test/marketplaceWeb04Operator.postgres.sql').read_text()
assert 'BEGIN;' in SCRIPT and 'ROLLBACK;' in SCRIPT
assert 'CREATE ROLE storvex_web04_operator_function_owner' in SCRIPT
assert 'web04-operator-account' in SCRIPT
start = SCRIPT.index('-- Fake customers/orders only')
end = SCRIPT.index('SET LOCAL ROLE storvex_web03_app;\nDO $success$', start)
setup = SCRIPT[:end]
# The committed fixture intentionally rejects all databases except the fixed
# integration DB. We run on an isolated disposable CLONE; preserve fail-closed
# protection by binding that same guard to the exact verified clone name.
original_guard = "current_database() <> 'storvex_web03_integration'"
assert setup.count(original_guard) == 1, 'STOP: Unexpected source SQL database guard'
setup = setup.replace(original_guard, f"current_database() <> '{DB}'")
assert "RAISE EXCEPTION 'STOP: Only dedicated isolated integration DB permitted'" in setup

# The source fixture was corrected in the already-passed acceptance run.
setup=setup.replace('INSERT INTO public."StorvexAccount"(id,"fullName",email,"emailVerifiedAt",status)',
'INSERT INTO public."StorvexAccount"(id,"fullName",email,"emailVerifiedAt",status,"updatedAt")')
setup=setup.replace("'web04-owner@example.invalid',transaction_timestamp(),'ACTIVE');",
"'web04-owner@example.invalid',transaction_timestamp(),'ACTIVE',transaction_timestamp());")
setup=setup.replace('INSERT INTO public."StorvexBusinessMembership"(id,"accountId","tenantId",role,status)',
'INSERT INTO public."StorvexBusinessMembership"(id,"accountId","tenantId",role,status,"updatedAt")')
setup=setup.replace("'web04-operator-account','web03-tenant-a','OWNER','ACTIVE');",
"'web04-operator-account','web03-tenant-a','OWNER','ACTIVE',transaction_timestamp());")
assert setup.count('"updatedAt"') >= 2
# Replace psql-variable comments (not SQL) but preserve grants and security assertions.
setup += '\nCOMMIT;\n'
# Run setup from stdin so 0700 temporary SQL files do not need to be readable by server OS accounts.
args=['psql','-X','-w','-v','ON_ERROR_STOP=1','-h',SOCK,'-p',PORT,'-U',USER,'-d',DB]
setup_result=subprocess.run(args,input=setup,text=True,capture_output=True,timeout=80)
if setup_result.returncode:
    raise RuntimeError('Isolated fixture setup failed:\n'+setup_result.stderr[-2500:])
print('PASS: Reviewed SQL and synthetic owner/cases installed in disposable database',flush=True)

case_id=psql('SELECT id::text FROM public."MarketplaceDisputeCase" WHERE "requestId"=\'aaaa1111-aaaa-4aaa-8aaa-aaaaaaaaaaaa\'')
assert re.fullmatch(r'[0-9a-f-]{36}',case_id)
session="'web04-operator-session'"
# Direct auth-table access must remain denied to the runtime application role.
restricted=psql("SELECT has_table_privilege('storvex_web03_app', 'public.\"StorvexAccountSession\"', 'UPDATE'), has_table_privilege('storvex_web03_app', 'public.\"StorvexAccountSession\"', 'SELECT');")
assert restricted.replace(' ', '') in ('f|f',), 'STOP: Runtime role has direct session-table rights: '+restricted
print('PASS: App role has no direct session-table SELECT/UPDATE privileges',flush=True)
token="'"+('a'*64)+"'"
operator=f'''SELECT public."marketplaceOperatorAdvanceDispute"('web03-tenant-a','{case_id}','UNDER_REVIEW','web04-operator-account','web04-operator-membership',{token});'''

# First race: operator holds session lock; revocation must wait for the operator transaction.
first=async_sql(f"BEGIN; SET LOCAL ROLE storvex_web03_app; {operator} SELECT pg_sleep(3.5); COMMIT;")
time.sleep(0.45)
t0=time.monotonic()
revoker=async_sql(f'''UPDATE public."StorvexAccountSession" SET "isRevoked"=true,"revokedAt"=clock_timestamp() WHERE id={session};''')
try:
    out2,err2=revoker.communicate(timeout=18)
    blocked=time.monotonic()-t0
    out1,err1=first.communicate(timeout=18)
except Exception:
    for proc in (first,revoker):
        if proc.poll() is None:proc.kill();proc.communicate()
    raise
if first.returncode or revoker.returncode:
    raise RuntimeError('Concurrent process failed. operator='+err1[-700:]+' revocation='+err2[-700:])
if 'UNDER_REVIEW' not in out1 or blocked < 2.0:
    raise RuntimeError('Revocation race did not demonstrate session row-lock serialization')
print('PASS: Revocation waited for in-flight authorized transition (lock serialization)',flush=True)

# After revocation, a NEW transition must fail closed.
post=psql(f'''SET ROLE storvex_web03_app; SELECT public."marketplaceOperatorAdvanceDispute"('web03-tenant-a','{case_id}','RESOLVED','web04-operator-account','web04-operator-membership',{token});''')
assert post.splitlines()[-1]=='UNAVAILABLE',post
assert psql('SELECT count(*) FROM public."MarketplaceDisputeEvent" WHERE "actorType"=\'AUTHORIZED_OPERATOR\'')=='1'
print('PASS: Revoked session cannot perform a later transition; audit has exactly one operator event',flush=True)

# Second race: revocation holds lock first; protected function waits and refuses.
psql(f'''UPDATE public."StorvexAccountSession" SET "isRevoked"=false,"revokedAt"=NULL WHERE id={session};''')
revoker2=async_sql(f'''BEGIN; SELECT id FROM public."StorvexAccountSession" WHERE id={session} FOR UPDATE; SELECT pg_sleep(3.5); UPDATE public."StorvexAccountSession" SET "isRevoked"=true,"revokedAt"=clock_timestamp() WHERE id={session}; COMMIT;''')
time.sleep(0.45)
t1=time.monotonic()
inspector=async_sql(f"BEGIN; SET LOCAL ROLE storvex_web03_app; SELECT public.\"marketplaceOperatorAdvanceDispute\"('web03-tenant-a','{case_id}','RESOLVED','web04-operator-account','web04-operator-membership',{token}); COMMIT;")
try:
    outi,erri=inspector.communicate(timeout=18)
    blocked2=time.monotonic()-t1
    outr,errr=revoker2.communicate(timeout=18)
except Exception:
    for proc in (inspector,revoker2):
        if proc.poll() is None:proc.kill();proc.communicate()
    raise
if inspector.returncode or revoker2.returncode or blocked2<2.0 or outi.splitlines()[-1] != 'UNAVAILABLE':
    raise RuntimeError('Revoke-first race did not serialize to revoked state: '+erri[-600:]+' '+errr[-600:])
print('PASS: Operator function waits for preceding revocation and returns UNAVAILABLE',flush=True)

assert psql(f'''SET ROLE storvex_web03_app; SELECT public."marketplaceOperatorAdvanceDispute"('web03-tenant-a','{case_id}','RESOLVED','web04-operator-account','web04-operator-membership',{token});''').splitlines()[-1]=='UNAVAILABLE'
print('PASS: Protected function denies post-revocation action',flush=True)
