"use client";

import {useEffect,useState} from "react";
import {
 CheckCircle2,Clock,AlertCircle,LoaderCircle
} from "lucide-react";
import {
 marketplaceCustomerRequest
} from "../../../../services/marketplaceCustomerAuth";
import styles from "./page.module.css";

export default function AutomaticPaymentVerification(){

 const [state,setState]=useState("LOADING");
 const [result,setResult]=useState(null);
 const [retry,setRetry]=useState(0);
 const [diagnostic,setDiagnostic]=useState("");
 const [orderView,setOrderView]=useState({state:"CLOSED",order:null});

 async function viewMyOrder(){
  if(state!=="PAID" || !result?.orderId)return;
  setOrderView({state:"LOADING",order:null});
  try{
   const response=await marketplaceCustomerRequest("/marketplace/customer/orders");
   const orders=Array.isArray(response?.orders)?response.orders:[];
   const matches=orders.filter(order=>order?.id===result.orderId);
   if(matches.length!==1)throw new Error("ORDER_NOT_AVAILABLE");
   setOrderView({state:"READY",order:matches[0]});
  }catch{
   setOrderView({state:"UNAVAILABLE",order:null});
  }
 }

 useEffect(()=>{

  let active=true;
  const q=new URLSearchParams(window.location.search);
  const reference=q.get("tx_ref");
  const transactionId=q.get("transaction_id");

  if(
   process.env.NEXT_PUBLIC_STORVEX_M6_PURCHASE_TEST!=="true" ||
   !["localhost","127.0.0.1"].includes(window.location.hostname) ||
   window.location.port!=="3001"
  ){
   setState("UNAVAILABLE");
   return;
  }

  if(
   !/^svx_test_[a-f0-9]{56}$/.test(reference||"") ||
   !/^[1-9][0-9]{0,14}$/.test(transactionId||"")
  ){
   setState("UNCONFIRMED");
   return;
  }

  setState("LOADING");

  marketplaceCustomerRequest(
   "/marketplace/customer/payments/test-return",
   {method:"POST",body:{reference,transactionId}}
  ).then(data=>{

   if(!active)return;

   setResult(data);

   if (
    data?.state === "PAID" && data.source === "COMMITTED_DATABASE" &&
    data.providerVerified === true && data.paymentRecorded === true &&
    data.financialPostingPerformed === false && data.orderStatus === "CONFIRMED" &&
    data.currency === "RWF" && /^[1-9][0-9]*$/.test(String(data.amount)) &&
    typeof data.orderNumber === "string" && data.orderNumber
   ) {
    setState("PAID");
   } else if(
    data?.state==="VERIFIED" &&
    data.providerVerified===true &&
    data.paymentRecorded===false &&
    data.financialPostingPerformed===false
   ){
    setState("VERIFIED");
   }else{
    setState(
     ["PENDING","FAILED","CANCELLED"].includes(data?.state)
      ?data.state:"UNCONFIRMED"
    );
   }

  }).catch(error=>{
   if(!active)return;

   const safe=value=>{
    const v=String(value||"");
    return /^[A-Za-z0-9_.-]{1,100}$/.test(v)
     ?v:"UNKNOWN";
   };

   const status=Number(
    error?.status ||
    error?.statusCode ||
    error?.response?.status ||
    0
   );

   const code=safe(
    error?.code ||
    error?.data?.code ||
    error?.response?.data?.code
   );

   const name=safe(error?.name);

   setDiagnostic(
    "HTTP: "+(status||"UNKNOWN")+
    " / Code: "+code+
    " / Error: "+name
   );

   setState("UNAVAILABLE");
  });

  return ()=>{active=false;};

 },[retry]);

 const loading=state==="LOADING";
 const paid=state==="PAID";
 const verified=state==="VERIFIED";

 const Icon=loading?LoaderCircle:
  (paid||verified)?CheckCircle2:
  state==="PENDING"?Clock:AlertCircle;

 const heading={
  LOADING:"Verifying your payment",
  PAID:"Payment successful",
  VERIFIED:"Payment verified",
  PENDING:"Payment pending",
  FAILED:"Payment unsuccessful",
  CANCELLED:"Payment cancelled",
  UNCONFIRMED:"Payment not confirmed",
  UNAVAILABLE:"Unable to verify your payment"
 }[state];

 return (
  <div aria-live="polite" aria-busy={loading}>
   <div className={styles.icon} aria-hidden="true">
    <Icon size={32} strokeWidth={1.8}/>
   </div>
   <h1>{heading}</h1>
   {diagnostic && state==="UNAVAILABLE" && (
    <div role="status" style={{
     padding:12,
     margin:"12px 0",
     border:"1px solid currentColor",
     borderRadius:8,
     fontSize:13,
     overflowWrap:"anywhere"
    }}>
     {diagnostic}
    </div>
   )}


   {loading?(
    <>
     <p className={styles.description}>Checking your payment securely.</p>
     <div aria-hidden="true" style={{display:"grid",gap:10,margin:"16px 0"}}>
      {["45%","100%","75%"].map((width,index)=>(
       <span key={index} style={{width,height:index===0?28:16,borderRadius:6,background:"currentColor",opacity:0.10}} />
      ))}
     </div>
    </>
   ):paid?(
    <>
     <p style={{fontSize:"clamp(22px,4vw,28px)",fontWeight:700,margin:"16px 0"}}>
      {new Intl.NumberFormat("en-RW").format(BigInt(result.amount))} {result.currency}
     </p>
     <div className={styles.notice}>
      <p>Order: {result.orderNumber}</p>
      <p>Store: {result.seller}</p>
      <p>Payment: Paid</p>
      <p>Order: Confirmed</p>
      <p>Your payment has been recorded and your order is confirmed.</p>
     </div>
     <button type="button" className={styles.button} onClick={viewMyOrder}
      disabled={orderView.state==="LOADING"} aria-expanded={orderView.state!=="CLOSED"}
      aria-controls="committed-order-details">View my order</button>
     {orderView.state!=="CLOSED" && <section id="committed-order-details" className={styles.notice} aria-live="polite" aria-busy={orderView.state==="LOADING"}>
      {orderView.state==="LOADING" ? <p>Loading your order…</p> : orderView.state==="UNAVAILABLE" ?
       <p>Your order details are temporarily unavailable. Your recorded payment remains confirmed. You can try View my order again.</p> : <>
        <h2 style={{fontSize:16,margin:"0 0 10px"}}>Your order</h2>
        <p>Order: {result.orderNumber}</p>
        <p>Store: {result.seller}</p>
        <p>Fulfilment: {result.fulfilment==="PICKUP"?"Store pickup":result.fulfilment==="DELIVERY"?"Delivery":"See store for fulfilment"}</p>
        {typeof orderView.order.statusLabel==="string" && <p>Order status: {orderView.order.statusLabel}</p>}
        {Array.isArray(orderView.order.items) && orderView.order.items.length>0 && <ul style={{paddingInlineStart:20}}>
         {orderView.order.items.map((item,index)=><li key={index}>{typeof item?.name==="string"?item.name:"Product"}{typeof item?.quantity==="number"?` × ${item.quantity}`:""}</li>)}
        </ul>}
       </>}
     </section>}

    </>
   ):verified?(
    <>
     <p style={{
      fontSize:"clamp(22px,4vw,28px)",
      fontWeight:700,
      margin:"18px 0"
     }}>
      {result.currency}{" "}
      {new Intl.NumberFormat("en-RW").format(Number(result.amount))}
     </p>
     <div className={styles.notice}>
      <p>Store: {result.seller}</p>
      <p>Payment method: {result.paymentMethod}</p>
      <p>Flutterwave has verified your TEST payment.</p>
      <p>Order payment recording is awaiting completion.</p>
     </div>
     <button type="button" className={styles.button} onClick={()=>setRetry(v=>v+1)}>Check payment again</button>
    </>
   ):(
    <>
     <p className={styles.description}>
      {state==="UNAVAILABLE"
       ?"Sign in with the original customer account and check again."
       :"Your payment has not been confirmed as successful."}
     </p>
     <button
      type="button"
      className={styles.button}
      onClick={()=>setRetry(v=>v+1)}
     >
      Check payment again
     </button>
    </>
   )}
   {!paid && <p className={styles.footnote}>
    Do not make another payment while verification or order recording is pending.
   </p>}
  </div>
 );
}
