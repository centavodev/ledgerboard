import {balances,displayBalance,accountPath,postTransaction,undoLast,monthlySummary,incomeExpenseReport,isCreditNormal,ledgerCurrencies,splitNativeValue,emptyLedger,ensureAccount,addAccount,inferAccountType} from './ledger.js';
import {normalizeScheduled,upsertBill,deleteBill,upcomingBills,advanceBill,nextDueOnOrAfter,effectiveDueDate} from './scheduler.js';
import {COMMON_CURRENCIES,convertAmount,fetchFrankfurter,missingCurrencies,normalizeCurrency,rebaseFx} from './fx.js';
import {parseGnuCashXML,readMaybeGzip,parseCSV,parseBookCSV,guessMapping,csvToTransactions} from './parsers.js';
import {exportCSV,exportBookCSV,exportJSON,exportGnuCashXML,download} from './exporters.js';
import {sampleLedger} from './sample.js';
const $=id=>document.getElementById(id);
let ledger=null,ledgerIsDemo=false,fileHandle=null,fileFormat=null,fileMeta=null,pendingRaw=null,selectedAccount=null,pendingCSV=null,toastTimer=null,unsavedChanges=false,unsavedReason='';
let reportPeriod={type:'preset',value:'12m'},reportMode={income:'category',expense:'category'},txExactDesc='',txDateFrom='',txDateTo='';
const store={get(k){try{return localStorage.getItem(k);}catch{return null;}},
  set(k,v){try{v?localStorage.setItem(k,v):localStorage.removeItem(k);}catch{}}};
const prefs={theme:store.get('ledgerboard-theme')||'system',
  currency:normalizeCurrency(store.get('ledgerboard-base-currency')||store.get('ledgerboard-currency')||''),
  fxAuto:store.get('ledgerboard-fx-auto')!=='0',autosave:store.get('ledgerboard-autosave')!=='0',backup:store.get('ledgerboard-backup')!=='0'};
let fxCache=null;try{fxCache=JSON.parse(store.get('ledgerboard-fx-cache')||'null');}catch{}
let fxOverrides={};try{fxOverrides=JSON.parse(store.get('ledgerboard-fx-overrides')||'{}');}catch{}
let fxState=null,fxStatusText='';
const baseCurrency=()=>normalizeCurrency(prefs.currency)||normalizeCurrency(ledger?.baseCurrency)||'USD';
function currentFx(){const base=baseCurrency();
  let fx=(fxState&&fxState.base===base)?fxState:(fxCache?rebaseFx(fxCache,base):null);
  const overrides={};for(const[k,v]of Object.entries(fxOverrides)){
    const[b,c]=k.split(':');if(b===base&&Number(v)>0)overrides[c]=Number(v);}
  if(!fx&&Object.keys(overrides).length)fx={base,date:'',source:'manual',rates:{}};
  return fx?{...fx,base,overrides}:null;}
const esc=s=>String(s??'').replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
function fmt(v,code=baseCurrency()){code=normalizeCurrency(code)||baseCurrency();
  try{return new Intl.NumberFormat(undefined,{style:'currency',currency:code,currencyDisplay:'narrowSymbol'}).format(v);}
  catch{return `${code} ${Number(v).toLocaleString(undefined,{minimumFractionDigits:2,maximumFractionDigits:2})}`;}}
const toBase=(v,code)=>convertAmount(v,code,baseCurrency(),currentFx());
function toast(message,error=false){const el=$('toast');$('toast-text').textContent=message;
  el.classList.toggle('error',error);el.hidden=false;clearTimeout(toastTimer);
  toastTimer=setTimeout(()=>{el.hidden=true;},6000);}

