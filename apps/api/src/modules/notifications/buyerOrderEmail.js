"use strict";
const {brandedEmail,escapeHtml}=require('./storvexEmailDesign');
const copy=Object.freeze({
 REOPENED:['Order reopened','The store has reopened your order. It is awaiting confirmation.'],
 REQUESTED:['Order received','Your order has been sent to the store.'],
 CONFIRMED:['Order confirmed','The store has accepted your order.'],
 PREPARING:['Your order is being prepared','The store is preparing your order.'],
 READY_FOR_PICKUP:['Ready for pickup','Your order is ready to collect from the store.'],
 OUT_FOR_DELIVERY:['Out for delivery','Your order is on its way.'],
 COMPLETED:['Your order is complete','The store has marked your order as completed.'],
 CANCELLED:['Order cancelled','Your order has been cancelled.'],
 REJECTED:['Order not accepted','The store has not accepted your order.'],
 DELIVERY_FAILED:['Delivery needs attention','The store reported a delivery issue. Check your order for details.']
});
function buildBuyerOrderEmail({status,orderNumber,store,buyerName,orderId}) {
 if(!Object.hasOwn(copy,status)||!orderNumber)throw Error('Invalid order email');
 const [heading,detail]=copy[status]; const name=store||'Your store';
 const url='https://www.storvex.rw/marketplace/account'+(typeof orderId==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(orderId)?'?order='+encodeURIComponent(orderId):'');
 const action=url.includes('?order=')?'View order':'View my orders';
 const e=escapeHtml;
 const bodyHtml=`<p style="font-size:15px;line-height:1.6;color:#444">${e(buyerName ? `Hi ${buyerName},` : 'Hello,')}</p><p style="font-size:15px;line-height:1.6;color:#444">${e(detail)}</p><table role="presentation" width="100%" cellpadding="12" cellspacing="0" style="background:#f6f6f6;border:1px solid #e6e6e6;border-radius:8px;color:#171717;font-size:14px"><tr><td>Order number<br><strong>${e(orderNumber)}</strong></td></tr><tr><td>Store<br><strong>${e(name)}</strong></td></tr><tr><td>Order status<br><strong>${e(heading)}</strong></td></tr></table><table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin-top:24px"><tr><td align="center" bgcolor="#FF5961" style="border-radius:8px"><a href="${url}" style="display:block;padding:14px;color:#171717;font-weight:bold;text-decoration:none">${action}</a></td></tr></table><p style="font-size:13px;line-height:1.6;color:#555">Need help? Open your order in your STORVEX account. You can manage optional order updates in Account settings.</p>`;
 return {subject:`${heading} — ${orderNumber}`,text:`${heading}\n${detail}\nOrder: ${orderNumber}\nStore: ${name}\n${action}: ${url}\nManage optional order updates in Account settings.`,html:brandedEmail({preview:heading,eyebrow:'Order update',heading,bodyHtml,footer:'STORVEX — Operated by RURAXIS LTD.'}).replace('STORVEX | Run your retail business smarter','')};
}
module.exports={buildBuyerOrderEmail};
