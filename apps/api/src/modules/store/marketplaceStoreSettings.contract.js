'use strict';

// The browser cannot set tenant identity, payout status, commission, or an object key.
const DAYS = Object.freeze(['Mon','Tue','Wed','Thu','Fri','Sat','Sun']);
const POLICY_KEYS = Object.freeze(['returns','exchanges','cancellations','warranty']);
const CONFIG_KEYS = new Set(['businessHours','policies','publicEmail','ownerOrderEmail','customerOrderEmail']);
const METHODS = new Set(['CASH_ON_DELIVERY','MOMO_ON_DELIVERY','PAY_ON_PICKUP','SELLER_APPROVED_OTHER']);
function invalid(message) { const error = new Error(message); error.status=400; error.code='MARKETPLACE_SETTINGS_INVALID'; throw error; }
function object(value) { return value !== null && typeof value === 'object' && !Array.isArray(value); }
function keys(value, allowed) { if (!object(value) || Object.keys(value).some(k=>!allowed.has(k))) invalid('Invalid store settings fields.'); }
function text(value,max) { if (typeof value!=='string'||value.length>max) invalid('Invalid text or text exceeds its allowed length.'); return value.trim(); }
function boolean(value) { if(typeof value!=='boolean') invalid('Invalid setting value.'); return value; }
function email(value) { const s=text(value,254); if(s&&!/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(s)) invalid('Enter a valid public email address.'); return s; }
function validTime(value) { return typeof value==='string' && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value); }
function hours(value) {
  if(value===null) return null;
  keys(value,new Set(['enabled','days']));
  const enabled=boolean(value.enabled);
  if(!Array.isArray(value.days)||value.days.length!==7) invalid('Configure all seven days.');
  const days=value.days.map((d,i)=>{
    keys(d,new Set(['day','open','close','enabled']));
    if(d.day!==i||!validTime(d.open)||!validTime(d.close)) invalid('Invalid opening hours.');
    const active=boolean(d.enabled);
    if(active&&d.open>=d.close) invalid('Closing time must be later than opening time.');
    return {day:i,enabled:active,open:d.open,close:d.close};
  });
  if(enabled&&!days.some(d=>d.enabled)) invalid('Select at least one operating day or pause orders manually.');
  return {enabled,days};
}
function policies(value) {
  keys(value,new Set(POLICY_KEYS));
  return Object.fromEntries(POLICY_KEYS.map(k=>[k,text(value[k]??'',1200)]));
}
function normalizePatch(value) {
  keys(value,CONFIG_KEYS);
  const patch={};
  for(const key of Object.keys(value)) {
    if(key==='businessHours') patch[key]=hours(value[key]);
    else if(key==='policies') patch[key]=policies(value[key]);
    else if(key==='publicEmail') patch[key]=email(value[key]);
    else patch[key]=boolean(value[key]);
  }
  if(!Object.keys(patch).length) invalid('No settings supplied.');
  return patch;
}
function defaults() { return {businessHours:null,policies:{returns:'',exchanges:'',cancellations:'',warranty:''},publicEmail:'',ownerOrderEmail:false,customerOrderEmail:false}; }
function normalizeStored(value) {
  const result=defaults();
  if(!object(value)) return result;
  // Stored values must pass the same strict validation; never silently enable an invalid schedule.
  for(const key of CONFIG_KEYS) if(Object.hasOwn(value,key)) result[key]=normalizePatch({[key]:value[key]})[key];
  return result;
}
function localClock(timezone, now=new Date()) {
  const parts=new Intl.DateTimeFormat('en-GB',{timeZone:timezone,weekday:'short',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(now);
  const p=Object.fromEntries(parts.map(x=>[x.type,x.value]));
  const day=DAYS.indexOf(p.weekday), time=`${p.hour}:${p.minute}`;
  if(day<0||!validTime(time)) throw new Error('Invalid store clock');
  return {day,time};
}
function scheduleAllows(config,timezone,now=new Date()) {
  if(!config?.businessHours?.enabled) return true;
  if(typeof timezone!=='string'||!timezone) return false;
  try { const {day,time}=localClock(timezone,now); const d=config.businessHours.days[day]; return d.enabled===true&&time>=d.open&&time<d.close; }
  catch (_) { return false; }
}
function normalizeDelivery(value) {
  keys(value,new Set(['pickupEnabled','deliveryEnabled','defaultDeliveryFee','deliveryAreas']));
  const pickupEnabled=boolean(value.pickupEnabled),deliveryEnabled=boolean(value.deliveryEnabled);
  if(!pickupEnabled&&!deliveryEnabled) invalid('Keep at least one fulfilment option enabled.');
  if(!Number.isSafeInteger(value.defaultDeliveryFee)||value.defaultDeliveryFee<0||value.defaultDeliveryFee>1000000000) invalid('Enter a valid whole-number delivery charge.');
  if(!Array.isArray(value.deliveryAreas)||value.deliveryAreas.length>30) invalid('Enter up to 30 delivery areas.');
  const deliveryAreas=[...new Set(value.deliveryAreas.map(v=>text(v,120)).filter(Boolean))];
  return {pickupEnabled,deliveryEnabled,defaultDeliveryFee:value.defaultDeliveryFee,deliveryAreas};
}
function normalizePaymentMethods(value) {
  if(!Array.isArray(value)||!value.length||value.some(v=>!METHODS.has(v))) invalid('Select at least one supported request payment method.');
  return [...new Set(value)];
}
module.exports={DAYS,POLICY_KEYS,defaults,normalizePatch,normalizeStored,normalizeDelivery,normalizePaymentMethods,scheduleAllows,localClock};