const canSaveInPlace=()=>typeof window.showOpenFilePicker==='function'&&typeof window.showSaveFilePicker==='function';
function browserName(){const ua=navigator.userAgent||'';
  if(/Edg\//.test(ua))return 'Microsoft Edge';
  if(/Firefox\//.test(ua))return 'Firefox';
  if(/Chrome\//.test(ua)||/Chromium\//.test(ua))return 'Chrome/Chromium';
  if(/Safari\//.test(ua))return 'Safari';
  return 'This browser';}
function saveInstructionsHTML(){
  if(canSaveInPlace())return `<b>✅ ${browserName()} can save back to your file.</b>
    <ul><li>Use <b>choose a file</b> or <b>Create new book</b> and pick the file/location. Ledgerboard keeps permission to that file for this page session.</li>
    <li>New transactions, edits, bill changes, and imports then <b>auto-save into that same file</b> (unless auto-save is turned off in Settings).</li>
    <li>Drag-and-drop and downloaded files do not give write permission. If you use those, export the book CSV after changes and overwrite your file manually.</li></ul>`;
  return `<b>⚠ ${browserName()} cannot write back to a file on your computer.</b>
    <ul><li>Creating a book or exporting will <b>download a CSV</b>; it will not stay connected to that downloaded file.</li>
    <li>Transactions and bill changes made on this page exist only in the page until you use <b>Settings → Export book CSV</b> (or the orange unsaved-changes banner), then manually overwrite/replace your book file with the download.</li>
    <li>Ledgerboard will show an <b>unsaved-changes warning</b> and ask before you close/reload the page. Export before closing.</li>
    <li>For automatic save-back to the same file, open Ledgerboard in <b>Chrome or Microsoft Edge</b> and choose/create the file there.</li></ul>`;}
function renderSaveInstructions(){const html=saveInstructionsHTML();
  for(const id of ['browser-save-note','new-book-save-note']){const el=$(id);if(el)el.innerHTML=html;}
  const hint=$('new-book-save-hint');if(hint)hint.textContent=canSaveInPlace()
    ?'“Create CSV file…” lets you choose where the book goes; later changes save back to it.'
    :'“Create CSV file…” downloads the book in this browser; later changes must be exported and used to overwrite that file manually.';
  const post=$('post-save-note');if(post)post.textContent=fileHandle
    ?'This book is connected to a file: changes save back to it when auto-save is on.'
    :(canSaveInPlace()?'This book is not connected to a writable file. Choose/create it with the file picker for auto-save, or export the book CSV after changes.'
      :'This browser cannot save back automatically. Export the book CSV after changes and overwrite your book file manually.');}
function updateUnsavedBanner(){const banner=$('unsaved-banner');if(!banner)return;
  const show=unsavedChanges&&ledger&&!ledgerIsDemo;banner.hidden=!show;
  if(show){$('unsaved-text').textContent=`⚠ Unsaved changes${unsavedReason?` (${unsavedReason})`:''}. ${fileHandle?'Use “Save back to file”, or export the book CSV.':'Export the book CSV and overwrite your book file manually before closing this page.'}`;
    $('unsaved-save').hidden=!fileHandle;}}
function markUnsaved(reason='changes not saved'){if(!ledger||ledgerIsDemo)return;
  unsavedChanges=true;unsavedReason=reason;updateUnsavedBanner();}
function clearUnsaved(){unsavedChanges=false;unsavedReason='';updateUnsavedBanner();}
window.addEventListener('beforeunload',e=>{if(unsavedChanges&&ledger&&!ledgerIsDemo){
  e.preventDefault();e.returnValue='You have unsaved Ledgerboard changes. Export the book CSV before closing.';}});
function status(m,error=false){$('status').textContent=m;if(m)toast(m,error);}
function dateRange(txs){const d=txs.map(t=>t.date).filter(Boolean).sort();return d.length?`${d[0]} to ${d[d.length-1]}`:'no dates';}
function hideSetup(){$('mapper').hidden=true;$('setup').hidden=true;}
function expandSetup(){closeSettings();$('setup').hidden=false;$('setup-body').hidden=false;
  $('setup').scrollIntoView({behavior:'smooth',block:'start'});}
function load(L,label,summary=null,isDemo=false){ledger=L;normalizeScheduled(ledger);ledgerIsDemo=isDemo;selectedAccount=null;clearUnsaved();renderSaveInstructions();$('dash').hidden=false;
  populateCurrencyControls();updateMeta(label);
  renderAll();$('status').textContent='';refreshFx(false);
  if(summary){hideSetup();toast(summary);
    requestAnimationFrame(()=>$('dash').scrollIntoView({behavior:'smooth',block:'start'}));}}
function updateMeta(label){if(label)updateMeta.label=label;if(!ledger)return;
  $('meta').textContent=`${updateMeta.label||''} · ${ledger.transactions.length} transactions · ${ledger.accounts.length} accounts · base ${baseCurrency()}${ledger.baseCurrency&&ledger.baseCurrency!==baseCurrency()?` (book ${ledger.baseCurrency})`:''}`;}
function currencyOptions(selected,extra=[]){
  const codes=[...new Set([...COMMON_CURRENCIES,...extra,baseCurrency(),ledger?.baseCurrency].map(normalizeCurrency).filter(Boolean))].sort();
  return codes.map(c=>`<option value="${c}" ${c===selected?'selected':''}>${c}</option>`).join('');}
function populateCurrencyControls(){
  $('pref-currency').innerHTML=`<option value="">Book currency (${esc(ledger?.baseCurrency||'USD')})</option>`
    +currencyOptions(prefs.currency,ledgerCurrencies(ledger||{}));
  $('pref-currency').value=prefs.currency;
  $('pref-fx-auto').checked=prefs.fxAuto;
  $('csv-currency').innerHTML=currencyOptions(baseCurrency(),ledgerCurrencies(ledger||{}));
  $('p-currency').innerHTML=currencyOptions(baseCurrency(),ledgerCurrencies(ledger||{}));
  $('b-currency').innerHTML=currencyOptions(baseCurrency(),ledgerCurrencies(ledger||{}));
  $('nb-currency').innerHTML=currencyOptions(baseCurrency());
  const aaCur=$('aa-currency');if(aaCur){const prev=aaCur.value;
    aaCur.innerHTML=currencyOptions(prev||baseCurrency(),ledgerCurrencies(ledger||{}));
    aaCur.value=prev||baseCurrency();}
  $('pref-autosave').checked=prefs.autosave;$('pref-backup').checked=prefs.backup;
  renderFxSettings();}
function renderFxSettings(){
  const base=baseCurrency(),fx=currentFx();
  const foreign=ledgerCurrencies(ledger||{}).filter(c=>c!==base);
  $('fx-status').textContent=fxStatusText||(foreign.length?'':'Single-currency book — no FX needed.');
  $('fx-overrides').innerHTML=foreign.length?'<h3>Manual FX rates</h3>'+foreign.map(c=>{
    const ov=fxOverrides[`${base}:${c}`],fetched=fx?.rates?.[c];
    return `<label>1 ${base} = <input type="number" step="any" min="0" class="fx-override" data-code="${c}" value="${ov??''}" placeholder="${fetched?fetched:''}"> ${c}${fetched?` <span class="hint">(fetched ${fetched})</span>`:''}</label>`;}).join('')
    +'<p class="hint">Leave blank to use the fetched rate.</p>':'';
  document.querySelectorAll('.fx-override').forEach(inp=>inp.onchange=()=>{
    const key=`${base}:${inp.dataset.code}`,v=Number(inp.value);
    if(v>0)fxOverrides[key]=v;else delete fxOverrides[key];
    store.set('ledgerboard-fx-overrides',JSON.stringify(fxOverrides));
    fxStatusText='Manual FX rate saved.';renderAll();renderFxSettings();});}
async function refreshFx(force){
  if(!ledger)return;const base=baseCurrency();
  const foreign=ledgerCurrencies(ledger).filter(c=>c!==base);
  if(!foreign.length){fxStatusText='Single-currency book — no FX needed.';renderFxSettings();return;}
  const cached=fxCache?rebaseFx(fxCache,base):null;
  if(cached)fxState=cached;
  const fresh=cached&&cached.fetchedAt&&(Date.now()-Date.parse(cached.fetchedAt))<12*3600*1000
    &&!missingCurrencies(foreign,base,currentFx()).length;
  if(fresh&&!force){fxStatusText=`FX ${cached.source||'cached'} · ${cached.date||''} (cached).`;renderAll();renderFxSettings();return;}
  if(!prefs.fxAuto&&!force){
    fxStatusText=cached?`FX auto-fetch off — using cached rates ${cached.date||''}.`
      :'FX auto-fetch off and no cached rates — set manual rates or refresh.';
    renderAll();renderFxSettings();return;}
  fxStatusText='Fetching FX rates (currency codes only)…';renderFxSettings();
  try{const fx=await fetchFrankfurter(base,foreign);
    fxState=fx;fxCache=fx;store.set('ledgerboard-fx-cache',JSON.stringify(fx));
    const miss=missingCurrencies(foreign,base,currentFx());
    fxStatusText=`FX ${fx.source} · ${fx.date}${miss.length?` · no rate for ${miss.join(', ')} — set manual rate`:''}.`;
  }catch(e){
    fxStatusText=cached?`Offline/FX fetch failed — using last cached rates ${cached.date||''}.`
      :'FX fetch failed and no cached rates — set manual rates in Settings.';
  }
  renderAll();renderFxSettings();}
function applyTheme(){if(prefs.theme==='system')document.documentElement.removeAttribute('data-theme');
  else document.documentElement.dataset.theme=prefs.theme;$('pref-theme').value=prefs.theme;}
function closeSettings(){$('settings-menu').hidden=true;$('btn-settings').setAttribute('aria-expanded','false');}
function toggleSettings(force){const menu=$('settings-menu'),open=force??menu.hidden;
  menu.hidden=!open;$('btn-settings').setAttribute('aria-expanded',String(open));}
function renderAll(){renderAccounts();renderKPIs();renderReports();renderTx();renderForm();renderScheduled();renderAudit();}
function renderAccounts(){
  const q=$('acct-search').value.toLowerCase();const base=baseCurrency();
  const {total,totalBase,missing}=balances(ledger,currentFx(),base);
  const rows=ledger.accounts.filter(a=>accountPath(ledger,a.id).toLowerCase().includes(q))
    .sort((a,b)=>accountPath(ledger,a.id).localeCompare(accountPath(ledger,b.id)));
  $('accounts').innerHTML=rows.map(a=>{const native=displayBalance(a,total.get(a.id)||0);
    const conv=displayBalance(a,totalBase.get(a.id)||0);
    const depth=accountPath(ledger,a.id).split(':').length-1;
    const cur=normalizeCurrency(a.currency)||base;
    const main=missing.includes(cur)?fmt(native,cur):fmt(conv,base);
    const sub=cur!==base?`<div class="path">${fmt(native,cur)}${missing.includes(cur)?' · ⚠ no FX rate':''}</div>`:'';
    return `<div class="acct" data-id="${a.id}" style="margin-left:${depth*14}px"><span>${esc(a.name)} <span class="path">${cur}</span><div class="path">${esc(accountPath(ledger,a.id))}</div></span><span class="acct-bal"><b class="${conv<0?'neg':''}">${main}</b>${sub}</span></div>`;}).join('')||'<p>No accounts</p>';
  document.querySelectorAll('.acct').forEach(el=>el.onclick=()=>{selectedAccount=el.dataset.id;renderTx();
    document.querySelector('#tx-body').scrollIntoView({behavior:'smooth',block:'center'});});
}
function renderKPIs(){
  const base=baseCurrency();const {totalBase,missing}=balances(ledger,currentFx(),base);let assets=0,liab=0;
  for(const a of ledger.accounts){if(a.parentId)continue;
    if(a.type==='ASSET'||a.type==='BANK'||a.type==='CASH')assets+=totalBase.get(a.id)||0;
    if(a.type==='LIABILITY'||a.type==='CREDIT')liab+=-(totalBase.get(a.id)||0);}
  const period=reportRange();
  const inc=incomeExpenseReport(ledger,{kind:'income',from:period.from,to:period.to,fx:currentFx(),base});
  const exp=incomeExpenseReport(ledger,{kind:'expense',from:period.from,to:period.to,fx:currentFx(),base});
  $('kpis').innerHTML=`<span>Net worth <b>${fmt(assets-liab,base)}</b></span><span>Assets ${fmt(assets,base)}</span><span>Liabilities ${fmt(liab,base)}</span>`
    +`<span>Income · ${esc(period.label)} <b class="pos">${fmt(inc.total,base)}</b></span>`
    +`<span>Expenses · ${esc(period.label)} <b class="neg">${fmt(exp.total,base)}</b></span>`
    +`<span>Net <b class="${inc.total-exp.total<0?'neg':'pos'}">${fmt(inc.total-exp.total,base)}</b></span>`;
  const fx=currentFx();
  $('fx-note').textContent=missing.length?`⚠ No FX rate for ${missing.join(', ')} — those balances are excluded from ${base} totals. Refresh FX or set a manual rate in Settings.`
    :(ledgerCurrencies(ledger).length>1?`Converted to ${base}${fx?` · FX ${fx.source||''} ${fx.date||''}`:''}. Native amounts shown on accounts/register.`:'');
  const m=monthlySummary(ledger,currentFx(),base)
    .filter(r=>r.month>=period.fromMonth&&r.month<=period.toMonth),cv=$('chart'),ctx=cv.getContext('2d');
  cv.width=cv.clientWidth||700;ctx.clearRect(0,0,cv.width,cv.height);
  const max=Math.max(1,...m.map(r=>Math.max(r.income,r.expenses))),bw=cv.width/Math.max(1,m.length)/3;
  m.forEach((r,i)=>{const x=i*bw*3+8,h1=r.income/max*130,h2=r.expenses/max*130;
    ctx.fillStyle='#37d99a';ctx.fillRect(x,150-h1,bw,h1);ctx.fillStyle='#ff7a90';ctx.fillRect(x+bw+2,150-h2,bw,h2);
    ctx.fillStyle=getComputedStyle(document.documentElement).getPropertyValue('--muted').trim()||'#93a0bd';
    ctx.font='10px system-ui';ctx.fillText(r.month.slice(2),x,160);});
}

const monthAdd=(month,delta)=>{const d=new Date(Date.UTC(+month.slice(0,4),+month.slice(5,7)-1+delta,1));
  return d.toISOString().slice(0,7);};
const monthLabel=month=>new Date(month+'-02T00:00').toLocaleDateString(undefined,{month:'short',year:'numeric'});
const monthEnd=month=>{const d=new Date(Date.UTC(+month.slice(0,4),+month.slice(5,7),0));
  return d.toISOString().slice(0,10);};
function reportRange(){
  const months=[...new Set((ledger?.transactions||[]).map(t=>t.date.slice(0,7)))].sort();
  const latest=months[months.length-1]||new Date().toISOString().slice(0,7);
  const first=months[0]||latest;let fromMonth=first,toMonth=latest,label='All history';
  if(reportPeriod.type==='month'){fromMonth=toMonth=reportPeriod.value;label=monthLabel(fromMonth);}
  else if(reportPeriod.type==='year'){fromMonth=reportPeriod.value+'-01';toMonth=reportPeriod.value+'-12';label=reportPeriod.value;}
  else if(reportPeriod.type==='custom'){fromMonth=reportPeriod.from;toMonth=reportPeriod.to;
    label=monthLabel(fromMonth)+' – '+monthLabel(toMonth);}
  else switch(reportPeriod.value){
    case 'month':fromMonth=toMonth=latest;label='Latest month ('+monthLabel(latest)+')';break;
    case 'lastmonth':fromMonth=toMonth=monthAdd(latest,-1);label='Previous month ('+monthLabel(fromMonth)+')';break;
    case 'ytd':fromMonth=latest.slice(0,4)+'-01';toMonth=latest;label=latest.slice(0,4)+' year to date';break;
    case 'lastyear':{const y=String(+latest.slice(0,4)-1);fromMonth=y+'-01';toMonth=y+'-12';label=y;break;}
    case '36m':fromMonth=monthAdd(latest,-35);toMonth=latest;label='Last 36 months';break;
    case 'all':fromMonth=first;toMonth=latest;label='All history';break;
    default:fromMonth=monthAdd(latest,-11);toMonth=latest;label='Last 12 months';}
  return {fromMonth,toMonth,from:fromMonth+'-01',to:monthEnd(toMonth),label,months};}
function renderReportPanel(kind,period){
  const base=baseCurrency();
  const d=incomeExpenseReport(ledger,{kind,groupBy:reportMode[kind],
    from:period.from,to:period.to,fx:currentFx(),base});
  const rows=d.rows.slice(0,reportMode[kind]==='payee'?15:10);
  const shown=rows.reduce((a,r)=>a+r.amount,0);
  const max=Math.max(1,...rows.map(r=>Math.abs(r.amount)));
  const noun=reportMode[kind]==='payee'?'payees':'categories';
  const html=rows.map(r=>{
    const share=d.total?Math.abs(r.amount/d.total*100):0;
    const meta=`${r.count.toLocaleString()} txn${r.count===1?'':'s'} · ${share.toFixed(1)}%`;
    const attrs=r.payee?`data-report-payee="${encodeURIComponent(r.payee)}"`
      :`data-report-account="${encodeURIComponent(r.account)}"`;
    return `<button type="button" class="bar-row" ${attrs} title="${esc(r.title||r.label)}">
      <span class="bar-label">${esc(r.label)}<br><span class="hint">${meta}</span></span>
      <span class="bar"><i style="width:${Math.min(100,Math.abs(r.amount)/max*100)}%"></i></span>
      <span class="bar-amt ${r.amount<0?'neg':''}">${fmt(r.amount,base)}</span></button>`;}).join('')
    ||'<p class="hint">No data in this period.</p>';
  return html+`<div class="report-total"><span>Total · ${esc(period.label)}<br>
    <span class="hint">top ${rows.length} of ${d.rows.length.toLocaleString()} ${noun} · ${d.count.toLocaleString()} transactions · shown ${fmt(shown,base)}${d.missing?' · ⚠ '+d.missing+' split(s) excluded, no FX rate':''}</span></span>
    <b>${fmt(d.total,base)}</b></div>`;}
function renderReports(){
  if(!ledger)return;const period=reportRange();
  $('report-period-label').textContent=period.label+' · '+baseCurrency();
  const monthSel=$('report-month'),yearSel=$('report-year');
  const monthVal=reportPeriod.type==='month'?reportPeriod.value:'';
  const yearVal=reportPeriod.type==='year'?reportPeriod.value:'';
  monthSel.innerHTML='<option value="">Specific month…</option>'+period.months.slice().reverse()
    .map(m=>`<option value="${m}" ${m===monthVal?'selected':''}>${monthLabel(m)}</option>`).join('');
  yearSel.innerHTML='<option value="">Specific year…</option>'
    +[...new Set(period.months.map(m=>m.slice(0,4)))].reverse()
    .map(y=>`<option value="${y}" ${y===yearVal?'selected':''}>${y}</option>`).join('');
  $('report-range').value=reportPeriod.type==='preset'?reportPeriod.value:'';
  if(reportPeriod.type==='custom'){$('report-from').value=reportPeriod.from;$('report-to').value=reportPeriod.to;}
  else{$('report-from').value='';$('report-to').value='';}
  for(const kind of ['income','expense']){
    $('report-mode-'+kind).value=reportMode[kind];
    $('report-'+kind).innerHTML=renderReportPanel(kind,period);}
  document.querySelectorAll('[data-report-payee]').forEach(el=>el.onclick=()=>{
    const payee=decodeURIComponent(el.dataset.reportPayee);
    selectedAccount=null;txExactDesc=payee;txDateFrom=period.from;txDateTo=period.to;
    $('tx-search').value=payee;renderTx();
    $('tx-body').scrollIntoView({behavior:'smooth',block:'center'});});
  document.querySelectorAll('[data-report-account]').forEach(el=>el.onclick=()=>{
    const path=decodeURIComponent(el.dataset.reportAccount);
    const acct=ledger.accounts.find(a=>accountPath(ledger,a.id)===path);
    if(!acct)return;selectedAccount=acct.id;txExactDesc='';txDateFrom='';txDateTo='';
    $('tx-search').value='';renderTx();
    $('tx-body').scrollIntoView({behavior:'smooth',block:'center'});});}

function renderTx(){
  const q=$('tx-search').value.toLowerCase();const byId=new Map(ledger.accounts.map(a=>[a.id,a]));
  const base=baseCurrency(),fx=currentFx();let rows=[];
  if(selectedAccount){$('register-title').textContent='— '+accountPath(ledger,selectedAccount);
    const acct=byId.get(selectedAccount);let run=0,runNative=0;
    const subtree=new Set([selectedAccount]);let grew=true;
    while(grew){grew=false;for(const a of ledger.accounts)if(subtree.has(a.parentId)&&!subtree.has(a.id)){subtree.add(a.id);grew=true;}}
    for(const tx of ledger.transactions){const mine=tx.splits.filter(s=>subtree.has(s.accountId));if(!mine.length)continue;
      let rawBase=0,rawNative=0,missingFx=false;
      for(const sp of mine){const a=byId.get(sp.accountId);
        const native=splitNativeValue(sp,a,tx,fx);rawNative+=native;
        const conv=convertAmount(native,a.currency||tx.currency,base,fx);
        if(conv==null)missingFx=true;else rawBase+=conv;}
      run+=rawBase;runNative+=rawNative;
      const sign=isCreditNormal(acct)?-1:1;
      rows.push({tx,amount:sign*rawBase,balance:sign*run,nativeAmount:sign*rawNative,
        nativeBalance:sign*runNative,nativeCurrency:normalizeCurrency(acct.currency)||base,missingFx,
        counterpart:tx.splits.filter(s=>!subtree.has(s.accountId)).map(s=>accountPath(ledger,s.accountId)).join(', ')});}
    rows.reverse();
  }else{$('register-title').textContent='— all accounts';
    rows=[...ledger.transactions].reverse().map(tx=>{
      const big=tx.splits.reduce((m,s)=>Math.abs(s.value)>Math.abs(m?.value||0)?s:m,null);
      const conv=big?convertAmount(Math.abs(big.value),tx.currency,base,fx):null;
      return {tx,amount:conv??Math.abs(big?.value||0),balance:null,missingFx:conv==null,
        nativeAmount:Math.abs(big?.value||0),nativeCurrency:normalizeCurrency(tx.currency)||base,
        counterpart:tx.splits.map(s=>accountPath(ledger,s.accountId)).join(' ↔ ')};});}
  rows=rows.filter(r=>{
    if(txDateFrom&&r.tx.date<txDateFrom)return false;
    if(txDateTo&&r.tx.date>txDateTo)return false;
    if(txExactDesc){
      const desc=r.tx.description.trim().replace(/\s+/g,' ')||'(no description)';
      return desc.toLowerCase()===txExactDesc.toLowerCase();}
    return r.tx.description.toLowerCase().includes(q);}).slice(0,200);
  const filterText=txExactDesc?`Report filter: ${txExactDesc} · ${txDateFrom} to ${txDateTo}`:'';
  $('tx-filter').textContent=filterText;$('tx-filter').hidden=!filterText;
  $('tx-filter-clear').hidden=!filterText;
  $('tx-body').innerHTML=rows.map(r=>{
    const native=(r.nativeCurrency&&r.nativeCurrency!==base)
      ?`<div class="path">${fmt(r.nativeAmount,r.nativeCurrency)}${r.balance!=null?` · bal ${fmt(r.nativeBalance,r.nativeCurrency)}`:''}</div>`:'';
    return `<tr><td>${r.tx.date}</td><td>${esc(r.tx.description)}${r.missingFx?' <span class="path">⚠ no FX</span>':''}</td><td>${esc(r.counterpart)}</td>
    <td class="num ${r.amount<0?'neg':'pos'}">${fmt(r.amount,base)}${native}</td><td class="num">${r.balance==null?'':fmt(r.balance,base)}</td></tr>`;}).join('');
}
function renderForm(){
  const opts=ledger.accounts.filter(a=>!a.placeholder).sort((a,b)=>accountPath(ledger,a.id).localeCompare(accountPath(ledger,b.id)))
    .map(a=>`<option value="${a.id}">${esc(accountPath(ledger,a.id))} (${normalizeCurrency(a.currency)||baseCurrency()})</option>`).join('');
  $('p-from').innerHTML=opts;$('p-to').innerHTML=opts;$('p-date').value=new Date().toISOString().slice(0,10);
  const descs=[...new Set(ledger.transactions.map(t=>t.description))].slice(-200);
  $('desc-suggestions').innerHTML=descs.map(d=>`<option value="${esc(d)}">`).join('');
  updatePostFxNote();
}
function updatePostFxNote(){
  if(!ledger)return;const byId=new Map(ledger.accounts.map(a=>[a.id,a]));
  const cur=normalizeCurrency($('p-currency').value)||baseCurrency();
  const parts=[$('p-from').value,$('p-to').value].map(id=>byId.get(id)).filter(Boolean)
    .map(a=>normalizeCurrency(a.currency)||cur).filter(c=>c!==cur);
  const amt=Number($('p-amount').value)||0;
  $('p-fx-note').textContent=!parts.length?`Posting in ${cur}.`
    :parts.map(c=>{const conv=convertAmount(amt,cur,c,currentFx());
      return conv==null?`⚠ No FX rate ${cur}→${c}: refresh FX or set a manual rate in Settings before posting.`
        :`${fmt(amt,cur)} = ${fmt(conv,c)} for the ${c} account.`;}).join(' ');
}
function accountOptions(selected){return ledger.accounts.filter(a=>!a.placeholder)
  .sort((a,b)=>accountPath(ledger,a.id).localeCompare(accountPath(ledger,b.id)))
  .map(a=>`<option value="${a.id}" ${a.id===selected?'selected':''}>${esc(accountPath(ledger,a.id))} (${normalizeCurrency(a.currency)||baseCurrency()})</option>`).join('');}
function renderScheduled(){
  const bills=upcomingBills(ledger,new Date().toISOString().slice(0,10),60);
  const all=[...ledger.scheduled].map(b=>({...b,effectiveDate:effectiveDueDate(b),
    nominalDate:b.nextDate,shifted:effectiveDueDate(b)!==b.nextDate}))
    .sort((a,b)=>a.effectiveDate.localeCompare(b.effectiveDate));
  const row=b=>{const conv=toBase(b.amount,b.currency);
    const eff=b.effectiveDate||effectiveDueDate(b);
    const badge=b.enabled===false?' · done':eff<new Date().toISOString().slice(0,10)?' · ⚠ overdue':'';
    return `<div class="acct"><span><b>${esc(b.name)}</b>${b.autopay?' · autopay':''}${badge}
    <div class="path">next ${eff!==b.nextDate?`${b.nextDate} → ${eff} (next business day)`:eff} · ${esc(b.frequency)} · due day ${b.dueDay} · ${esc(b.accountId?accountPath(ledger,b.accountId):'?')} → ${esc(b.categoryId?accountPath(ledger,b.categoryId):'?')}${b.note?' · '+esc(b.note):''}${b.lastPaidDate?' · last paid '+b.lastPaidDate:''}</div></span>
    <span class="acct-bal"><b>${fmt(conv??b.amount,baseCurrency())}</b>${normalizeCurrency(b.currency)!==baseCurrency()?`<div class="path">${fmt(b.amount,b.currency)}</div>`:''}
    <div><button type="button" data-bill-paid="${b.id}">Mark paid</button>
    <button type="button" data-bill-edit="${b.id}">Edit</button>
    <button type="button" data-bill-del="${b.id}">Delete</button></div></span></div>`;};
  $('scheduled').innerHTML=(bills.length?'<h3>Upcoming (60 days)</h3>'+bills.map(row).join(''):'<p class="hint">No upcoming bills. Add one below.</p>')
    +(all.length>bills.length?'<h3>All bills</h3>'+all.filter(b=>!bills.some(x=>x.id===b.id)).map(row).join(''):'');
  $('b-account').innerHTML=accountOptions($('b-account').value);
  $('b-category').innerHTML=accountOptions($('b-category').value);
  if(!$('b-next').value)$('b-next').value=nextDueOnOrAfter(Number($('b-due-day').value)||1,new Date().toISOString().slice(0,10),$('b-frequency').value,$('b-business-day')?.checked?'next':'none');
  document.querySelectorAll('[data-bill-paid]').forEach(el=>el.onclick=()=>markBillPaid(el.dataset.billPaid));
  document.querySelectorAll('[data-bill-edit]').forEach(el=>el.onclick=()=>editBill(el.dataset.billEdit));
  document.querySelectorAll('[data-bill-del]').forEach(el=>el.onclick=()=>{
    const b=ledger.scheduled.find(x=>x.id===el.dataset.billDel);
    if(b&&confirm(`Delete bill “${b.name}”?`)){deleteBill(ledger,b.id);renderAll();saveBack('Bill deleted');}});
}
function editBill(id){const b=ledger.scheduled.find(x=>x.id===id);if(!b)return;
  $('b-id').value=b.id;$('b-name').value=b.name;$('b-amount').value=b.amount;
  $('b-currency').value=b.currency;$('b-account').value=b.accountId;$('b-category').value=b.categoryId;
  $('b-due-day').value=b.dueDay;$('b-frequency').value=b.frequency;$('b-next').value=b.nextDate;
  $('b-business-day').checked=b.businessDayShift==='next';$('b-autopay').checked=b.autopay;$('b-note').value=b.note;
  $('bill-form-title').textContent='Edit bill';$('b-save').textContent='Save bill';$('b-cancel').hidden=false;
  $('bill-form').scrollIntoView({behavior:'smooth',block:'center'});}
function resetBillForm(){$('bill-form').reset();$('b-id').value='';$('b-due-day').value=1;$('b-business-day').checked=true;
  $('bill-form-title').textContent='Add a bill';$('b-save').textContent='Add bill';$('b-cancel').hidden=true;
  $('b-currency').innerHTML=currencyOptions(baseCurrency(),ledgerCurrencies(ledger||{}));
  $('b-next').value=nextDueOnOrAfter(1,new Date().toISOString().slice(0,10),'monthly','next');}
async function markBillPaid(id){
  const b=ledger.scheduled.find(x=>x.id===id);if(!b)return;
  const today=new Date().toISOString().slice(0,10);
  const byId=new Map(ledger.accounts.map(a=>[a.id,a]));
  const split=(acctId,val)=>{const a=byId.get(acctId);const acctCur=normalizeCurrency(a?.currency)||b.currency;
    const q=convertAmount(val,b.currency,acctCur,currentFx());
    if(q==null)throw new Error(`no FX rate ${b.currency}→${acctCur}; refresh FX or set a manual rate`);
    return {accountId:acctId,value:val,quantity:Math.round(q*100)/100,memo:b.note||''};};
  try{
    if(prefs.backup)download(`backup-${new Date().toISOString().replace(/[:.]/g,'-')}.json`,exportJSON(ledger),'application/json');
    postTransaction(ledger,{date:today,description:b.name,currency:b.currency,
      splits:[split(b.categoryId,b.amount),split(b.accountId,-b.amount)]});
    advanceBill(ledger,id,today);renderAll();
    await saveBack(`Paid ${b.name} ${fmt(b.amount,b.currency)}`);
  }catch(e){status('Not paid: '+e.message,true);}
}
function renderAudit(){
  $('audit').innerHTML=ledger.audit.length?'<h3>Audit log</h3>'+ledger.audit.slice(-10).reverse()
    .map(a=>`<div class="hint">${esc(a.at)} · ${esc(a.action)} · ${esc(a.description||'')}</div>`).join(''):'';
}
function serializeBook(){
  if(fileFormat==='csv')return {text:exportBookCSV(ledger),type:'text/csv'};
  if(fileFormat==='json')return {text:exportJSON(ledger),type:'application/json'};
  return {text:exportGnuCashXML(ledger),type:'application/xml'};}
async function rememberFile(file){fileMeta=file?{name:file.name,lastModified:file.lastModified,size:file.size}:null;}
// Write the book straight back to the file it was opened/created from.
// Conflict check: if the file changed on disk since we last saw it, ask first.
async function saveBack(reason='Saved',force=false){
  if(!ledger||ledgerIsDemo)return false;
  if(!fileHandle){markUnsaved(reason);renderSaveInstructions();if(force)status(reason+' — this browser/book is not connected to a writable file; export the book CSV and overwrite your file manually.',true);return false;}
  if(!prefs.autosave&&!force){markUnsaved(reason);status(reason+' — auto-save is off; use “Save back to file” to persist.',true);return false;}
  try{
    const current=await fileHandle.getFile();
    if(fileMeta&&(current.lastModified!==fileMeta.lastModified||current.size!==fileMeta.size)){
      if(!confirm(`“${current.name}” changed on disk since Ledgerboard last read it. Overwrite it with the current book?`)){
        markUnsaved(reason);status('Save-back cancelled — file on disk left untouched.',true);return false;}}
    if(pendingRaw&&prefs.backup){ // first conversion of an imported bank CSV
      download(`backup-original-${current.name}`,pendingRaw,'text/csv');}
    pendingRaw=null;
    const {text}=serializeBook();
    const w=await fileHandle.createWritable();await w.write(text);await w.close();
    await rememberFile(await fileHandle.getFile());
    $('btn-save-file').hidden=false;
    clearUnsaved();renderSaveInstructions();status(`${reason} · saved to ${current.name}.`);return true;
  }catch(e){markUnsaved(reason);status('Save-back failed: '+e.message+' — export the book CSV from Settings to persist.',true);return false;}
}
async function openFile(file,handle=null){
  fileHandle=handle;$('btn-save-file').hidden=!handle;renderSaveInstructions();await rememberFile(file);
  try{
    if(/\.csv$/i.test(file.name)){
      const raw=await file.text();const book=parseBookCSV(raw);
      if(book){fileFormat='csv';pendingRaw=null;
        load(book,book.name||file.name,`✅ Opened ${file.name}: ${book.transactions.length} transactions · ${book.accounts.length} accounts · ${book.scheduled.length} bills. Changes save back to this file.`);
        return;}
      pendingCSV=parseCSV(raw);pendingRaw=raw;expandSetup();showMapper();
      status(`CSV loaded: ${pendingCSV.rows.length} rows — not imported yet. Check the column mapping and “Import to account”, then click Import CSV.${handle?' Importing will write the book back to this same file (original backed up first).':''}`);return;}
    const text=await readMaybeGzip(file);
    const isJson=/\.json$/i.test(file.name)||text.trim().startsWith('{');
    fileFormat=isJson?'json':'gnucash';pendingRaw=null;
    const L=isJson?JSON.parse(text):parseGnuCashXML(text);
    load(L,L.name||file.name,`✅ Imported ${file.name}: ${L.transactions.length} transactions · ${L.accounts.length} accounts · ${dateRange(L.transactions)} · 0 duplicates skipped.`);
  }catch(e){expandSetup();status('Could not open file: '+e.message,true);}
}
function updateCsvAccountHint(){
  const mapped=Number($('map-account')?.value??-1)>=0;
  $('csv-account-hint').textContent=mapped
    ?'An Account column is mapped: each row imports to the account named in that column. Rows with a blank account use the “Import to account” choice above.'
    :'Applies to every row, unless an Account column is mapped above — mapped row values then override this choice.';
}
function populateCsvAccounts(){
  const sel=$('csv-account'),previous=sel.value;
  const accounts=(ledger?.accounts||[]).filter(a=>!a.placeholder)
    .map(a=>({path:accountPath(ledger,a.id),type:String(a.type||'').toUpperCase()}))
    .filter(a=>a.path).sort((a,b)=>a.path.localeCompare(b.path));
  sel.innerHTML=accounts.map(a=>`<option value="${esc(a.path)}">${esc(a.path)}</option>`).join('')
    +'<option value="__new__">+ Create new account…</option>';
  const preferred=[previous,'Assets:Checking',
    accounts.find(a=>['BANK','CASH'].includes(a.type))?.path,
    accounts.find(a=>a.type==='ASSET')?.path,accounts[0]?.path]
    .find(p=>p&&[...sel.options].some(o=>o.value===p));
  sel.value=preferred||'__new__';
  $('csv-new-account-wrap').hidden=sel.value!=='__new__';
}
function showMapper(){
  $('mapper').hidden=false;const g=guessMapping(pendingCSV.headers);
  const sel=(key,label)=>`<label>${label} <select id="map-${key}"><option value="-1">—</option>${pendingCSV.headers.map((h,i)=>`<option value="${i}" ${g[key]===i?'selected':''}>${esc(h)}</option>`).join('')}</select></label>`;
  $('mapper-fields').innerHTML=['date','description','amount','debit','credit','account','category'].map(k=>sel(k,k)).join(' ');
  populateCsvAccounts();updateCsvAccountHint();
  $('csv-preview').textContent=pendingCSV.rows.slice(0,5).map(r=>r.join(' | ')).join('\n');
}
$('csv-account').onchange=()=>{const isNew=$('csv-account').value==='__new__';
  $('csv-new-account-wrap').hidden=!isNew;if(isNew)$('csv-new-account').focus();};
$('mapper-fields').addEventListener('change',e=>{if(e.target.id==='map-account')updateCsvAccountHint();});
$('csv-import').onclick=()=>{
  try{
    if(!pendingCSV)throw new Error('choose a CSV file first');
    const mapping={};for(const k of ['date','description','amount','debit','credit','account','category'])mapping[k]=Number($('map-'+k).value);
    if(mapping.date<0||mapping.description<0)throw new Error('map the Date and Description columns');
    if(mapping.amount<0&&mapping.debit<0&&mapping.credit<0)throw new Error('map an Amount column, or Debit/Credit columns');
    const importTo=$('csv-account').value==='__new__'
      ?$('csv-new-account').value.split(':').map(s=>s.trim()).filter(Boolean).join(':')
      :$('csv-account').value;
    if(!importTo)throw new Error('choose an “Import to account”, or enter a new account path');
    // Append to a book the user opened/imported; demo data is never polluted —
    // importing over the demo starts a fresh ledger containing only the CSV.
    const baseLedger=(ledger&&!ledgerIsDemo)?JSON.parse(JSON.stringify(ledger)):undefined;
    const {ledger:L,added,skipped}=csvToTransactions(pendingCSV,mapping,
      {ledger:baseLedger,defaultAccount:importTo,flipSign:$('csv-flip').checked,
       currency:$('csv-currency').value,fx:currentFx()});
    const dup=skipped.filter(x=>x.reason==='duplicate').length,other=skipped.length-dup;
    if(!added.length)throw new Error(`no transactions imported (${dup} duplicates, ${other} unreadable rows skipped) — check the column mapping, account, and sign`);
    const touched=new Set(added.flatMap(t=>t.splits.map(x=>x.accountId))).size;
    pendingCSV=null;fileFormat='csv';
    load(L,L.name||'CSV import',`✅ CSV imported to ${importTo}: ${added.length} transactions · ${touched} accounts touched (${L.accounts.length} total) · ${dateRange(added)} · ${dup} duplicates skipped${other?` · ${other} other rows skipped`:''}.`);
    saveBack('CSV imported');
  }catch(e){expandSetup();$('mapper').hidden=false;status('CSV import failed: '+e.message,true);}
};
async function pick(){
  if(window.showOpenFilePicker){try{const [h]=await showOpenFilePicker({types:[{description:'Ledger files',accept:{'application/octet-stream':['.gnucash','.xml','.csv','.json']}}]});
    openFile(await h.getFile(),h);return;}catch(e){if(e.name==='AbortError')return;}}
  $('file-input').click();
}
$('btn-settings').onclick=e=>{e.stopPropagation();toggleSettings();};
$('settings-menu').onclick=e=>e.stopPropagation();
document.addEventListener('click',e=>{if(!$('settings-menu').hidden&&!e.target.closest('.settings-wrap'))closeSettings();});
document.addEventListener('keydown',e=>{if(e.key==='Escape'){closeSettings();$('toast').hidden=true;}});
$('menu-setup').onclick=expandSetup;
$('btn-open').onclick=()=>{closeSettings();pick();};$('btn-open2').onclick=pick;
$('file-input').onchange=e=>e.target.files[0]&&openFile(e.target.files[0]);
function loadSample(){closeSettings();clearUnsaved();fileHandle=null;fileFormat=null;fileMeta=null;pendingRaw=null;pendingCSV=null;$('btn-save-file').hidden=true;
  $('acct-search').value='';$('tx-search').value='';hideSetup();
  load(sampleLedger(),'Sample data (fictional)','Sample data loaded. Import or create a book to use your own data.',true);}
$('btn-demo').onclick=loadSample;$('btn-sample').onclick=loadSample;
$('pref-theme').onchange=e=>{prefs.theme=e.target.value;store.set('ledgerboard-theme',prefs.theme==='system'?'':prefs.theme);
  applyTheme();if(ledger)renderKPIs();};
$('bill-form').onsubmit=e=>{e.preventDefault();if(!ledger)return;
  try{const bill=upsertBill(ledger,{id:$('b-id').value||undefined,name:$('b-name').value,
    amount:Number($('b-amount').value),currency:$('b-currency').value,
    accountId:$('b-account').value,categoryId:$('b-category').value,
    dueDay:Number($('b-due-day').value),frequency:$('b-frequency').value,
    nextDate:$('b-next').value,businessDayShift:$('b-business-day').checked?'next':'none',autopay:$('b-autopay').checked,note:$('b-note').value});
    resetBillForm();renderAll();saveBack(`Bill saved: ${bill.name}`);
  }catch(err){status('Bill not saved: '+err.message,true);}};
$('b-cancel').onclick=resetBillForm;
for(const id of ['b-due-day','b-frequency','b-business-day'])document.addEventListener('change',e=>{
  if(e.target.id===id&&!$('b-id').value)
    $('b-next').value=nextDueOnOrAfter(Number($('b-due-day').value)||1,new Date().toISOString().slice(0,10),$('b-frequency').value,$('b-business-day')?.checked?'next':'none');});
function openNewBook(){
  try{closeSettings();
    $('nb-currency').innerHTML=currencyOptions(baseCurrency());
    const d=$('new-book-dialog');
    if(d.open)return;
    if(typeof d.showModal==='function')d.showModal();else d.setAttribute('open','');
    $('nb-name').focus();$('nb-name').select();
  }catch(err){toast('Could not open the new-book wizard: '+err.message,true);}}
$('btn-new-book').onclick=openNewBook;$('btn-new-book2').onclick=openNewBook;
$('nb-cancel').onclick=()=>$('new-book-dialog').close();
let aaTypeTouched=false;
function openAddAccount(){
  try{closeSettings();if(!ledger){toast('Open or create a book first.',true);return;}
    aaTypeTouched=false;
    const parents=[...ledger.accounts].sort((a,b)=>accountPath(ledger,a.id).localeCompare(accountPath(ledger,b.id)));
    $('aa-parent').innerHTML='<option value="">— No parent (top level / full path) —</option>'
      +parents.map(a=>`<option value="${a.id}">${esc(accountPath(ledger,a.id))}${a.placeholder?' (group)':''}</option>`).join('');
    $('aa-parent').value=selectedAccount||'';
    $('aa-name').value='';$('aa-opening').value='';
    $('aa-opening-date').value=new Date().toISOString().slice(0,10);
    $('aa-currency').innerHTML=currencyOptions(baseCurrency(),ledgerCurrencies(ledger));
    $('aa-currency').value=baseCurrency();
    const root=selectedAccount?accountPath(ledger,selectedAccount).split(':')[0]:'Assets';
    $('aa-type').value=inferAccountType(root)==='ASSET'?'BANK':inferAccountType(root);
    const d=$('add-account-dialog');
    if(typeof d.showModal==='function'){if(!d.open)d.showModal();}else d.setAttribute('open','');
    $('aa-name').focus();
  }catch(err){toast('Could not open Add account: '+err.message,true);}}
$('btn-add-account').onclick=openAddAccount;
$('btn-add-account-menu').onclick=openAddAccount;
$('aa-cancel').onclick=()=>$('add-account-dialog').close();
$('aa-type').onchange=()=>{aaTypeTouched=true;};
$('aa-parent').onchange=()=>{if(aaTypeTouched||!ledger)return;
  const p=ledger.accounts.find(a=>a.id===$('aa-parent').value);
  const root=p?accountPath(ledger,p.id).split(':')[0]:($('aa-name').value.split(':')[0]||'Assets');
  $('aa-type').value=inferAccountType(root)==='ASSET'?'BANK':inferAccountType(root);};
$('aa-name').oninput=()=>{if(aaTypeTouched||$('aa-parent').value)return;
  const root=$('aa-name').value.split(':')[0];
  if($('aa-name').value.includes(':'))$('aa-type').value=inferAccountType(root)==='ASSET'?'BANK':inferAccountType(root);};
$('add-account-form').onsubmit=async e=>{e.preventDefault();if(!ledger)return;
  const snapshot=JSON.stringify({accounts:ledger.accounts,transactions:ledger.transactions,audit:ledger.audit});
  try{
    const currency=normalizeCurrency($('aa-currency').value);
    if(!currency)throw new Error('pick a currency for the new account');
    const {account,path,createdParents,transaction}=addAccount(ledger,{
      name:$('aa-name').value,parentId:$('aa-parent').value||null,
      type:$('aa-type').value,currency,
      openingBalance:$('aa-opening').value===''?0:Number($('aa-opening').value),
      openingDate:$('aa-opening-date').value||undefined,fx:currentFx()});
    $('add-account-dialog').close();
    selectedAccount=account.id;populateCurrencyControls();updateMeta();renderAll();refreshFx(false);
    const note=`Account added: ${path} (${currency})`
      +(createdParents.length?` · created parent${createdParents.length>1?'s':''} ${createdParents.join(', ')}`:'')
      +(transaction?` · opening balance ${fmt(Math.abs(transaction.splits[0].value),currency)} posted`:'');
    if(ledgerIsDemo)toast('✅ '+note+' (demo data — not saved to a file).');
    else await saveBack(note);
  }catch(err){
    const s=JSON.parse(snapshot);ledger.accounts=s.accounts;ledger.transactions=s.transactions;ledger.audit=s.audit;
    toast('Account not added: '+err.message,true);}};
function buildNewBook(){
  const name=$('nb-name').value.trim()||'My finances';
  const currency=normalizeCurrency($('nb-currency').value)||'USD';
  const L=emptyLedger();L.name=name;L.baseCurrency=currency;
  for(const line of $('nb-accounts').value.split(/\r?\n/)){
    const path=line.trim();if(!path)continue;
    const type=path.startsWith('Expenses')?'EXPENSE':path.startsWith('Income')?'INCOME'
      :path.startsWith('Liabilities')?'LIABILITY':path.startsWith('Equity')?'EQUITY':'BANK';
    ensureAccount(L,path,type,currency);}
  if(!L.accounts.length)throw new Error('add at least one account');
  L.audit.push({at:new Date().toISOString(),action:'book-created',description:name});
  const slug=name.toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'')||'ledgerboard-book';
  return {L,name,slug};}
function downloadNewBook({L,name,slug},why){
  fileHandle=null;fileFormat='csv';fileMeta=null;pendingRaw=null;
  load(L,name);hideSetup();$('new-book-dialog').close();
  download(`${slug}.csv`,exportBookCSV(L),'text/csv');
  renderSaveInstructions();toast(`✅ New book downloaded as ${slug}.csv (${why}). This browser cannot write later changes into that file automatically: after adding transactions/bills, export the book CSV and overwrite it manually.`);}
$('nb-download').onclick=()=>{
  try{downloadNewBook(buildNewBook(),'download chosen instead of save-in-place');}
  catch(err){toast('New book not created: '+err.message,true);}};
$('new-book-form').onsubmit=async e=>{e.preventDefault();
  let book;
  try{book=buildNewBook();}
  catch(err){toast('New book not created: '+err.message,true);return;}
  const {L,name,slug}=book;
  if(typeof window.showSaveFilePicker!=='function'){
    downloadNewBook(book,'this browser has no save-file picker, so it cannot write in place');return;}
  let handle;
  try{handle=await showSaveFilePicker({suggestedName:`${slug}.csv`,
    types:[{description:'Ledgerboard CSV book',accept:{'text/csv':['.csv']}}]});}
  catch(err){
    if(err.name==='AbortError'){ // user cancelled the picker: keep wizard + values, no download
      toast('Save cancelled — no file created. Adjust the book, try Create again, or use “Download CSV instead”.',true);
      return;}
    toast('Save picker failed: '+err.message+' — downloading the book instead.',true);
    downloadNewBook(book,'save picker failed');return;}
  try{
    fileHandle=handle;fileFormat='csv';pendingRaw=null;fileMeta=null;
    load(L,name);hideSetup();$('new-book-dialog').close();
    const ok=await saveBack(`New book “${name}” created`,true);
    if(ok)toast(`✅ New book created: ${handle.name}. Add transactions or bills — changes save back to that file.`);
    else toast('Book opened, but the first save failed — use Settings → Export CSV to persist it.',true);
  }catch(err){toast('New book not created: '+err.message,true);}};
$('pref-currency').onchange=e=>{prefs.currency=normalizeCurrency(e.target.value);
  store.set('ledgerboard-base-currency',prefs.currency);store.set('ledgerboard-currency','');
  fxState=fxCache?rebaseFx(fxCache,baseCurrency()):null;
  if(ledger){updateMeta();populateCurrencyControls();renderAll();refreshFx(false);}};
$('pref-autosave').onchange=e=>{prefs.autosave=e.target.checked;
  store.set('ledgerboard-autosave',prefs.autosave?'1':'0');};
$('pref-backup').onchange=e=>{prefs.backup=e.target.checked;
  store.set('ledgerboard-backup',prefs.backup?'1':'0');};
$('pref-fx-auto').onchange=e=>{prefs.fxAuto=e.target.checked;
  store.set('ledgerboard-fx-auto',prefs.fxAuto?'1':'0');refreshFx(false);};
$('btn-fx-refresh').onclick=()=>refreshFx(true);
for(const id of ['p-currency','p-from','p-to','p-amount'])
  document.addEventListener('change',e=>{if(e.target.id===id)updatePostFxNote();});
document.addEventListener('input',e=>{if(e.target.id==='p-amount')updatePostFxNote();});
$('btn-reset-layout').onclick=()=>{closeSettings();selectedAccount=null;txExactDesc='';txDateFrom='';txDateTo='';$('acct-search').value='';$('tx-search').value='';
  if(ledger)renderAll();window.scrollTo({top:0,behavior:'smooth'});toast('Layout reset.');};
$('btn-about').onclick=()=>{closeSettings();const d=$('about-dialog');
  if(typeof d.showModal==='function')d.showModal();else d.setAttribute('open','');};
$('toast-close').onclick=()=>{$('toast').hidden=true;};
const drop=$('drop');drop.ondragover=e=>{e.preventDefault();drop.classList.add('over');};
drop.ondragleave=()=>drop.classList.remove('over');
drop.ondrop=e=>{e.preventDefault();drop.classList.remove('over');const f=e.dataTransfer.files[0];if(f)openFile(f);};
$('report-range').onchange=e=>{if(!e.target.value||!ledger)return;
  reportPeriod={type:'preset',value:e.target.value};renderKPIs();renderReports();};
$('report-month').onchange=e=>{if(!e.target.value||!ledger)return;
  reportPeriod={type:'month',value:e.target.value};renderKPIs();renderReports();};
$('report-year').onchange=e=>{if(!e.target.value||!ledger)return;
  reportPeriod={type:'year',value:e.target.value};renderKPIs();renderReports();};
const reportCustom=()=>{const from=$('report-from').value,to=$('report-to').value;
  if(!from||!to||!ledger)return;
  reportPeriod={type:'custom',from:from<=to?from:to,to:from<=to?to:from};
  renderKPIs();renderReports();};
$('report-from').onchange=reportCustom;$('report-to').onchange=reportCustom;
for(const kind of ['income','expense'])
  $('report-mode-'+kind).onchange=e=>{reportMode[kind]=e.target.value;if(ledger)renderReports();};
$('tx-filter-clear').onclick=()=>{txExactDesc='';txDateFrom='';txDateTo='';
  $('tx-search').value='';if(ledger)renderTx();};
$('acct-search').oninput=()=>ledger&&renderAccounts();
$('tx-search').oninput=()=>{txExactDesc='';ledger&&renderTx();};
$('post-form').onsubmit=e=>{e.preventDefault();if(!ledger)return;
  if(prefs.backup)download(`backup-${new Date().toISOString().replace(/[:.]/g,'-')}.json`,exportJSON(ledger),'application/json');
  const amount=Number($('p-amount').value);
  const cur=normalizeCurrency($('p-currency').value)||baseCurrency();
  const byId=new Map(ledger.accounts.map(a=>[a.id,a]));
  const split=(id,val)=>{const a=byId.get(id);const acctCur=normalizeCurrency(a?.currency)||cur;
    const q=convertAmount(val,cur,acctCur,currentFx());
    if(q==null)throw new Error(`no FX rate ${cur}→${acctCur}; refresh FX or set a manual rate in Settings`);
    return {accountId:id,value:val,quantity:Math.round(q*100)/100};};
  try{postTransaction(ledger,{date:$('p-date').value,description:$('p-desc').value,currency:cur,splits:[
    split($('p-to').value,amount),split($('p-from').value,-amount)]});
    renderAll();saveBack('Posted');
  }catch(err){status('Not posted: '+err.message,true);}};
$('btn-undo').onclick=()=>{const tx=ledger&&undoLast(ledger);if(tx){renderAll();saveBack('Undid: '+tx.description);}};
$('btn-save-file').onclick=()=>saveBack('Saved',true);
function exportBookCSVFile(){if(!ledger)return;const slug=(ledger.name||'ledgerboard-book').toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'')||'ledgerboard-book';
  download(`${slug}.csv`,exportBookCSV(ledger),'text/csv');clearUnsaved();
  toast('✅ Book CSV exported. If your browser downloaded it separately, overwrite/replace your previous book file with this download.');}
$('exp-book-csv').onclick=()=>{closeSettings();exportBookCSVFile();};
$('unsaved-export').onclick=exportBookCSVFile;
$('unsaved-save').onclick=()=>saveBack('Saved',true);
$('exp-csv').onclick=()=>{closeSettings();if(ledger)download('transactions.csv',exportCSV(ledger),'text/csv');};
$('exp-json').onclick=()=>{closeSettings();if(ledger)download('ledger.json',exportJSON(ledger),'application/json');};
$('exp-gnc').onclick=()=>{closeSettings();if(ledger)download('book.gnucash.xml',exportGnuCashXML(ledger),'application/xml');};
applyTheme();renderSaveInstructions();populateCurrencyControls();
$('dash').hidden=true;$('setup').hidden=false;$('meta').textContent='Local-first · create or import a book to get started';
