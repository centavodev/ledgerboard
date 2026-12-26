// Bill scheduler: pure helpers, no DOM. Bills live in ledger.scheduled and
// persist in the book file (Ledgerboard CSV comment-meta / JSON), so they
// travel with the book — no sidecar needed.
import {uid,accountPath,ensureAccount} from './ledger.js';
import {normalizeCurrency} from './fx.js';
export const FREQUENCIES=['once','weekly','biweekly','monthly','quarterly','yearly'];
const iso=d=>d.toISOString().slice(0,10);
const parseDate=s=>{const d=new Date(String(s||'').slice(0,10)+'T00:00:00Z');return isNaN(d)?null:d;};
export function addFrequency(dateStr,frequency,dueDay){
  const d=parseDate(dateStr);if(!d)return '';
  const day=dueDay||d.getUTCDate();
  const setDay=(y,m)=>{const last=new Date(Date.UTC(y,m+1,0)).getUTCDate();
    return iso(new Date(Date.UTC(y,m,Math.min(day,last))));};
  switch(frequency){
    case 'weekly':d.setUTCDate(d.getUTCDate()+7);return iso(d);
    case 'biweekly':d.setUTCDate(d.getUTCDate()+14);return iso(d);
    case 'monthly':return setDay(d.getUTCFullYear(),d.getUTCMonth()+1);
    case 'quarterly':return setDay(d.getUTCFullYear(),d.getUTCMonth()+3);
    case 'yearly':return setDay(d.getUTCFullYear()+1,d.getUTCMonth());
    default:return dateStr; // once: no advance
  }
}
// Weekend adjustment: nominal due date stays stored in nextDate; the
// effective date moves to Monday when businessDayShift is 'next'.
export function adjustToNextBusinessDay(dateStr){
  const d=parseDate(dateStr);if(!d)return dateStr||'';
  while(d.getUTCDay()===0||d.getUTCDay()===6)d.setUTCDate(d.getUTCDate()+1);
  return iso(d);
}
export function effectiveDueDate(billOrDate,shift){
  const nominal=typeof billOrDate==='string'?billOrDate:(billOrDate?.nextDate||'');
  const mode=shift??(typeof billOrDate==='object'?billOrDate?.businessDayShift:null);
  return mode==='next'?adjustToNextBusinessDay(nominal):nominal;
}
export function nextDueOnOrAfter(dueDay,fromStr,frequency='monthly',businessDayShift='none'){
  const from=parseDate(fromStr)||new Date();
  if(frequency==='weekly'||frequency==='biweekly'){
    // Nominal date may be a weekend day whose adjusted date is still ahead.
    for(let back=2;back>=0;back--){const c=new Date(from);c.setUTCDate(c.getUTCDate()-back);
      if(effectiveDueDate(iso(c),businessDayShift)>=iso(from))return iso(c);}
    return iso(from);
  }
  const day=Math.min(31,Math.max(1,Number(dueDay)||1));
  const cand=(y,m)=>{const last=new Date(Date.UTC(y,m+1,0)).getUTCDate();
    return new Date(Date.UTC(y,m,Math.min(day,last)));};
  let c=cand(from.getUTCFullYear(),from.getUTCMonth());
  if(effectiveDueDate(iso(c),businessDayShift)<iso(from))
    c=cand(from.getUTCFullYear(),from.getUTCMonth()+1);
  return iso(c);
}
// Normalize any scheduled entry (sample/GnuCash/legacy {from,to,day,start}
// or full bill) into the bill shape, resolving account paths to ids.
export function normalizeBill(ledger,s={}){
  const resolve=(id,path,type)=>id&&ledger.accounts.some(a=>a.id===id)?id
    :(path?ensureAccount(ledger,path,type,s.currency||ledger.baseCurrency).id:null);
  const frequency=FREQUENCIES.includes(s.frequency)?s.frequency:'monthly';
  // Default: credit-card, tuition and loan bills shift to next business
  // day; an explicit businessDayShift ('next'|'none') always wins.
  const inferShift=/credit card|tuition|loan/i.test(`${s.name||''} ${s.to||''} ${s.categoryPath||''}`)?'next':'none';
  const businessDayShift=['next','none'].includes(s.businessDayShift)?s.businessDayShift:inferShift;
  const dueDay=Math.min(31,Math.max(1,Number(s.dueDay??s.day)||1));
  let nextDate=/^\d{4}-\d{2}-\d{2}$/.test(s.nextDate||'')?s.nextDate
    :(/^\d{4}-\d{2}-\d{2}$/.test(s.start||'')?s.start:nextDueOnOrAfter(dueDay,iso(new Date()),frequency,businessDayShift));
  return {id:s.id||uid(),name:String(s.name||'Bill').trim()||'Bill',
    amount:Math.round(Math.abs(Number(s.amount)||0)*100)/100,
    currency:normalizeCurrency(s.currency)||ledger.baseCurrency,
    accountId:resolve(s.accountId,s.from,'BANK'),
    categoryId:resolve(s.categoryId,s.to,'EXPENSE'),
    dueDay,frequency,nextDate,businessDayShift,autopay:!!s.autopay,note:String(s.note||''),
    enabled:s.enabled!==false,lastPaidDate:s.lastPaidDate||''};
}
export function normalizeScheduled(ledger){
  ledger.scheduled=(ledger.scheduled||[]).map(s=>normalizeBill(ledger,s));
  return ledger.scheduled;
}
export function upsertBill(ledger,input){
  const bill=normalizeBill(ledger,input);
  if(!bill.name)throw new Error('bill name required');
  if(!(bill.amount>0))throw new Error('bill amount must be positive');
  if(!bill.accountId)throw new Error('choose the account the bill is paid from');
  if(!bill.categoryId)throw new Error('choose a category account');
  if(bill.accountId===bill.categoryId)throw new Error('account and category must differ');
  const i=ledger.scheduled.findIndex(b=>b.id===bill.id);
  if(i>=0)ledger.scheduled[i]=bill;else ledger.scheduled.push(bill);
  ledger.audit.push({at:new Date().toISOString(),action:i>=0?'bill-edit':'bill-add',description:bill.name});
  return bill;
}
export function deleteBill(ledger,id){
  const i=ledger.scheduled.findIndex(b=>b.id===id);if(i<0)return null;
  const [bill]=ledger.scheduled.splice(i,1);
  ledger.audit.push({at:new Date().toISOString(),action:'bill-delete',description:bill.name});
  return bill;
}
export function upcomingBills(ledger,fromStr=iso(new Date()),days=60){
  const from=parseDate(fromStr),until=new Date(from);until.setUTCDate(until.getUTCDate()+days);
  return ledger.scheduled.filter(b=>b.enabled!==false)
    .map(b=>{const effectiveDate=effectiveDueDate(b);
      return {...b,effectiveDate,nominalDate:b.nextDate,shifted:effectiveDate!==b.nextDate,
      accountPath:b.accountId?accountPath(ledger,b.accountId):'',
      categoryPath:b.categoryId?accountPath(ledger,b.categoryId):'',
      overdue:effectiveDate<fromStr,
      dueSoon:effectiveDate>=fromStr&&parseDate(effectiveDate)<=until};})
    .sort((a,b)=>a.effectiveDate.localeCompare(b.effectiveDate)||a.name.localeCompare(b.name));
}
// Advance a bill after payment; returns the paid occurrence date.
export function advanceBill(ledger,id,paidDate){
  const bill=ledger.scheduled.find(b=>b.id===id);if(!bill)throw new Error('bill not found');
  bill.lastPaidDate=paidDate||iso(new Date());
  if(bill.frequency==='once')bill.enabled=false;
  else{let next=addFrequency(bill.nextDate,bill.frequency,bill.dueDay);
    // If paid late by more than one period, skip to the first future date.
    let guard=0;while(effectiveDueDate(next,bill.businessDayShift)<=bill.lastPaidDate&&guard++<60)
      next=addFrequency(next,bill.frequency,bill.dueDay);
    bill.nextDate=next;}
  ledger.audit.push({at:new Date().toISOString(),action:'bill-paid',description:bill.name});
  return bill;
}
