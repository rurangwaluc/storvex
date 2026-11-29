/* WEB-05 display-only validator. Does not authenticate provider receipts. */
const DIGITS = /^(0|[1-9][0-9]*)$/;
const MAX = 9223372036854775807n;
const STATES = new Set(['PENDING', 'ELIGIBLE', 'PROCESSING', 'COMPLETED', 'FAILED', 'CANCELLED']);
function amount(x) {
  if (typeof x !== 'string' || !DIGITS.test(x)) return null;
  try { const n = BigInt(x); return n <= MAX ? n : null; } catch { return null; }
}
function recordedDisplay(payload,currency,orderId) {
  if (
    !payload ||
    payload.accountingRecorded !== true ||
    payload.paymentRecorded !== true ||
    payload.ledgerPosted !== true ||
    payload.verified !== false ||
    payload.currency !== currency ||
    currency !== "RWF" ||
    !orderId ||
    payload.orderId !== orderId ||
    payload.commissionRateBps !== 300 ||
    payload.settlementStatus !== "PENDING" ||
    payload.settlementAmount !== null ||
    payload.settlementReconciled !== false ||
    payload.financialReleaseAuthorized !== false ||
    payload.payoutAuthorized !== false ||
    payload.canRequestPayout !== false ||
    payload.canApproveSettlement !== false
  ) return null;

  const gross = amount(payload.grossPayment);
  const fee = amount(payload.storvexFee);
  const processing = amount(payload.providerFeeAmount);
  const payable = amount(payload.netPayable);
  const receivable = amount(payload.processorReceivable);

  if (
    [gross,fee,processing,payable,receivable]
      .some(v=>v===null) ||
    gross===0n ||
    gross!==processing+receivable ||
    receivable!==fee+payable
  ) return null;

  const money = n => currency+" "+n.toLocaleString("en-US");

  return Object.freeze({
    verified:false,
    recorded:true,
    gross:money(gross),
    fee:money(fee),
    processing:money(processing),
    payable:money(payable),
    settled:null,
    status:"Pending settlement"
  });
}

export function web05FinancialDisplay(payload, currency, orderId) {
  if (payload?.accountingRecorded === true) {
    return recordedDisplay(payload,currency,orderId) ||
      Object.freeze({
        verified:false,recorded:false,
        fee:null,payable:null,settled:null,
        status:"Not available"
      });
  }
  const unavailable = Object.freeze({verified:false, fee:null, payable:null, settled:null, status:'Not available'});
  if (!payload || typeof payload !== 'object' || Array.isArray(payload) ||
      payload.verified !== true || payload.canRequestPayout !== false ||
      payload.canApproveSettlement !== false || typeof currency !== 'string' ||
      !/^[A-Z]{3}$/.test(currency) || payload.currency !== currency) return unavailable;
  const fee = amount(payload.storvexFee), payable = amount(payload.netPayable), settled = amount(payload.settlementAmount);
  if (fee === null || payable === null || settled === null || settled > payable ||
      !STATES.has(payload.settlementStatus) ||
      (payload.settlementStatus !== 'COMPLETED' && settled !== 0n)) return unavailable;
  const money = x => `${currency} ${x.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',')}`;
  return Object.freeze({verified:true, fee:money(fee), payable:money(payable), settled:money(settled),
    status:payload.settlementStatus.toLowerCase().replace(/^./, c => c.toUpperCase())});
}
