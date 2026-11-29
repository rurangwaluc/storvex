'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

// Extract and execute the real controller functions with in-memory dependencies.
// This cannot connect to PostgreSQL, call the network, or publish anything.
const source = fs.readFileSync(path.join(__dirname,'../src/modules/inventory/inventory.controller.js'),'utf8');
function extract(name) {
  const re = new RegExp(`(?:async\\s+)?function\\s+${name}\\s*\\(`,'g');
  const m = re.exec(source);
  assert.ok(m, `Missing controller function ${name}`);
  const bodyMatch = /\)\s*\{/.exec(source.slice(m.index));
  assert.ok(bodyMatch, `Missing body for ${name}`);
  const open = m.index + bodyMatch.index + bodyMatch[0].lastIndexOf('{');
  assert.ok(open >= 0);
  let depth=0, quote=null, escaped=false, lineComment=false, blockComment=false;
  for(let i=open;i<source.length;i++){
    const c=source[i], n=source[i+1];
    if(lineComment){if(c==='\n')lineComment=false;continue;}
    if(blockComment){if(c==='*'&&n==='/'){blockComment=false;i++;}continue;}
    if(quote){if(escaped){escaped=false;continue;}if(c==='\\'){escaped=true;continue;}if(c===quote)quote=null;continue;}
    if(c==='/'&&n==='/'){lineComment=true;i++;continue;}
    if(c==='/'&&n==='*'){blockComment=true;i++;continue;}
    if(c==='"'||c==="'"||c==='`'){quote=c;continue;}
    if(c==='{')depth++;
    if(c==='}' && --depth===0) return source.slice(m.index,i+1);
  }
  throw Error(`Unclosed function: ${name}`);
}
function harness({tenant='electronics', found=true, images=0}={}) {
  const calls={find:[],update:[],image:[],tenants:[],transactions:0};
  const product={id:'product-a',name:'Test item',isActive:true,sellPrice:1000,marketplaceStatus:'DRAFT',marketplaceTitle:'Test item',marketplaceDescription:'Description',marketplacePrice:1200,marketplaceSubcategory:'electronics-accessories',marketplaceSalePrice:null,marketplaceSaleStartsAt:null,marketplaceSaleEndsAt:null};
  const prisma={
    tenant:{findUnique:async arg=>{calls.tenants.push(arg);return {shopType:tenant};}},
    product:{findFirst:async arg=>{calls.find.push(arg);return found?{...product}:null;},update:async arg=>{calls.update.push(arg);return {...product,...arg.data};}},
    productImage:{count:async arg=>{calls.image.push(arg);return images;}},
    $transaction:async fn=>{calls.transactions++;return fn(prisma);},
  };
  const ctx={prisma,console,INVENTORY_AUDIT_ACTIONS:{PRODUCT_UPDATED:'PRODUCT_UPDATED'},
    normalizeBusinessCategory:value=>({ELECTRONICS:'ELECTRONICS',HARDWARE:'HARDWARE'})[String(value||'').toUpperCase()]||null,
    normalizeListingInput:()=>({marketplaceTitle:'Test item',marketplaceDescription:'Description',marketplacePrice:1200,marketplaceCategory:'electronics',marketplaceCategoryPath:{categorySlug:'electronics'},marketplaceSubcategory:'electronics-accessories',marketplaceSalePrice:null,marketplaceSaleStartsAt:null,marketplaceSaleEndsAt:null,marketplaceAttributes:{}}),
    resolveMarketplaceListingSlug:()=> 'test-item',
    productSelect:()=>({id:true}),
    writeAuditLog:async()=>{},
    invalidatePublicProductsCache:async()=>{},
    isMarketplaceSlugUniqueConflict:()=>false,
  };
  const names=['getTenantId','getUserId','cleanString','getActiveBranchId','requireMarketplaceListingOwner','getTenantBusinessCategory','ensureProductForTenant','listingValidationErrors','updateProductListingDraft','publishProductListing','unpublishProductListing'];
  vm.createContext(ctx);
  vm.runInContext(names.map(extract).join('\n\n'),ctx,{timeout:1000,filename:'actual-inventory-controller-functions.js'});
  function request(role='OWNER',tenantId='tenant-a',body={}){return {user:{role,tenantId,userId:'actor-a'},body,params:{id:'product-a'}};}
  function response(){return {statusCode:200,body:undefined,status(v){this.statusCode=v;return this;},json(v){this.body=v;return this;}};}
  return {ctx,calls,request,response};
}
const actions=['updateProductListingDraft','publishProductListing','unpublishProductListing'];
for(const action of actions){
  for(const role of ['MANAGER','CASHIER','SELLER','ADMIN','PLATFORM_ADMIN',null]){
    test(`${action}: ${role||'missing role'} denied even with empty body`, async()=>{
      const h=harness(), r=h.response();
      await h.ctx[action](h.request(role),r);
      assert.equal(r.statusCode,403);
      assert.equal(r.body?.code,'OWNER_REQUIRED_FOR_MARKETPLACE_LISTING');
      assert.equal(h.calls.find.length,0);
      assert.equal(h.calls.transactions,0);
    });
  }
  test(`${action}: unauthenticated tenant denied`,async()=>{
    const h=harness(),r=h.response(); await h.ctx[action](h.request('OWNER',null),r);
    assert.equal(r.statusCode,401);assert.equal(h.calls.transactions,0);
  });
  test(`${action}: cross-tenant product inaccessible`,async()=>{
    const h=harness({found:false}),r=h.response(); await h.ctx[action](h.request(),r);
    assert.equal(r.statusCode,404);
    assert.equal(h.calls.find.length,1);
    assert.equal(h.calls.find[0].where.tenantId,'tenant-a');
    assert.equal(h.calls.transactions,0);
  });
}
for(const action of actions.slice(0,2)){
  test(`${action}: unsupported onboarding category denied`,async()=>{
    const h=harness({tenant:null}),r=h.response(); await h.ctx[action](h.request(),r);
    assert.equal(r.statusCode,409);
    assert.equal(r.body?.code,'MARKETPLACE_BUSINESS_CATEGORY_REQUIRED');
    assert.equal(h.calls.transactions,0);
  });
}
test('publish: zero approved images blocks publication before transaction',async()=>{
  const h=harness({images:0}),r=h.response(); await h.ctx.publishProductListing(h.request(),r);
  assert.equal(r.statusCode,400);
  assert.equal(r.body?.code,'MARKETPLACE_PUBLISH_BLOCKED');
  assert.equal(h.calls.image.length,1);
  assert.equal(h.calls.image[0].where.isMarketplaceApproved,true);
  assert.equal(h.calls.image[0].where.imageType,'CLEANED');
  assert.equal(h.calls.image[0].where.tenantId,'tenant-a');
  assert.equal(h.calls.transactions,0);
});
test('owner can save draft without publishing',async()=>{
  const h=harness(),r=h.response(); await h.ctx.updateProductListingDraft(h.request(),r);
  assert.equal(r.statusCode,200);
  assert.equal(h.calls.transactions,1);
  assert.equal(h.calls.update[0].data.marketplaceStatus,'DRAFT');
});
test('owner can unpublish own product',async()=>{
  const h=harness(),r=h.response(); await h.ctx.unpublishProductListing(h.request(),r);
  assert.equal(r.statusCode,200);
  assert.equal(h.calls.transactions,1);
  assert.equal(h.calls.update[0].data.marketplaceStatus,'UNPUBLISHED');
});
test('owner can publish only with approved image and valid listing',async()=>{
  const h=harness({images:1}),r=h.response(); await h.ctx.publishProductListing(h.request(),r);
  assert.equal(r.statusCode,200);
  assert.equal(h.calls.transactions,1);
  assert.equal(h.calls.update[0].data.marketplaceStatus,'PUBLISHED');
});
