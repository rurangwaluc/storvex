'use strict';
const fs = require('node:fs');
const path = require('node:path');
const BRAND_LOGO = path.join(__dirname, 'assets', 'storvex-header-tricolor.png');
const PDFDocument = require('pdfkit');
const DATE = new Intl.DateTimeFormat('en-GB',{day:'numeric',month:'short',year:'numeric',hour:'2-digit',minute:'2-digit',timeZone:'Africa/Kigali',hourCycle:'h23'});
const val = v => v === undefined || v === null || v === '' ? 'Not provided' : String(v).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g,' ');
const date = v => { if(!v)return 'Not recorded';const d=new Date(v);return Number.isFinite(d.getTime())?DATE.format(d)+' (Kigali time)':'Not recorded'; };
const words = v => v == null || v === '' ? 'Not recorded' : String(v).replace(/_/g,' ').toLowerCase().replace(/^./,x=>x.toUpperCase());
const bool = v => v===true?'Enabled':v===false?'Disabled':'Not recorded';
const amount = (v,c) => v==null?'Not recorded':`${val(c)} ${String(v).replace(/\B(?=(\d{3})+(?!\d))/g,',')}`;
const phone=v=>{const t=String(v??'');const m=t.match(/^\+?250(\d{3})(\d{3})(\d{3})$/);return m?`+250 ${m[1]} ${m[2]} ${m[3]}`:v;};
const present=v=>v!==null&&v!==undefined&&v!=='';
const sorted=(a,key)=>list(a).slice().sort((a,b)=>String(b[key]||'').localeCompare(String(a[key]||'')));
const status=v=>({REQUESTED:'Waiting for store confirmation',READY_FOR_PICKUP:'Ready for pickup'}[v]||words(v));
const payment=v=>({SELLER_APPROVED_OTHER:'Other payment method agreed with the store'}[v]||words(v));

