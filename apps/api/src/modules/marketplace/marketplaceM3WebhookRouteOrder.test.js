'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const root=path.resolve(__dirname,'../..');
const app=fs.readFileSync(path.join(root,'app.js'),'utf8');
const publicRoutes=fs.readFileSync(path.join(__dirname,'marketplace.public.routes.js'),'utf8');
const router=fs.readFileSync(path.join(__dirname,'marketplaceM3WebhookRouter.js'),'utf8');
test('raw webhook route is installed before global JSON parser',()=>{
 const mount=app.indexOf('require("./modules/marketplace/marketplaceM3WebhookRouter").createRouter()');
 const json=app.indexOf('app.use(express.json());');
 assert.ok(mount>=0&&json>mount);
});
test('no duplicate webhook route after JSON middleware',()=>{
 assert.doesNotMatch(publicRoutes,/router\.use\("\/payments",\s*require\("\.\/marketplaceM3WebhookRouter"/);
});
test('disabled by default unless private server injects committed attempt loader and queue host',()=>{
 assert.match(router,/req\.app\?\.locals\?\.storvexM3WebhookHost/);
 assert.match(router,/createM3SignedWebhookHttp/);
 assert.doesNotMatch(router,/createWeb05TrustedTaskProducer|\$executeRaw|\$queryRaw/);
});
