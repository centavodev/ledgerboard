import {accountPath} from './ledger.js';
const csvCell=v=>{const s=String(v??'');return /[",\n]/.test(s)?`"${s.replaceAll('"','""')}"`:s;};
// Ledgerboard book CSV (v1): a plain transactions CSV (one row per split,
// opens in any spreadsheet) preceded by `# ledgerboard-*:` JSON comment lines
// carrying what flat CSV cannot: book name/base currency, the account tree
// (ids, parents, types, currencies, placeholders), scheduled bills, and the
// audit log. Re-importing it is lossless; other tools just see the rows.
export function exportBookCSV(ledger){
  const byId=new Map(ledger.accounts.map(a=>[a.id,a]));
  const meta={format:'ledgerboard-csv',version:1,name:ledger.name||'Ledgerboard book',
    baseCurrency:ledger.baseCurrency||'USD'};
  const lines=['# Ledgerboard book v1 — transactions below; #-lines carry accounts/bills/audit for lossless re-import.',
    `# ledgerboard-meta: ${JSON.stringify(meta)}`,
    ...ledger.accounts.map(a=>`# ledgerboard-account: ${JSON.stringify(a)}`),
    ...(ledger.scheduled||[]).map(s=>`# ledgerboard-scheduled: ${JSON.stringify(s)}`),
    ...(ledger.audit||[]).map(s=>`# ledgerboard-audit: ${JSON.stringify(s)}`),
    ['date','description','account','amount','currency','quantity','account_currency','memo','state','transaction_id','split_id'].join(',')];
  for(const tx of ledger.transactions)for(const s of tx.splits)
    lines.push([tx.date,tx.description,accountPath(ledger,s.accountId),Number(s.value).toFixed(2),tx.currency,Number(s.quantity??s.value).toFixed(2),byId.get(s.accountId)?.currency||tx.currency,s.memo||'',s.state||'n',tx.id,s.id].map(csvCell).join(','));
  return lines.join('\n')+'\n';
}
export const exportCSV=exportBookCSV;
export const exportJSON=ledger=>JSON.stringify(ledger,null,2);
const esc=s=>String(s??'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
const frac=v=>`${Math.round(Number(v)*100)}/100`;
export function exportGnuCashXML(ledger){
  const rootId='rootaccount00000000000000000000';
  const currencies=[...new Set(ledger.accounts.map(a=>a.currency||ledger.baseCurrency))];
  const cmdty=c=>`<gnc:commodity version="2.0.0"><cmdty:space>ISO4217</cmdty:space><cmdty:id>${esc(c)}</cmdty:id><cmdty:get_quotes/><cmdty:quote_source>currency</cmdty:quote_source><cmdty:quote_tz/></gnc:commodity>`;
  const acct=a=>`<gnc:account version="2.0.0"><act:name>${esc(a.name)}</act:name><act:id type="guid">${a.id}</act:id><act:type>${esc(a.type)}</act:type><act:commodity><cmdty:space>ISO4217</cmdty:space><cmdty:id>${esc(a.currency||ledger.baseCurrency)}</cmdty:id></act:commodity><act:commodity-scu>100</act:commodity-scu><act:parent type="guid">${a.parentId||rootId}</act:parent></gnc:account>`;
  const tx=t=>`<gnc:transaction version="2.0.0"><trn:id type="guid">${t.id}</trn:id><trn:currency><cmdty:space>ISO4217</cmdty:space><cmdty:id>${esc(t.currency||ledger.baseCurrency)}</cmdty:id></trn:currency><trn:date-posted><ts:date>${t.date} 00:00:00 +0000</ts:date></trn:date-posted><trn:date-entered><ts:date>${t.date} 00:00:00 +0000</ts:date></trn:date-entered><trn:description>${esc(t.description)}</trn:description><trn:splits>${t.splits.map(s=>`<trn:split><split:id type="guid">${s.id}</split:id>${s.memo?`<split:memo>${esc(s.memo)}</split:memo>`:''}<split:reconciled-state>${esc(s.state||'n')}</split:reconciled-state><split:value>${frac(s.value)}</split:value><split:quantity>${frac(s.quantity??s.value)}</split:quantity><split:account type="guid">${s.accountId}</split:account></trn:split>`).join('')}</trn:splits></gnc:transaction>`;
  return `<?xml version="1.0" encoding="utf-8" ?>\n<gnc-v2 xmlns:gnc="http://www.gnucash.org/XML/gnc" xmlns:act="http://www.gnucash.org/XML/act" xmlns:cmdty="http://www.gnucash.org/XML/cmdty" xmlns:trn="http://www.gnucash.org/XML/trn" xmlns:ts="http://www.gnucash.org/XML/ts" xmlns:split="http://www.gnucash.org/XML/split">\n<gnc:count-data cd:type="book">1</gnc:count-data>\n<gnc:book version="2.0.0"><book:id type="guid">${'book'.padEnd(32,'0')}</book:id>\n<gnc:count-data cd:type="account">${ledger.accounts.length+1}</gnc:count-data>\n<gnc:count-data cd:type="transaction">${ledger.transactions.length}</gnc:count-data>\n${currencies.map(cmdty).join('\n')}\n<gnc:account version="2.0.0"><act:name>Root Account</act:name><act:id type="guid">${rootId}</act:id><act:type>ROOT</act:type></gnc:account>\n${ledger.accounts.map(acct).join('\n')}\n${ledger.transactions.map(tx).join('\n')}\n</gnc:book>\n</gnc-v2>\n`;
}
export function download(name,text,type='text/plain'){
  const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([text],{type}));a.download=name;a.click();
  setTimeout(()=>URL.revokeObjectURL(a.href),2000);
}
