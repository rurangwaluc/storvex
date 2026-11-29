"use strict";
/* WEB-05 internal, unmounted runtime composition. No scheduled execution,
 * no implicit secret or DB loading. Defaults to OFF. */
const {createWeb05FixedProviderTransport}=require('./marketplaceWeb05FixedProviderTransport');
function createWeb05VerificationRuntime(options={}) {
  const {enabled=false}=options;
  // Require an exact boolean; do not coerce environment strings like "false".
  if(enabled!==true) return Object.freeze({
    async runOnce(){throw new Error('WEB05_RUNTIME_DISABLED');}
  });
  const {db,secretKey,fetchImpl}=options;
  if(typeof db?.$transaction!=='function' ||
     typeof secretKey!=='string' || !/^FLWSECK_[A-Za-z0-9_-]{12,}$/.test(secretKey) ||
     typeof fetchImpl!=='function') throw new Error('WEB05_RUNTIME_DEPENDENCIES_REQUIRED');
  const {createWeb05VerificationExecutor}=require('./marketplaceWeb05VerificationExecutor');
  const transport=createWeb05FixedProviderTransport({enabled:true,fetchImpl});
  const executor=createWeb05VerificationExecutor({enabled:true,db,transport,secretKey});
  return Object.freeze({runOnce:()=>executor.runOnce()});
}
module.exports=Object.freeze({createWeb05VerificationRuntime});
