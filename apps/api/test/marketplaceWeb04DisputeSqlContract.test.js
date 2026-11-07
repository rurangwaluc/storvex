"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const sql=fs.readFileSync("apps/api/prisma/review-proposals/marketplace-web04-dispute-progress-review.sql","utf8");
test("dispute schema is review-only, RLS forced, and never public readable",()=>{
  assert.match(sql,/REVIEW PROPOSAL ONLY/);
  assert.match(sql,/FORCE ROW LEVEL SECURITY/);
  assert.match(sql,/REVOKE ALL ON public\."MarketplaceDisputeCase" FROM PUBLIC/);
});
test("protected reader uses secure search path and revokes PUBLIC execution",()=>{
  assert.match(sql,/SECURITY DEFINER/);
  assert.match(sql,/SET search_path = pg_catalog, pg_temp/);
  assert.match(sql,/REVOKE ALL ON FUNCTION .* FROM PUBLIC/);
});
test("reader ties dispute tenant and request to server-resolved tracking order",()=>{
  assert.match(sql,/r\."trackingToken"=p_token/);
  assert.match(sql,/d\."tenantId"=v_order\."tenantId" AND d\."requestId"=v_order\.id/);
  assert.match(sql,/IF v_count<>1 THEN RETURN 'UNAVAILABLE'/);
});

const crossTenant = /FOREIGN KEY \(\"requestId\", \"tenantId\"\)\s*REFERENCES public\.\"MarketplaceRequest\"\(id, \"tenantId\"\)/;
test("dispute-to-order foreign key prevents cross-tenant case misbinding", () => {
  assert.match(sql, crossTenant);
});
