"use strict";
const test = require('node:test');
const assert = require('node:assert/strict');
const {createRestrictedFinalizationTransactionRunner} = require('./marketplacePrivatePgFinalizationTransaction');
const env={NODE_ENV:'development',STORVEX_MARKETPLACE_FLW_SANDBOX:'true',STORVEX_PRIVATE_FINALIZER_ENABLED:'true',FLUTTERWAVE_LIVE_ENABLED:'false'};
function fake(role='svx_private_executor',opts={}) {
 const commands=[];
 let released=0;
 return {commands,get released(){return released;},connect:async()=>({
  async query(sql,params){commands.push([sql,params]);if (sql.includes('pg_catalog.pg_roles')) return {rows:[{role_name:role,rolsuper:false,rolbypassrls:false,rolcreatedb:false,rolcreaterole:false,rolreplication:false,ledger_insert:false,entry_insert:false,...opts}]}; return {rows:[]};},
  release(){released++}
 })};
}
for (const k of ['NODE_ENV','STORVEX_MARKETPLACE_FLW_SANDBOX','FLUTTERWAVE_LIVE_ENABLED','STORVEX_PRIVATE_FINALIZER_ENABLED']) {
 test('disabled configuration: '+k,()=>{const e={...env};e[k]=k==='NODE_ENV'?'production':k==='FLUTTERWAVE_LIVE_ENABLED'?'true':'false';assert.throws(()=>createRestrictedFinalizationTransactionRunner({env:e,connect:async()=>{},expectedRole:'svx_private_executor'}),/DISABLED/)});
}
test('requires dedicated role and client',()=>{assert.throws(()=>createRestrictedFinalizationTransactionRunner({env,connect:()=>{},expectedRole:'postgres'}),/ROLE_DENIED/);assert.throws(()=>createRestrictedFinalizationTransactionRunner({env,expectedRole:'svx_private_executor'}),/CONFIGURATION/)});
test('unapproved posting always rolls back and releases',async()=>{
 const f=fake();const run=createRestrictedFinalizationTransactionRunner({env,expectedRole:'svx_private_executor',connect:f.connect});
 await assert.rejects(run(tx=>tx.finalizeVerifiedBuyerPayment({})),/NOT_APPROVED/);
 assert.match(f.commands[0][0],/^BEGIN ISOLATION LEVEL SERIALIZABLE/);assert.equal(f.commands.at(-1)[0],'ROLLBACK');assert.equal(f.released,1);assert.ok(!f.commands.some(x=>x[0]==='COMMIT'));
});
for(const roleOpts of [{rolsuper:true},{rolbypassrls:true},{rolcreatedb:true},{rolcreaterole:true},{rolreplication:true},{ledger_insert:true},{entry_insert:true}]){
 test('denies unsafe PostgreSQL privilege: '+Object.keys(roleOpts)[0],async()=>{const f=fake('svx_private_executor',roleOpts);const run=createRestrictedFinalizationTransactionRunner({env,expectedRole:'svx_private_executor',connect:f.connect});await assert.rejects(run(async()=>{}),/ROLE_UNVERIFIED/);assert.equal(f.commands.at(-1)[0],'ROLLBACK')});
}
test('role mismatch denies',async()=>{const f=fake('other_role');const run=createRestrictedFinalizationTransactionRunner({env,expectedRole:'svx_private_executor',connect:f.connect});await assert.rejects(run(async()=>{}),/ROLE_UNVERIFIED/)});
test('arbitrary SQL is denied even within transaction',async()=>{const f=fake();const run=createRestrictedFinalizationTransactionRunner({env,expectedRole:'svx_private_executor',connect:f.connect});await assert.rejects(run(tx=>tx.query('DELETE FROM public."MarketplaceLedgerEntry"',[])),/QUERY_NOT_ALLOWED/);assert.equal(f.commands.at(-1)[0],'ROLLBACK')});
test('read-only callback cannot turn into successful posting',async()=>{const f=fake();const run=createRestrictedFinalizationTransactionRunner({env,expectedRole:'svx_private_executor',connect:f.connect});await assert.rejects(run(async tx=>{await tx.query('SELECT 1',[])}),/POSTING_NOT_CONNECTED/);assert.equal(f.commands.at(-1)[0],'ROLLBACK')});
test('unexpected callback error rolls back',async()=>{const f=fake();const run=createRestrictedFinalizationTransactionRunner({env,expectedRole:'svx_private_executor',connect:f.connect});await assert.rejects(run(()=>{throw new Error('failed')}),/failed/);assert.equal(f.commands.at(-1)[0],'ROLLBACK')});
