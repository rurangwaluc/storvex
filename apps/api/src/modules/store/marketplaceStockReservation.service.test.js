"use strict";
const test = require('node:test');
const assert = require('node:assert/strict');
const { reserveMarketplaceStockInTransaction: reserve } = require('./marketplaceStockReservation.service');
const fs = require('node:fs');
const vm = require('node:vm');
const src = fs.readFileSync(require.resolve('./marketplaceRequests.controller'), 'utf8');
const allocator = src.slice(src.indexOf('function buildInventoryAllocations('), src.indexOf('async function lockRequest('));
const err = (message,status,code,details)=>Object.assign(new Error(message),{status,code,details});
const allocate = vm.runInNewContext(allocator+'\nbuildInventoryAllocations', {createBusinessError:err});
function fixture({available=5,failWrite=false,items=[{id:'line',productId:'p',quantity:2,productTitleSnapshot:'Product'}]}={}) {
  const writes=[], rows=[]; let locks=0;
  const tx={ $queryRaw:async query=>{writes.push(query);return failWrite?[]:[{id:'inventory'}];}, marketplaceRequestReservation:{createMany:async({data})=>{rows.push(...data);}} };
  const input={tx,tenantId:'tenant',requestId:'order',current:{items},fulfilmentBranch:{id:'branch',name:'Main'},
    lockProductInventory:async(_tx,tenant,product,branch)=>{locks++;assert.equal(_tx,tx);assert.equal(tenant,'tenant');assert.equal(branch,'branch');return [{id:'inventory-'+product,branchId:branch,productId:product,qtyOnHand:available,qtyReserved:0}];},
    buildInventoryAllocations:allocate,createBusinessError:err,Prisma:{sql:(strings,...values)=>({text:strings.join('?'),values})}};
  return {input,writes,rows,locks:()=>locks};
}
test('same tenant, order, branch and line identity retained; atomic ceiling present',async()=>{
  const f=fixture();await reserve(f.input);assert.equal(f.locks(),1);assert.equal(f.writes.length,1);
  assert.match(f.writes[0].text,/"qtyOnHand" - "qtyReserved" >=/);
  assert.deepEqual(f.writes[0].values,[2,'inventory-p','tenant','branch','p',2]);
  assert.deepEqual(f.rows,[{tenantId:'tenant',requestId:'order',requestItemId:'line',productId:'p',branchId:'branch',quantity:2}]);
});
test('insufficient stock rejects before any write',async()=>{const f=fixture({available:1});await assert.rejects(reserve(f.input),{code:'MARKETPLACE_REQUEST_INSUFFICIENT_STOCK'});assert.equal(f.writes.length,0);assert.equal(f.rows.length,0);});
test('atomic update failure prevents reservation rows',async()=>{const f=fixture({failWrite:true});await assert.rejects(reserve(f.input),{code:'MARKETPLACE_REQUEST_INSUFFICIENT_STOCK'});assert.equal(f.rows.length,0);});
test('later unavailable line rejects before any inventory write',async()=>{const f=fixture({items:[{id:'a',productId:'p',quantity:1},{id:'b',productId:'q',quantity:6}]});await assert.rejects(reserve(f.input),{code:'MARKETPLACE_REQUEST_INSUFFICIENT_STOCK'});assert.equal(f.locks(),2);assert.equal(f.writes.length,0);});
test('invalid quantity is rejected by existing allocator',async()=>{const f=fixture({items:[{id:'a',productId:'p',quantity:0}]});await assert.rejects(reserve(f.input),{code:'MARKETPLACE_REQUEST_QUANTITY_INVALID'});assert.equal(f.writes.length,0);});
