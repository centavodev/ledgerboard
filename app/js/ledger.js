// Internal ledger model + pure helpers. No DOM, no network: unit-testable in Node and browser.
import {convertAmount,normalizeCurrency,missingCurrencies} from './fx.js';
export const uid = () => (globalThis.crypto?.randomUUID ? crypto.randomUUID().replaceAll('-','') : Math.random().toString(16).slice(2).padEnd(32,'0'));
export function emptyLedger(){return {version:1,name:'Ledgerboard book',baseCurrency:'USD',accounts:[],transactions:[],scheduled:[],audit:[]};}
export function accountPath(ledger,id){const by=new Map(ledger.accounts.map(a=>[a.id,a]));const parts=[];let cur=by.get(id);while(cur&&cur.name!=='Root Account'){parts.unshift(cur.name);cur=by.get(cur.parentId);}return parts.join(':');}
export function ensureAccount(ledger,path,type='ASSET',currency=ledger.baseCurrency){
  const parts=String(path).split(':').map(s=>s.trim()).filter(Boolean);let parentId=null,cur=null;
  for(let i=0;i<parts.length;i++){const name=parts[i];
    cur=ledger.accounts.find(a=>a.name===name&&(a.parentId||null)===(parentId||null));
    if(!cur){cur={id:uid(),name,type:i===parts.length-1?type:(parts[0]==='Expenses'?'EXPENSE':parts[0]==='Income'?'INCOME':parts[0]==='Liabilities'?'LIABILITY':'ASSET'),parentId,currency,placeholder:i<parts.length-1};ledger.accounts.push(cur);}
    parentId=cur.id;}
  return cur;
}
// Native amount of a split in its account's currency. GnuCash quantity is the
// account-commodity amount; value is in the transaction currency.
export function splitNativeValue(split,account,tx,fx=null){
  const acctCur=normalizeCurrency(account?.currency||tx?.currency);
  const txCur=normalizeCurrency(tx?.currency||acctCur);
  if(acctCur&&txCur&&acctCur!==txCur){
    if(split.quantity!=null&&Number.isFinite(Number(split.quantity)))return Number(split.quantity);
    const c=convertAmount(split.value,txCur,acctCur,fx);return c==null?Number(split.value||0):c;
  }
  return Number(split.value||0);
}
// balances(ledger, fx, base): own/total are native account-currency sums;
// ownBase/totalBase are converted into base (null entries excluded, see missing).
export function balances(ledger,fx=null,base=ledger.baseCurrency){
  const byId=new Map(ledger.accounts.map(a=>[a.id,a]));
  const own=new Map(ledger.accounts.map(a=>[a.id,0]));
  const ownBase=new Map(ledger.accounts.map(a=>[a.id,0]));
  for(const tx of ledger.transactions)for(const s of tx.splits){
    const a=byId.get(s.accountId);if(!a)continue;
    const native=splitNativeValue(s,a,tx,fx);
    own.set(s.accountId,(own.get(s.accountId)||0)+native);
    const conv=convertAmount(native,a.currency||tx.currency,base,fx);
    if(conv!=null)ownBase.set(s.accountId,(ownBase.get(s.accountId)||0)+conv);
  }
  const children=new Map();for(const a of ledger.accounts){if(!children.has(a.parentId))children.set(a.parentId,[]);children.get(a.parentId).push(a);}
  const total=new Map(),totalBase=new Map();
  const walk=id=>{let v=own.get(id)||0,vb=ownBase.get(id)||0;
    for(const c of children.get(id)||[]){const r=walk(c.id);v+=r.v;vb+=r.vb;}
    total.set(id,v);totalBase.set(id,vb);return {v,vb};};
  for(const a of ledger.accounts)if(!a.parentId)walk(a.id);
  const currencies=[...ledger.accounts.map(a=>a.currency),...ledger.transactions.map(t=>t.currency)];
  return {own,total,ownBase,totalBase,base:normalizeCurrency(base),missing:missingCurrencies(currencies,base,fx)};
}
export function ledgerCurrencies(ledger){
  return [...new Set([...(ledger?.accounts||[]).map(a=>a.currency),...(ledger?.transactions||[]).map(t=>t.currency),
    ...(ledger?.scheduled||[]).map(s=>s.currency),ledger?.baseCurrency].map(normalizeCurrency).filter(Boolean))].sort();
}
export const isCreditNormal=a=>['INCOME','LIABILITY','CREDIT','EQUITY'].includes(String(a?.type||'').toUpperCase());
export function displayBalance(account,raw){return isCreditNormal(account)?-raw:raw;}
export function validateTransaction(tx){
  if(!tx.date||!/^\d{4}-\d{2}-\d{2}$/.test(tx.date))throw new Error('date must be YYYY-MM-DD');
  if(!String(tx.description||'').trim())throw new Error('description required');
  if(!Array.isArray(tx.splits)||tx.splits.length<2)throw new Error('at least two splits required');
  const sum=tx.splits.reduce((a,s)=>a+Number(s.value||0),0);
  if(Math.abs(sum)>0.005)throw new Error(`splits do not balance (sum ${sum.toFixed(2)})`);
  return true;
}
export function postTransaction(ledger,input){
  const tx={id:input.id||uid(),date:input.date,description:String(input.description).trim(),currency:input.currency||ledger.baseCurrency,
    splits:input.splits.map(s=>({id:s.id||uid(),accountId:s.accountId,value:Math.round(Number(s.value)*100)/100,quantity:s.quantity??Math.round(Number(s.value)*100)/100,memo:s.memo||'',state:s.state||'n'}))};
  validateTransaction(tx);
  if(ledger.transactions.some(t=>t.id===tx.id))throw new Error('duplicate transaction id (idempotency)');
  ledger.transactions.push(tx);ledger.transactions.sort((a,b)=>a.date.localeCompare(b.date));
  ledger.audit.push({at:new Date().toISOString(),action:'post',txId:tx.id,description:tx.description});
  return tx;
}
export function undoLast(ledger){
  const last=[...ledger.audit].reverse().find(a=>a.action==='post'&&!a.undone);if(!last)return null;
  const i=ledger.transactions.findIndex(t=>t.id===last.txId);if(i<0)return null;
  const [tx]=ledger.transactions.splice(i,1);last.undone=true;
  ledger.audit.push({at:new Date().toISOString(),action:'undo',txId:tx.id,description:tx.description});return tx;
}
export function monthlySummary(ledger,fx=null,base=ledger.baseCurrency){
  const byId=new Map(ledger.accounts.map(a=>[a.id,a]));const out=new Map();
  for(const tx of ledger.transactions){const m=tx.date.slice(0,7);if(!out.has(m))out.set(m,{month:m,income:0,expenses:0,missing:0});
    for(const s of tx.splits){const a=byId.get(s.accountId);if(!a)continue;
      if(a.type!=='INCOME'&&a.type!=='EXPENSE')continue;
      const conv=convertAmount(s.value,tx.currency||a.currency,base,fx);
      if(conv==null){out.get(m).missing++;continue;}
      if(a.type==='INCOME')out.get(m).income+=-conv;
      if(a.type==='EXPENSE')out.get(m).expenses+=conv;}}
  return [...out.values()].sort((a,b)=>a.month.localeCompare(b.month)).map(r=>({...r,net:r.income-r.expenses}));
}

