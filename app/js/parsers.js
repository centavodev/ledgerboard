// Parsers: GnuCash XML + CSV. Pure string-in/model-out where possible.
import {emptyLedger,ensureAccount,uid,dedupeKey} from './ledger.js';
import {convertAmount,normalizeCurrency} from './fx.js';
const unesc=s=>String(s??'').replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/&quot;/g,'"').replace(/&apos;/g,"'").replace(/&amp;/g,'&');
const tag=(xml,name)=>{const m=xml.match(new RegExp(`<${name}[^>]*>([\\s\\S]*?)</${name}>`));return m?unesc(m[1].trim()):'';};
const blocks=(xml,name)=>[...xml.matchAll(new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`,'g'))].map(m=>m[1]);
export function parseFraction(s){if(!s)return 0;const [a,b]=String(s).split('/');return b?Number(a)/Number(b):Number(a);}
export function parseGnuCashXML(xml){
  if(!/<gnc-v2|<gnc:book/.test(xml))throw new Error('Not a GnuCash XML file');
  const ledger=emptyLedger();
  for(const b of blocks(xml,'gnc:account')){
    const cmdty=b.match(/<act:commodity>[\s\S]*?<cmdty:id>([^<]+)<\/cmdty:id>/);
    ledger.accounts.push({id:tag(b,'act:id'),name:tag(b,'act:name'),type:tag(b,'act:type')||'ASSET',
      parentId:tag(b,'act:parent')||null,currency:cmdty?cmdty[1]:'USD',placeholder:/<slot:key>placeholder<\/slot:key>\s*<slot:value[^>]*>true/.test(b)});
  }
  const root=ledger.accounts.find(a=>a.type==='ROOT');if(root)for(const a of ledger.accounts)if(a.parentId===root.id)a.parentId=null;
  ledger.accounts=ledger.accounts.filter(a=>a.type!=='ROOT');
  for(const b of blocks(xml,'gnc:transaction')){
    const cur=b.match(/<trn:currency>[\s\S]*?<cmdty:id>([^<]+)<\/cmdty:id>/);
    const splits=blocks(b,'trn:split').map(s=>({id:tag(s,'split:id')||uid(),accountId:tag(s,'split:account'),
      value:parseFraction(tag(s,'split:value')),quantity:parseFraction(tag(s,'split:quantity')),
      memo:tag(s,'split:memo'),state:tag(s,'split:reconciled-state')||'n'}));
    if(splits.length)ledger.transactions.push({id:tag(b,'trn:id')||uid(),date:(tag(b,'ts:date')||'').slice(0,10),
      description:tag(b,'trn:description'),currency:cur?cur[1]:'USD',splits});
  }
  for(const b of blocks(xml,'gnc:schedxaction')){
    ledger.scheduled.push({id:tag(b,'sx:id')||uid(),name:tag(b,'sx:name'),enabled:tag(b,'sx:enabled')!=='n',
      start:(tag(b,'gdate')||'').slice(0,10)});
  }
  ledger.transactions.sort((a,b)=>a.date.localeCompare(b.date));
  const counts=new Map();for(const t of ledger.transactions)counts.set(t.currency,(counts.get(t.currency)||0)+1);
  const mode=[...counts.entries()].sort((a,b)=>b[1]-a[1])[0];if(mode)ledger.baseCurrency=mode[0];
  return ledger;
}
export async function readMaybeGzip(file){
  const buf=await file.arrayBuffer();const bytes=new Uint8Array(buf);
  if(bytes[0]===0x1f&&bytes[1]===0x8b){
    if(typeof DecompressionStream==='undefined')throw new Error('gzip not supported in this browser; decompress the .gnucash file first');
    const stream=new Blob([buf]).stream().pipeThrough(new DecompressionStream('gzip'));
    return await new Response(stream).text();
  }
  return new TextDecoder().decode(buf);
}
// --- CSV ---
// Ledgerboard book CSV: `# ledgerboard-*:` JSON comment lines + split rows.
export function parseBookCSV(text){
  if(!/^# ledgerboard-meta:/m.test(text))return null;
  const ledger=emptyLedger();const byPath=new Map();
  for(const line of String(text).split(/\r?\n/)){
    const m=line.match(/^# ledgerboard-(meta|account|scheduled|audit):\s*(.*)$/);if(!m)continue;
    let obj;try{obj=JSON.parse(m[2]);}catch{continue;}
    if(m[1]==='meta'){ledger.name=obj.name||ledger.name;ledger.baseCurrency=obj.baseCurrency||ledger.baseCurrency;}
    else if(m[1]==='account')ledger.accounts.push(obj);
    else if(m[1]==='scheduled')ledger.scheduled.push(obj);
    else if(m[1]==='audit')ledger.audit.push(obj);
  }
  for(const a of ledger.accounts)byPath.set(accountPathOf(ledger,a),a);
  const parsed=parseCSV(text);const h=parsed.headers.map(x=>x.toLowerCase());
  const col=n=>h.indexOf(n);const txs=new Map();
  for(const r of parsed.rows){
    const id=r[col('transaction_id')]||uid();
    if(!txs.has(id))txs.set(id,{id,date:normalizeDate(r[col('date')]),
      description:r[col('description')]||'',currency:normalizeCurrency(r[col('currency')])||ledger.baseCurrency,splits:[]});
    const path=r[col('account')];
    const acct=byPath.get(path)||ensureAccount(ledger,path,'ASSET',
      normalizeCurrency(r[col('account_currency')])||ledger.baseCurrency);
    byPath.set(path,acct);
    txs.get(id).splits.push({id:r[col('split_id')]||uid(),accountId:acct.id,
      value:money(r[col('amount')]),quantity:money(r[col('quantity')]),
      memo:r[col('memo')]||'',state:r[col('state')]||'n'});
  }
  ledger.transactions=[...txs.values()].filter(t=>t.date&&t.splits.length)
    .sort((a,b)=>a.date.localeCompare(b.date));
  return ledger;
}
function accountPathOf(ledger,acct){
  const by=new Map(ledger.accounts.map(a=>[a.id,a]));const parts=[];let cur=acct;
  while(cur){parts.unshift(cur.name);cur=by.get(cur.parentId);}return parts.join(':');
}
export function parseCSV(text){
  text=String(text).split(/\r?\n/).filter(l=>!/^#/.test(l)).join('\n');
  const rows=[];let row=[],cell='',q=false;
  for(let i=0;i<text.length;i++){const c=text[i];
    if(q){if(c==='"'&&text[i+1]==='"'){cell+='"';i++;}else if(c==='"')q=false;else cell+=c;}
    else if(c==='"')q=true;else if(c===','){row.push(cell);cell='';}
    else if(c==='\n'||c==='\r'){if(c==='\r'&&text[i+1]==='\n')i++;row.push(cell);cell='';if(row.some(v=>v.trim()!==''))rows.push(row);row=[];}
    else cell+=c;}
  if(cell!==''||row.length){row.push(cell);if(row.some(v=>v.trim()!==''))rows.push(row);}
  if(!rows.length)return {headers:[],rows:[]};
  return {headers:rows[0].map(h=>h.trim()),rows:rows.slice(1)};
}
export function guessMapping(headers){
  const find=(...keys)=>headers.findIndex(h=>keys.some(k=>h.toLowerCase().includes(k)));
  return {date:find('date'),description:find('description','payee','merchant','memo','name'),
    amount:find('amount','value'),debit:find('debit','withdrawal','money out'),credit:find('credit','deposit','money in'),
    account:find('account'),category:find('category')};
}
export function normalizeDate(s){
  s=String(s||'').trim();let m=s.match(/^(\d{4})-(\d{2})-(\d{2})/);if(m)return `${m[1]}-${m[2]}-${m[3]}`;
  m=s.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);if(m){const[,a,b,y]=m;const d=Number(a)>12?a:b,mo=Number(a)>12?b:a;
    return `${y}-${String(mo).padStart(2,'0')}-${String(d).padStart(2,'0')}`;}
  const d=new Date(s);return isNaN(d)?'':d.toISOString().slice(0,10);
}
const money=s=>Number(String(s??'').replace(/[^0-9.\-()]/g,'').replace(/\((.*)\)/,'-$1'))||0;
export function csvToTransactions(parsed,mapping,opts={}){
  const ledger=opts.ledger||emptyLedger();
  const currency=normalizeCurrency(opts.currency)||ledger.baseCurrency;const seen=new Set(ledger.transactions.map(dedupeKey));
  const added=[],skipped=[];
  for(const r of parsed.rows){
    const date=normalizeDate(r[mapping.date]);const description=String(r[mapping.description]||'').trim()||'Imported';
    let amount=mapping.amount>=0?money(r[mapping.amount]):money(r[mapping.credit])-money(r[mapping.debit]);
    if(opts.flipSign)amount=-amount;
    if(!date||!amount){skipped.push({row:r,reason:'bad date/amount'});continue;}
    const acctPath=(mapping.account>=0&&r[mapping.account])||opts.defaultAccount||'Assets:Checking';
    const catPath=(mapping.category>=0&&r[mapping.category])||(amount<0?'Expenses:Uncategorized':'Income:Uncategorized');
    const a=ensureAccount(ledger,acctPath,'BANK',currency);
    const c=ensureAccount(ledger,catPath,amount<0?'EXPENSE':'INCOME',currency);
    const qty=(acct,val)=>{const conv=convertAmount(val,currency,acct.currency||currency,opts.fx);
      return conv==null?val:Math.round(conv*100)/100;};
    const tx={id:uid(),date,description,currency,splits:[
      {id:uid(),accountId:a.id,value:amount,quantity:qty(a,amount),memo:'',state:'n'},
      {id:uid(),accountId:c.id,value:-amount,quantity:qty(c,-amount),memo:'',state:'n'}]};
    if(seen.has(dedupeKey(tx))){skipped.push({row:r,reason:'duplicate'});continue;}
    seen.add(dedupeKey(tx));ledger.transactions.push(tx);added.push(tx);
  }
  ledger.transactions.sort((x,y)=>x.date.localeCompare(y.date));
  return {ledger,added,skipped};
}
