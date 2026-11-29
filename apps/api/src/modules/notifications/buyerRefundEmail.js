"use strict";
const {brandedEmail,escapeHtml:e}=require('./storvexEmailDesign');
function buildBuyerRefundEmail({orderId,orderNumber,buyerName,amount,currency}) {
 if(!/^[A-Za-z0-9_-]{1,128}$/.test(orderId||'')||typeof orderNumber!=='string'||!orderNumber.trim()||orderNumber.length>150||/[\r\n]/.test(orderNumber))throw Error('INVALID_ORDER');
 if(currency!=='RWF'||typeof amount!=='string'||!/^[1-9][0-9]{0,18}$/.test(amount)||BigInt(amount)>9223372036854775807n)throw Error('INVALID_REFUND_AMOUNT');
 const value=new Intl.NumberFormat('en-RW').format(BigInt(amount))+' RWF';
 const url='https://www.storvex.rw/marketplace/account?order='+encodeURIComponent(orderId);
 const greeting=buyerName?'Hi '+buyerName+',':'Hello,';
 const subject='Refund completed — '+orderNumber;
 const detail='Your payment provider has confirmed completion of a refund for your order. Check your original payment method; the time for funds to appear may vary.';
 const bodyHtml=`<p>${e(greeting)}</p><p>${e(detail)}</p><table role="presentation" width="100%" cellpadding="12" style="background:#f6f6f6;border-radius:8px"><tr><td>Order number</td><td align="right"><strong>${e(orderNumber)}</strong></td></tr><tr><td>Refund amount</td><td align="right"><strong>${e(value)}</strong></td></tr><tr><td>Status</td><td align="right">Completed</td></tr></table><p style="text-align:center;margin:24px 0"><a href="${e(url)}" style="display:block;background:#FF5961;color:#171717;padding:14px;border-radius:8px;text-decoration:none;font-weight:bold">View order</a></p>`;
 return {subject,text:[greeting,detail,'Order: '+orderNumber,'Refund amount: '+value,'View order: '+url].join('\n'),html:brandedEmail({preview:subject,eyebrow:'Refund update',heading:'Your refund is complete',bodyHtml,footer:'STORVEX — Operated by RURAXIS LTD.'}).replace('STORVEX | Run your retail business smarter','')};
}
module.exports={buildBuyerRefundEmail};
