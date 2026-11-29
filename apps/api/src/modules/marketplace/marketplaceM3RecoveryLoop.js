'use strict';
/**
 * Bounded private WEB-05 recovery loop. The injected processOnce owns the
 * restricted queue lease, provider requery and custody commit. This loop has no
 * HTTP surface, accepts no job identity, and never authorizes posting/payout.
 */
function fail(code){throw Object.assign(new Error(code),{code});}
function createM3RecoveryLoop({enabled=false,env=process.env,processOnce,
  intervalMs=5000,setTimer=setTimeout,clearTimer=clearTimeout,onError=()=>{}}={}){
 if(enabled!==true || env.NODE_ENV!=='development' ||
    env.STORVEX_MARKETPLACE_FLW_SANDBOX!=='true' ||
    env.FLUTTERWAVE_LIVE_ENABLED==='true' ||
    env.STORVEX_M3_RECOVERY_ENABLED!=='true' ||
    env.STORVEX_PRIVATE_VERIFIED_POSTING_ENABLED==='true')
   fail('SVX_M3_RECOVERY_LOOP_DISABLED');
 if(typeof processOnce!=='function'||typeof setTimer!=='function'||
    typeof clearTimer!=='function'||typeof onError!=='function'||
    !Number.isSafeInteger(intervalMs)||intervalMs<1000||intervalMs>60000)
   fail('SVX_M3_RECOVERY_LOOP_DEPENDENCIES');
 let timer=null,stopped=true,running=false;
 const schedule=()=>{
   if(stopped)return;
   timer=setTimer(tick,intervalMs);
   if(typeof timer?.unref==='function')timer.unref();
 };
 const tick=async()=>{
   timer=null;
   if(stopped||running)return schedule();
   running=true;
   try{
     const result=await processOnce();
     if(!result||typeof result.processed!=='boolean'||
        result.financialReleaseAuthorized!==false)
       fail('SVX_M3_RECOVERY_LOOP_UNTRUSTED_RESULT');
   }catch(error){onError(error);}
   finally{running=false;schedule();}
 };
 return Object.freeze({
  start(){if(!stopped)return;stopped=false;schedule();},
  async stop(){stopped=true;if(timer!==null){clearTimer(timer);timer=null;}
    while(running)await new Promise(resolve=>setTimeout(resolve,10));}
 });
}
module.exports=Object.freeze({createM3RecoveryLoop});