// Income/expense report grouped by category account or by payee
// (transaction description, whitespace/case-normalized). Amounts are
// converted to base; splits with no FX rate are excluded and counted in
// `missing` (never summed 1:1). Refunds/reversals net against the group.
export function incomeExpenseReport(ledger,{kind='expense',groupBy='category',from='',to='',fx=null,base=ledger?.baseCurrency}={}){
  const type=kind==='income'?'INCOME':'EXPENSE';
  const byId=new Map((ledger?.accounts||[]).map(a=>[a.id,a]));
  const groups=new Map();let missing=0;
  const add=(key,label,amount,txId,extra={})=>{
    let g=groups.get(key);
    if(!g){g={label,amount:0,count:0,txIds:new Set(),...extra};groups.set(key,g);}
    g.amount+=amount;if(!g.txIds.has(txId)){g.txIds.add(txId);g.count++;}};
  for(const tx of ledger?.transactions||[]){
    if(from&&tx.date<from)continue;
    if(to&&tx.date>to)continue;
    let payeeAmount=0,payeeHit=false;
    for(const s of tx.splits||[]){
      const a=byId.get(s.accountId);if(!a||a.type!==type)continue;
      const conv=convertAmount(s.value,tx.currency||a.currency,base,fx);
      if(conv==null){missing++;continue;}
      const amount=kind==='income'?-conv:conv;
      if(groupBy==='payee'){payeeAmount+=amount;payeeHit=true;}
      else{const path=accountPath(ledger,a.id);
        add(path,path.split(':').pop(),amount,tx.id,{account:path,title:path});}
    }
    if(groupBy==='payee'&&payeeHit){
      const label=String(tx.description||'').trim().replace(/\s+/g,' ')||'(no description)';
      add(label.toLowerCase(),label,payeeAmount,tx.id,{payee:label});
    }
  }
  const rows=[...groups.values()].map(({txIds,...r})=>r)
    .sort((a,b)=>b.amount-a.amount);
  return {kind,groupBy,rows,total:rows.reduce((a,r)=>a+r.amount,0),
    count:rows.reduce((a,r)=>a+r.count,0),missing};
}

