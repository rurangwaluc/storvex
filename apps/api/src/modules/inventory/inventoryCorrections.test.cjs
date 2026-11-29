"use strict";

const test=require("node:test");
const assert=require("node:assert/strict");
const service=require("./inventoryCorrections.cjs");

const scope={
  tenantId:"tenant-test",
  branchId:"branch-test"
};

const owner={
  tenantId:scope.tenantId,
  userId:"owner-test",
  role:"OWNER",
  isOwner:true,
  allowedBranchIds:[scope.branchId]
};

const staff={
  ...owner,
  userId:"staff-test",
  role:"STOREKEEPER",
  isOwner:false,
  canRequest:true
};

const sample={
  kind:"STOCK_QUANTITY",
  productId:"product-test",
  requestedValue:"8",
  reason:"PHYSICAL_COUNT",
  explanation:"Verified physical count"
};

test("valid count correction is normalized",()=>{
  assert.equal(
    service.validate(sample).requestedValue,
    "8.000000"
  );
});

test("fractional stock quantity is rejected",()=>{
  assert.throws(()=>service.validate({
    ...sample,requestedValue:"8.5"
  }),/INVALID_CORRECTION_QUANTITY/);
});

test("negative value is rejected",()=>{
  assert.throws(()=>service.validate({
    ...sample,requestedValue:"-1"
  }),/INVALID_CORRECTION_VALUE/);
});

test("missing explanation is rejected",()=>{
  assert.throws(()=>service.validate({
    ...sample,explanation:""
  }),/INVALID_CORRECTION_TEXT/);
});

test("unknown reason is rejected",()=>{
  assert.throws(()=>service.validate({
    ...sample,reason:"UNKNOWN"
  }),/INVALID_CORRECTION_REASON/);
});

test("authorized staff may submit stock correction",()=>{
  assert.doesNotThrow(()=>service.authorize(
    staff,scope,"STOCK_QUANTITY"
  ));
});

test("staff cannot approve",()=>{
  assert.throws(()=>service.authorize(
    staff,scope,null,true
  ),/CORRECTION_OWNER_REQUIRED/);
});

test("staff cannot request confidential purchase cost",()=>{
  assert.throws(()=>service.authorize(
    staff,scope,"PURCHASE_COST"
  ),/CORRECTION_OWNER_REQUIRED/);
});

test("cross tenant request is denied",()=>{
  assert.throws(()=>service.authorize(
    {...owner,tenantId:"foreign"},
    scope,"STOCK_QUANTITY"
  ),/CORRECTION_FORBIDDEN/);
});

test("cross branch request is denied",()=>{
  assert.throws(()=>service.authorize(
    {...owner,allowedBranchIds:["foreign"]},
    scope,"STOCK_QUANTITY"
  ),/CORRECTION_BRANCH_FORBIDDEN/);
});

test("owner authority must be explicit",()=>{
  assert.throws(()=>service.authorize(
    {...owner,isOwner:false},
    scope,null,true
  ),/CORRECTION_OWNER_REQUIRED/);
});

test("owner may approve a scoped request",()=>{
  assert.doesNotThrow(()=>service.authorize(
    owner,scope,null,true
  ));
});

test("purchase cost needs evidence",()=>{
  assert.throws(()=>service.validate({
    ...sample,
    kind:"PURCHASE_COST",
    requestedValue:"30000"
  }),/CORRECTION_EVIDENCE_REQUIRED/);
});

test("exact six-place normalization",()=>{
  assert.equal(
    service.fixed("30000.123456"),
    "30000.123456"
  );
});

test("excess precision is rejected",()=>{
  assert.throws(
    ()=>service.fixed("1.1234567"),
    /INVALID_CORRECTION_VALUE/
  );
});