const verified = v => v?`Verified on ${date(v)}`:'Not verified';
const list = x => Array.isArray(x)?x:[];
function device(agent){
 const a=typeof agent==='string'?agent:'';
 const os=/CrOS/i.test(a)?'ChromeOS':/iPad/i.test(a)?'iPadOS':/iPhone|iPod/i.test(a)?'iOS':/Android/i.test(a)?'Android':/Windows/i.test(a)?'Windows':/Macintosh|Mac OS X/i.test(a)?'macOS':/Linux/i.test(a)?'Linux':'';
 const browser=/Edg(?:A|iOS)?\//i.test(a)?'Edge':/OPR\/|Opera/i.test(a)?'Opera':/SamsungBrowser\//i.test(a)?'Samsung Internet':/Firefox\/|FxiOS\//i.test(a)?'Firefox':/Chrome\/|CriOS\//i.test(a)?'Chrome':/Version\/.*Safari\//i.test(a)?'Safari':'';
 return [browser,os].filter(Boolean).join(' on ')||'Device details unavailable';
}
function reportSections(data){
 const p=data.profile||{},pr=data.preferences||{};
 return [
 {title:'Personal information',records:[{fields:[['Full name',p.name],['Email address',p.email],['Email verification',verified(p.emailVerifiedAt)],['Phone number',phone(p.phone)],['Phone verification',verified(p.phoneVerifiedAt)],['Country',p.countryCode==='RW'?'Rwanda':p.countryCode],['Account created',date(p.createdAt)],['Profile updated',date(p.updatedAt)]]}]},
 {title:'Order history',note:'Order totals and selected payment methods are order records, not proof of payment or settlement.',records:sorted(data.orders,'submittedAt').map(o=>({title:`Order ${val(o.requestNumber)}`,fields:[['Store / date',`${val(o.sellerNameSnapshot)} / ${date(o.submittedAt)}`],['Status / collection',`${status(o.status)} / ${o.fulfilmentMethod==='PICKUP'?'Store pickup':words(o.fulfilmentMethod)}`],['Payment method',payment(o.paymentMethod)],['Order contact', [o.customerName,phone(o.customerPhone),o.customerEmail].map(val).join(' / ')],...([["Delivery address",o.deliveryAddress],["Delivery area",o.deliveryArea],["Locality",o.deliveryLocality],["District",o.deliveryDistrict],["Sector",o.deliverySector]].some(([,v])=>present(v))?[["Delivery address / area / locality / district / sector",[o.deliveryAddress,o.deliveryArea,o.deliveryLocality,o.deliveryDistrict,o.deliverySector].map(val).join(' / ')]]:[['Delivery details',o.fulfilmentMethod==='PICKUP'?'No delivery details recorded (store pickup)':'Not provided']]),...(present(o.customerNote)?[['Order note',o.customerNote]]:[]),['Subtotal / delivery',`${amount(o.subtotal,o.currency)} / ${amount(o.deliveryFee,o.currency)}`],['Order total',amount(o.total,o.currency)]],items:list(o.items).map((i,n)=>({title:`${n+1}. ${val(i.productTitleSnapshot)}`,fields:[['Quantity / unit price / total',`${val(i.quantity)} / ${amount(i.unitPrice,o.currency)} / ${amount(i.lineTotal,o.currency)}`]]}))}))},
 {title:'Reviews',records:list(data.reviews).map((r,i)=>({title:`Review ${i+1}`,fields:[['Rating',r.rating==null?'Not recorded':`${r.rating} / 5`],['Review',r.body],['Status',words(r.status)],['Created',date(r.createdAt)],['Updated',date(r.updatedAt)]]}))},
 {title:'Comments',records:list(data.comments).map((r,i)=>({title:`Comment ${i+1}`,fields:[['Comment',r.body],['Status',words(r.status)],['Created',date(r.createdAt)],['Updated',date(r.updatedAt)]]}))},
 {title:'Notification preferences',records:[{fields:[['Optional order status updates',bool(pr.orderUpdates)],['Offers and promotions',bool(pr.offers)],['Last preference update',date(pr.updatedAt)]]}]},
 {title:'Account session history',note:'Browser and operating-system labels are inferred from recorded metadata. They are not proof of a distinct physical device.',records:sorted(data.sessions,'createdAt').map((s,i)=>({title:`Session ${i+1}`,fields:[['Browser and operating system',device(s.userAgent)],['Signed in',date(s.createdAt)],['Last recorded activity',date(s.lastSeenAt)],['Session expiration',date(s.expiresAt)],['Session status',s.isRevoked===true?'Signed out':s.isRevoked===false?'Not signed out':'Not recorded']]}))},
 {title:'Privacy request history',records:list(data.privacyRequests).map((r,i)=>({title:`Request ${i+1}`,fields:[['Request type',r.kind==='EXPORT'?'Data export':r.kind==='DELETE'?'Account deletion':words(r.kind)],['Status',words(r.status)],['Submitted',date(r.createdAt)]]}))}
 ];
}
function fonts(){
 const regular=process.env.STORVEX_EXPORT_FONT;
 const bold=process.env.STORVEX_EXPORT_BOLD_FONT;
 const candidates=regular?[[regular,bold||regular]]:[['/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf','/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf'],['/usr/share/fonts/truetype/liberation2/LiberationSans-Regular.ttf','/usr/share/fonts/truetype/liberation2/LiberationSans-Bold.ttf'],['/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf','/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf']];
 const match=candidates.find(pair=>pair.every(p=>fs.existsSync(p)&&fs.statSync(p).isFile()));
 if(!match)throw new Error('PDF export fonts unavailable; install an approved Unicode font or configure STORVEX_EXPORT_FONT.');
 return match;
}
async function createPersonalDataPdf(data){
 const [regular,bold]=fonts();
 const doc=new PDFDocument({size:'A4',margins:{top:74,bottom:60,left:48,right:48},bufferPages:true,info:{Title:'STORVEX — Personal data export',Author:'STORVEX',Subject:'Private buyer account data'}});
 const chunks=[];
 const result=new Promise((resolve,reject)=>{doc.on('data',c=>chunks.push(c));doc.once('error',reject);doc.once('end',()=>resolve(Buffer.concat(chunks)));});
 // Avoid an unhandled rejection if synchronous drawing fails before awaiting the stream.
 result.catch(()=>{});
 try{
 doc.registerFont('Body',regular);doc.registerFont('Bold',bold);
 const left=48,width=doc.page.width-96;
 const colors={ink:'#171717',muted:'#616161',line:'#E1E1E1',coral:'#C9313D',blue:'#087ED8'};
 // Represent characters absent from the configured font explicitly instead of silently dropping them.
 function supported(s){const font=doc._font?.font;return Array.from(val(s),ch=>font&&typeof font.hasGlyphForCodePoint==='function'&&!/[\r\n\t]/.test(ch)&&!font.hasGlyphForCodePoint(ch.codePointAt(0))?`[U+${ch.codePointAt(0).toString(16).toUpperCase()}]`:ch).join('');}
 function text(s,opts={}){doc.font(opts.bold?'Bold':'Body').fontSize(opts.size||10).fillColor(opts.color||colors.ink);doc.text(supported(s),opts.x??left,doc.y,{width:opts.width??width,lineGap:2,...opts.text});}
 function header(){
  const logo=doc.openImage(BRAND_LOGO);
  const scale=Math.min(142/logo.width,29/logo.height);
  const h=logo.height*scale;
  doc.image(logo,left,23+(29-h)/2,{width:logo.width*scale,height:h});
  doc.font('Body').fontSize(9).fillColor(colors.muted);
  const label='PRIVATE & CONFIDENTIAL';
  doc.text(label,left+width-doc.widthOfString(label),35,{lineBreak:false});
  doc.moveTo(left,57).lineTo(left+width,57).lineWidth(.8).strokeColor('#FF5961').stroke();
 }
 function space(h){if(doc.y+h>doc.page.height-doc.page.margins.bottom)doc.addPage();}
 function divider(){space(10);doc.moveTo(left,doc.y+2).lineTo(left+width,doc.y+2).lineWidth(.55).strokeColor(colors.line).stroke();doc.y+=10;}
 function fields(rows){for(const [label,value] of rows){
  const col=150,gap=12,valueWidth=width-col-gap;
  doc.font('Body').fontSize(10);const body=supported(value);const h=doc.heightOfString(body,{width:valueWidth,lineGap:2});
  doc.font('Bold').fontSize(9);const lh=doc.heightOfString(supported(label),{width:col,lineGap:2});
  if(h>100){space(36);text(label,{size:9,bold:true,color:colors.muted});text(val(value),{size:10});doc.y+=7;continue;}
  const rowHeight=Math.max(h,lh)+3;space(rowHeight);const y=doc.y;
  text(label,{size:9,bold:true,color:colors.muted,width:col});doc.y=y;
  text(val(value),{size:10,x:left+col+gap,width:valueWidth});doc.y=y+rowHeight;doc.x=left;
 }}
 text('Your personal information',{size:24,bold:true});doc.moveDown(.35);text(`Prepared ${date(data.generatedAt)}`,{color:colors.muted,size:10});doc.moveDown(.65);text('This document contains the available personal data associated with your STORVEX buyer account. Keep it private.',{size:11});doc.moveDown(.4);text('This report covers your profile, orders linked to this account, reviews, comments, preferences, sign-in history and privacy requests. Saved items stored only on your device are not included. Contact support for other information.',{size:9,color:colors.muted});doc.moveDown(.9);
 text(`Account summary: ${list(data.orders).length} orders / ${list(data.reviews).length} reviews / ${list(data.sessions).length} sign-in records`,{size:11,bold:true});doc.moveDown(.5);
 for(const [n,section] of reportSections(data).entries()){
  space(110);divider();text(`${String(n+1).padStart(2,'0')}  ${section.title}`,{size:15,bold:true,color:colors.coral});doc.moveDown(.45);
  if(section.note){text(section.note,{size:9,color:colors.muted});doc.moveDown(.45);}
  if(!section.records.length){text('No records available in this export.',{color:colors.muted});doc.moveDown(.7);continue;}
  for(const record of section.records){
   // Keep normal-sized order records together; oversized records may span pages.
   doc.font('Body').fontSize(10);
   const estimate=45+record.fields.reduce((sum,[label,value])=>sum+Math.max(doc.heightOfString(supported(value),{width:width-162,lineGap:2}),doc.heightOfString(supported(label),{width:150,lineGap:2}))+4,0)+(record.items||[]).reduce((sum,item)=>sum+30+doc.heightOfString(supported(item.title),{width,lineGap:2})+item.fields.reduce((n,[label,value])=>n+Math.max(doc.heightOfString(supported(value),{width:width-162,lineGap:2}),doc.heightOfString(supported(label),{width:150,lineGap:2}))+4,0),0);
   if(estimate<doc.page.height-doc.page.margins.top-doc.page.margins.bottom-20)space(estimate);else space(65);
   if(record.title){text(record.title,{size:12,bold:true});doc.moveDown(.35);}
   fields(record.fields);
   for(const item of record.items||[]){space(65);text(item.title,{size:11,bold:true});doc.moveDown(.2);fields(item.fields);}
   doc.moveDown(.5);
  }
 }
 const pages=doc.bufferedPageRange();
 for(let i=pages.start;i<pages.start+pages.count;i++){
  doc.switchToPage(i);const y=doc.page.height-38,oldBottom=doc.page.margins.bottom;doc.page.margins.bottom=0;header();
  doc.moveTo(left,y-8).lineTo(left+width,y-8).lineWidth(.5).strokeColor(colors.line).stroke();
  doc.font('Body').fontSize(8).fillColor(colors.muted).text('STORVEX / Operated by RURAXIS LTD / Confidential',left,y,{width,lineBreak:false});
  const pageLabel=`Page ${i-pages.start+1} of ${pages.count}`;doc.text(pageLabel,left+width-doc.widthOfString(pageLabel),y,{lineBreak:false});doc.page.margins.bottom=oldBottom;
 }
 doc.end();return await result;
 }catch(e){doc.destroy();throw e;}
}
module.exports={createPersonalDataPdf,reportSections};