export function dedupeKey(tx){return [tx.date,tx.description.toLowerCase(),tx.splits.map(s=>s.value.toFixed(2)).sort().join('/')].join('|');}
export const ACCOUNT_TYPES=['BANK','CASH','ASSET','LIABILITY','CREDIT','INCOME','EXPENSE','EQUITY','STOCK','MUTUAL'];
export function inferAccountType(root){
  return {assets:'ASSET',liabilities:'LIABILITY',income:'INCOME',expenses:'EXPENSE',equity:'EQUITY'}[String(root||'').trim().toLowerCase()]||'ASSET';
}
// Add an account. input: {name (leaf or colon path), parentId?, type?, currency (required),
// openingBalance?, openingDate?, fx?}. Missing parents are created as placeholders.
// An existing placeholder at the target path is activated; an existing real
// account (case-insensitive path match) is a duplicate error. A nonzero opening
// balance posts against Equity:Opening Balances (created if needed).
export function addAccount(ledger,input={}){
  const currency=normalizeCurrency(input.currency);
  if(currency.length!==3)throw new Error('currency is required — pick one from the currency selector');
  const segments=String(input.name||'').split(':').map(s=>s.trim());
  if(!segments.length||segments.some(s=>!s))throw new Error('account name/path required (use colons for nesting, e.g. Assets:Checking)');
  let parent=null;
  if(input.parentId){parent=ledger.accounts.find(a=>a.id===input.parentId);
    if(!parent)throw new Error('selected parent account no longer exists');}
  const parentPath=parent?accountPath(ledger,parent.id):'';
  const fullPath=(parentPath?parentPath+':':'')+segments.join(':');
  const root=fullPath.split(':')[0];
  const type=String(input.type||inferAccountType(root)).toUpperCase();
  if(!ACCOUNT_TYPES.includes(type))throw new Error(`unsupported account type: ${input.type}`);
  const opening=Math.round(Number(input.openingBalance||0)*100)/100;
  if(!Number.isFinite(opening))throw new Error('opening balance must be a number');
  const openingDate=input.openingDate||new Date().toISOString().slice(0,10);
  if(opening&&!/^\d{4}-\d{2}-\d{2}$/.test(openingDate))throw new Error('opening date must be YYYY-MM-DD');
  const findChild=(parentId,name)=>ledger.accounts.find(a=>(a.parentId||null)===(parentId||null)
    &&a.name.toLowerCase()===name.toLowerCase());
  // Duplicate check before mutating anything.
  let probe=parent,existing=null;
  for(const seg of segments){existing=findChild(probe?.id||null,seg);
    if(!existing)break;probe=existing;}
  if(existing&&accountPath(ledger,existing.id).toLowerCase()===fullPath.toLowerCase()&&!existing.placeholder)
    throw new Error(`account already exists: ${accountPath(ledger,existing.id)}`);
  if(opening&&fullPath.toLowerCase()==='equity:opening balances')
    throw new Error('opening balance for Equity:Opening Balances itself is not supported');
  // Pre-validate the opening-balance counterpart + FX so we never half-create.
  const raw=isCreditNormal({type})?-opening:opening;
  let equity=null,equityQuantity=-raw;
  if(opening){
    const eqRoot=findChild(null,'Equity');
    equity=eqRoot?findChild(eqRoot.id,'Opening Balances'):null;
    if(equity&&!equity.placeholder){
      const eqCur=normalizeCurrency(equity.currency)||currency;
      const q=convertAmount(-raw,currency,eqCur,input.fx||null);
      if(q==null)throw new Error(`no FX rate ${currency}→${eqCur} for the opening balance; refresh FX or set a manual rate in Settings`);
      equityQuantity=Math.round(q*100)/100;
    }
  }
  // Create missing parents as placeholders, then the account itself.
  const createdParents=[];let cur=parent;
  segments.forEach((seg,i)=>{
    const found=findChild(cur?.id||null,seg);
    if(found){cur=found;return;}
    const leaf=i===segments.length-1;
    cur={id:uid(),name:seg,type:leaf?type:inferAccountType(root),parentId:cur?.id||null,
      currency:leaf?currency:(normalizeCurrency(ledger.baseCurrency)||currency),placeholder:!leaf};
    ledger.accounts.push(cur);
    if(!leaf)createdParents.push(accountPath(ledger,cur.id));
  });
  const account=cur;
  if(account.placeholder){account.placeholder=false;account.type=type;account.currency=currency;}
  ledger.audit.push({at:new Date().toISOString(),action:'account-created',
    description:`${accountPath(ledger,account.id)} (${type}, ${currency})`});
  let transaction=null;
  if(opening){
    if(!equity){let eqRoot=findChild(null,'Equity');
      if(!eqRoot){eqRoot={id:uid(),name:'Equity',type:'EQUITY',parentId:null,
        currency:normalizeCurrency(ledger.baseCurrency)||currency,placeholder:true};ledger.accounts.push(eqRoot);}
      equity={id:uid(),name:'Opening Balances',type:'EQUITY',parentId:eqRoot.id,currency,placeholder:false};
      ledger.accounts.push(equity);}
    if(equity.placeholder){equity.placeholder=false;equity.type='EQUITY';equity.currency=currency;}
    transaction=postTransaction(ledger,{date:openingDate,description:'Opening balance',currency,
      splits:[{accountId:account.id,value:raw,quantity:raw},
              {accountId:equity.id,value:-raw,quantity:equityQuantity}]});
  }
  return {account,transaction,createdParents,path:accountPath(ledger,account.id)};
}
