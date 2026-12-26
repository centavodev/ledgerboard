import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';
import {sampleLedger} from '../app/js/sample.js';
import {parseGnuCashXML,parseCSV,guessMapping,csvToTransactions} from '../app/js/parsers.js';
import {exportCSV,exportJSON,exportGnuCashXML} from '../app/js/exporters.js';
import {balances,postTransaction,undoLast,ensureAccount,accountPath,incomeExpenseReport} from '../app/js/ledger.js';

test('sample ledger balances and every transaction balances',()=>{
  const L=sampleLedger();assert.ok(L.transactions.length>30);
  for(const tx of L.transactions)assert.ok(Math.abs(tx.splits.reduce((a,s)=>a+s.value,0))<0.005,tx.description);
  const {total}=balances(L);assert.ok([...total.values()].some(v=>v>0));
});
test('GnuCash XML round-trip preserves accounts/transactions/totals',()=>{
  const L=sampleLedger();const back=parseGnuCashXML(exportGnuCashXML(L));
  assert.equal(back.transactions.length,L.transactions.length);
  assert.equal(back.accounts.length,L.accounts.length);
  const sum=x=>x.transactions.reduce((a,t)=>a+t.splits.reduce((b,s)=>b+Math.abs(s.value),0),0);
  assert.ok(Math.abs(sum(back)-sum(L))<0.01);
});
test('example files parse',()=>{
  const xml=fs.readFileSync(new URL('../examples/sample.gnucash.xml',import.meta.url),'utf8');
  assert.ok(parseGnuCashXML(xml).transactions.length>30);
  const json=JSON.parse(fs.readFileSync(new URL('../examples/sample-ledger.json',import.meta.url),'utf8'));
  assert.ok(json.transactions.length>30);
});
test('CSV mapper imports and dedupes',()=>{
  const csv=fs.readFileSync(new URL('../examples/bank-export.csv',import.meta.url),'utf8');
  const parsed=parseCSV(csv);const mapping=guessMapping(parsed.headers);
  const first=csvToTransactions(parsed,mapping,{});
  assert.equal(first.added.length,3);
  const second=csvToTransactions(parsed,mapping,{ledger:first.ledger});
  assert.equal(second.added.length,0);assert.equal(second.skipped.length,3);
});
test('CSV import to specific account; account column overrides, blank falls back',()=>{
  const csv='Date,Description,Amount,Account,Category\n'
    +'2026-06-01,Cafe,-12,,Expenses:Dining\n'
    +'2026-06-02,Market,-40,Liabilities:Card,Expenses:Groceries\n';
  const parsed=parseCSV(csv);const mapping=guessMapping(parsed.headers);
  const {ledger:L,added}=csvToTransactions(parsed,mapping,{defaultAccount:'Assets:Savings:Rainy Day'});
  assert.equal(added.length,2);
  const paths=added.map(t=>accountPath(L,t.splits[0].accountId));
  assert.deepEqual(paths,['Assets:Savings:Rainy Day','Liabilities:Card']);
  // appending to an existing book keeps its transactions and dedupes
  const again=csvToTransactions(parsed,mapping,{ledger:L,defaultAccount:'Assets:Savings:Rainy Day'});
  assert.equal(again.added.length,0);assert.equal(L.transactions.length,2);
});
test('exports contain data',()=>{
  const L=sampleLedger();assert.match(exportCSV(L),/Monthly salary/);
  assert.equal(JSON.parse(exportJSON(L)).transactions.length,L.transactions.length);
});
test('direct post + undo + idempotency',()=>{
  const L=sampleLedger();const a=ensureAccount(L,'Assets:Checking'),b=ensureAccount(L,'Expenses:Dining');
  const n=L.transactions.length;
  const tx=postTransaction(L,{date:'2026-07-01',description:'Test cafe',splits:[{accountId:b.id,value:12},{accountId:a.id,value:-12}]});
  assert.equal(L.transactions.length,n+1);
  assert.throws(()=>postTransaction(L,{id:tx.id,date:'2026-07-01',description:'dup',splits:tx.splits}),/duplicate/);
  assert.equal(undoLast(L).id,tx.id);assert.equal(L.transactions.length,n);
  assert.throws(()=>postTransaction(L,{date:'2026-07-01',description:'bad',splits:[{accountId:b.id,value:12},{accountId:a.id,value:-11}]}),/balance/);
});

test('import hides setup, settings menu organizes actions, generic examples',()=>{
  const html=fs.readFileSync(new URL('../app/index.html',import.meta.url),'utf8');
  const app=fs.readFileSync(new URL('../app/js/app.js',import.meta.url),'utf8');
  assert.doesNotMatch(html,/import-summary|Import another \/ Change file/);
  assert.match(html,/id="btn-settings"[^>]*>⚙ Settings/);
  for(const label of ['Setup / import','Export book CSV','Theme','Base currency','Load sample data','Reset layout','About / privacy'])
    assert.match(html,new RegExp(label.replace('/','\\/')));
  assert.match(html,/id="toast"/);
  assert.match(app,/function hideSetup\(\)\{\$\('mapper'\)\.hidden=true;\$\('setup'\)\.hidden=true;\}/);
  assert.match(app,/hideSetup\(\);toast\(summary\)/);assert.match(app,/duplicates skipped/);
  assert.match(html,/Import to account <select id="csv-account">/);
  assert.doesNotMatch(html,/Default account/);
  assert.match(html,/id="csv-new-account"/);
  assert.match(app,/Create new account/);assert.match(app,/populateCsvAccounts/);
  assert.match(app,/CSV import failed:/);assert.match(app,/not imported yet/);
  assert.match(app,/scrollIntoView/);
  assert.match(html,/id="btn-sample"[^>]*>Load sample data/);
  assert.doesNotMatch(app,/^load\(sampleLedger/m);
  assert.match(app,/\$\('dash'\)\.hidden=true;\$\('setup'\)\.hidden=false/);
  const all=['../examples/bank-export.csv','../examples/sample-transactions.csv','../app/js/sample.js']
    .map(f=>fs.readFileSync(new URL(f,import.meta.url),'utf8')).join(' ').toLowerCase();
  assert.match(all,/market basket/);
});

import {convertAmount,fetchFrankfurter,rebaseFx,missingCurrencies} from '../app/js/fx.js';
import {monthlySummary,ledgerCurrencies} from '../app/js/ledger.js';
test('FX convert, override, rebase, missing',()=>{
  const fx={base:'USD',rates:{EUR:0.5,PHP:50},overrides:{PHP:60}};
  assert.equal(convertAmount(100,'USD','EUR',fx),50);
  assert.equal(convertAmount(50,'EUR','USD',fx),100);
  assert.equal(convertAmount(100,'USD','PHP',fx),6000); // manual override wins
  assert.equal(convertAmount(10,'EUR','PHP',fx),1200);
  assert.equal(convertAmount(10,'EUR','BRL',fx),null);
  assert.deepEqual(missingCurrencies(['USD','EUR','BRL'],'USD',fx),['BRL']);
  const rebased=rebaseFx({base:'USD',rates:{EUR:0.5,PHP:50}},'EUR');
  assert.equal(rebased.rates.PHP,100);assert.equal(rebased.rates.USD,2);
});
test('Frankfurter fetch sends only currency codes',async()=>{
  let seen='';
  const fx=await fetchFrankfurter('php',['USD','EUR','PHP'],async url=>{seen=url;
    return {ok:true,json:async()=>({date:'2026-12-24',base:'PHP',rates:{USD:0.017,EUR:0.016}})};});
  assert.equal(seen,'https://api.frankfurter.dev/v1/latest?base=PHP&symbols=EUR,USD');
  assert.equal(fx.rates.USD,0.017);assert.equal(fx.date,'2026-12-24');
  await assert.rejects(()=>fetchFrankfurter('USD',['EUR'],async()=>({ok:false,status:503})),/503/);
});
test('multicurrency balances/KPIs convert to base, native preserved',()=>{
  const L=sampleLedger();
  assert.ok(ledgerCurrencies(L).includes('EUR'));
  const fx={base:'USD',rates:{EUR:0.5}}; // 1 USD = 0.5 EUR, so EUR 3900 = USD 7800
  const {own,totalBase,missing}=balances(L,fx,'USD');
  const euro=L.accounts.find(a=>a.name==='Euro Savings');
  assert.equal(own.get(euro.id),3900);
  assert.equal(totalBase.get(euro.id),7800);
  assert.deepEqual(missing,[]);
  const noFx=balances(L,null,'USD');assert.deepEqual(noFx.missing,['EUR']);
  const jan=monthlySummary(L,fx,'USD').find(r=>r.month==='2026-01');
  assert.equal(jan.income,4200+1300); // salary + EUR650 freelance converted
});
test('CSV import currency sets account/tx currency and quantity via FX',()=>{
  const csv='Date,Description,Amount,Category\n2026-06-01,Cafe,-12,Expenses:Dining\n';
  const parsed=parseCSV(csv);const mapping=guessMapping(parsed.headers);
  const fx={base:'USD',rates:{EUR:0.5}};
  const {ledger:L,added}=csvToTransactions(parsed,mapping,
    {defaultAccount:'Assets:Checking',currency:'EUR',fx});
  assert.equal(added[0].currency,'EUR');
  const acct=L.accounts.find(a=>a.name==='Checking');assert.equal(acct.currency,'EUR');
  assert.equal(added[0].splits[0].quantity,-12);
  // existing USD account receiving EUR import: quantity converted
  const L2=sampleLedger();
  const r2=csvToTransactions(parsed,mapping,{ledger:L2,defaultAccount:'Assets:Checking',currency:'EUR',fx});
  assert.equal(r2.added[0].splits[0].value,-12);
  assert.equal(r2.added[0].splits[0].quantity,-24);
});
test('settings base currency + FX UI present',()=>{
  const html=fs.readFileSync(new URL('../app/index.html',import.meta.url),'utf8');
  const app=fs.readFileSync(new URL('../app/js/app.js',import.meta.url),'utf8');
  for(const label of ['Base currency','Auto-fetch FX rates','Refresh FX rates now','Import currency'])
    assert.match(html,new RegExp(label));
  assert.match(html,/only currency codes/);
  assert.match(app,/fetchFrankfurter/);assert.match(app,/ledgerboard-fx-cache/);
  assert.match(app,/ledgerboard-fx-overrides/);assert.match(app,/Offline\/FX fetch failed/);
});

import {parseBookCSV} from '../app/js/parsers.js';
import {exportBookCSV} from '../app/js/exporters.js';
import {normalizeScheduled,upsertBill,deleteBill,upcomingBills,advanceBill,addFrequency,nextDueOnOrAfter} from '../app/js/scheduler.js';
import {emptyLedger} from '../app/js/ledger.js';
test('book CSV round-trip is lossless incl bills/accounts/audit',()=>{
  const L=sampleLedger();normalizeScheduled(L);
  const checking=L.accounts.find(a=>a.name==='Checking');
  const rent=L.accounts.find(a=>a.name==='Rent');
  upsertBill(L,{name:'Internet',amount:59.99,currency:'USD',accountId:checking.id,
    categoryId:rent.id,dueDay:31,frequency:'monthly',nextDate:'2026-01-31',autopay:true,note:'fiber'});
  const text=exportBookCSV(L);
  assert.match(text,/^# ledgerboard-meta:/m);assert.match(text,/^date,description,account,amount/m);
  const back=parseBookCSV(text);
  assert.equal(back.transactions.length,L.transactions.length);
  assert.equal(back.accounts.length,L.accounts.length);
  assert.equal(back.scheduled.length,L.scheduled.length);
  const bill=back.scheduled.find(b=>b.name==='Internet');
  assert.equal(bill.amount,59.99);assert.equal(bill.autopay,true);assert.equal(bill.note,'fiber');
  assert.equal(bill.accountId,checking.id);
  const euro=back.accounts.find(a=>a.name==='Euro Savings');assert.equal(euro.currency,'EUR');
  assert.equal(parseBookCSV('Date,Description,Amount\n2026-01-01,X,-1\n'),null);
  // plain CSV parsers still see only data rows
  const parsed=parseCSV(text);assert.equal(parsed.headers[0],'date');
  assert.equal(parsed.rows.length,L.transactions.reduce((a,t)=>a+t.splits.length,0));
});
test('bill scheduler CRUD, upcoming, advance incl month-end clamp',()=>{
  const L=emptyLedger();
  const a=ensureAccount(L,'Assets:Checking','BANK'),c=ensureAccount(L,'Expenses:Rent','EXPENSE');
  const bill=upsertBill(L,{name:'Rent',amount:1450,accountId:a.id,categoryId:c.id,
    dueDay:31,frequency:'monthly',nextDate:'2026-01-31'});
  assert.equal(addFrequency('2026-01-31','monthly',31),'2026-02-28');
  assert.equal(addFrequency('2026-02-28','monthly',31),'2026-03-31');
  assert.equal(nextDueOnOrAfter(31,'2026-02-10'),'2026-02-28');
  assert.equal(upcomingBills(L,'2026-01-15',60)[0].name,'Rent');
  advanceBill(L,bill.id,'2026-01-31');
  assert.equal(L.scheduled[0].nextDate,'2026-02-28');
  assert.equal(L.scheduled[0].lastPaidDate,'2026-01-31');
  const once=upsertBill(L,{name:'Deposit',amount:500,accountId:a.id,categoryId:c.id,
    dueDay:1,frequency:'once',nextDate:'2026-02-01'});
  advanceBill(L,once.id,'2026-02-01');assert.equal(once.enabled,false);
  assert.throws(()=>upsertBill(L,{name:'X',amount:0,accountId:a.id,categoryId:c.id}),/positive/);
  assert.equal(deleteBill(L,bill.id).name,'Rent');assert.equal(L.scheduled.length,1);
});
test('scheduler/new-book/autosave UI present',()=>{
  const html=fs.readFileSync(new URL('../app/index.html',import.meta.url),'utf8');
  const app=fs.readFileSync(new URL('../app/js/app.js',import.meta.url),'utf8');
  for(const label of ['Bill scheduler','Mark paid','Create new book','Auto-save changes back','b-autopay','nb-accounts'])
    assert.match(html+app,new RegExp(label.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')));
  assert.match(app,/showSaveFilePicker/);assert.match(app,/changed on disk/);
  assert.match(app,/saveBack\('CSV imported'\)/);assert.match(app,/parseBookCSV/);
});
test('new-book handlers registered at top level, picker cancel vs fallback',()=>{
  const html=fs.readFileSync(new URL('../app/index.html',import.meta.url),'utf8');
  const app=fs.readFileSync(new URL('../app/js/app.js',import.meta.url),'utf8');
  // regression: handlers were nested inside pref-theme onchange, so buttons did nothing
  const theme=app.slice(app.indexOf("$('pref-theme').onchange"),app.indexOf("$('bill-form').onsubmit"));
  assert.match(theme,/applyTheme\(\);if\(ledger\)renderKPIs\(\);\};\s*$/);
  assert.doesNotMatch(theme,/btn-new-book|new-book-form/);
  assert.match(app,/\$\('btn-new-book'\)\.onclick=openNewBook/);
  assert.match(app,/\$\('btn-new-book2'\)\.onclick=openNewBook/);
  assert.match(app,/AbortError/);assert.match(app,/Save cancelled/);
  assert.match(app,/no save-file picker/);assert.match(app,/nb-download/);
  assert.match(html,/id="nb-download"/);
  assert.match(app,/Could not open the new-book wizard/);
});

test('browser save instructions and unsaved warning present',()=>{
  const html=fs.readFileSync(new URL('../app/index.html',import.meta.url),'utf8');
  const app=fs.readFileSync(new URL('../app/js/app.js',import.meta.url),'utf8');
  for(const label of ['browser-save-note','new-book-save-note','unsaved-banner','Export book CSV','unsaved-export'])
    assert.match(html,new RegExp(label));
  assert.match(app,/canSaveInPlace/);assert.match(app,/showOpenFilePicker/);assert.match(app,/showSaveFilePicker/);
  assert.match(app,/cannot write back to a file/);assert.match(app,/Chrome or Microsoft Edge/);
  assert.match(app,/beforeunload/);assert.match(app,/markUnsaved/);assert.match(app,/clearUnsaved/);
  assert.match(app,/overwrite your book file manually/);
});

import {addAccount} from '../app/js/ledger.js';
test('add account: parents created, currency required, duplicate rejected',()=>{
  const L=emptyLedger();L.baseCurrency='USD';
  const {account,path,createdParents}=addAccount(L,{name:'Assets:Savings:Travel Fund',type:'BANK',currency:'EUR'});
  assert.equal(path,'Assets:Savings:Travel Fund');
  assert.deepEqual(createdParents,['Assets','Assets:Savings']);
  assert.equal(account.currency,'EUR');assert.equal(account.placeholder,false);
  assert.equal(L.accounts.find(a=>a.name==='Savings').placeholder,true);
  assert.throws(()=>addAccount(L,{name:'assets:savings:travel fund',currency:'EUR'}),/already exists/);
  assert.throws(()=>addAccount(L,{name:'Assets:Cash'}),/currency is required/);
  assert.throws(()=>addAccount(L,{name:'Assets:Cash',currency:''}),/currency is required/);
  assert.throws(()=>addAccount(L,{name:'  ',currency:'USD'}),/name\/path required/);
  // parentId + leaf name; placeholder activation
  const savings=L.accounts.find(a=>a.name==='Savings');
  const r=addAccount(L,{name:'Rainy Day',parentId:savings.id,currency:'PHP'});
  assert.equal(r.path,'Assets:Savings:Rainy Day');assert.equal(r.account.currency,'PHP');
  const act=addAccount(L,{name:'Assets:Savings',type:'ASSET',currency:'USD'});
  assert.equal(act.account.placeholder,false);assert.equal(act.account.id,savings.id);
});
test('add account opening balance posts vs Equity, credit-normal sign, FX guard',()=>{
  const L=emptyLedger();L.baseCurrency='USD';
  const {account,transaction}=addAccount(L,{name:'Assets:Checking',type:'BANK',currency:'USD',
    openingBalance:500,openingDate:'2026-01-01'});
  assert.ok(transaction);assert.equal(transaction.description,'Opening balance');
  assert.equal(balances(L).own.get(account.id),500);
  const equity=L.accounts.find(a=>a.name==='Opening Balances');
  assert.equal(balances(L).own.get(equity.id),-500);
  const card=addAccount(L,{name:'Liabilities:Card',type:'CREDIT',currency:'USD',
    openingBalance:200,openingDate:'2026-01-01'});
  assert.equal(balances(L).own.get(card.account.id),-200); // owed = credit
  // foreign-currency opening vs existing USD equity needs an FX rate
  assert.throws(()=>addAccount(L,{name:'Assets:Euro',type:'BANK',currency:'EUR',openingBalance:100}),/no FX rate/);
  assert.equal(L.accounts.some(a=>a.name==='Euro'),false); // no half-created account
  const euro=addAccount(L,{name:'Assets:Euro',type:'BANK',currency:'EUR',openingBalance:100,
    fx:{base:'USD',rates:{EUR:0.5}}});
  assert.equal(balances(L).own.get(euro.account.id),100);
  assert.equal(euro.transaction.splits[1].quantity,-200); // EUR100 = USD200
});
test('add account UI present in accounts panel and settings',()=>{
  const html=fs.readFileSync(new URL('../app/index.html',import.meta.url),'utf8');
  const app=fs.readFileSync(new URL('../app/js/app.js',import.meta.url),'utf8');
  assert.match(html,/id="btn-add-account"[^>]*>＋ Add account/);
  assert.match(html,/id="btn-add-account-menu"[^>]*>Add account…/);
  assert.match(html,/id="add-account-dialog"/);
  assert.match(html,/Currency <select id="aa-currency" required/);
  for(const id of ['aa-name','aa-parent','aa-type','aa-opening','aa-opening-date'])
    assert.match(html,new RegExp(`id="${id}"`));
  assert.match(app,/openAddAccount/);assert.match(app,/addAccount\(ledger/);
  assert.match(app,/saveBack\(note\)/);assert.match(app,/Account not added:/);
});

test('income/expense report by payee and category, period + FX',()=>{
  const L=sampleLedger();
  const payee=incomeExpenseReport(L,{kind:'expense',groupBy:'payee'});
  const cat=incomeExpenseReport(L,{kind:'expense',groupBy:'category'});
  assert.ok(payee.rows.length>=3);assert.ok(cat.rows.length>1);
  assert.ok(Math.abs(payee.total-cat.total)<0.01);
  assert.ok(payee.rows.every(r=>r.payee&&r.count>=1));
  const one=incomeExpenseReport(L,{kind:'expense',groupBy:'payee',
    from:'2026-01-01',to:'2026-01-31'});
  assert.ok(one.total<=payee.total);
  const inc=incomeExpenseReport(L,{kind:'income',groupBy:'payee'});
  assert.ok(inc.total>0);assert.ok(inc.rows[0].amount>=inc.rows.at(-1).amount);
  const html=fs.readFileSync(new URL('../app/index.html',import.meta.url),'utf8');
  const app=fs.readFileSync(new URL('../app/js/app.js',import.meta.url),'utf8');
  for(const id of ['report-range','report-month','report-year','report-from','report-to',
    'report-mode-income','report-mode-expense'])
    assert.match(html,new RegExp(`id="${id}"`));
  assert.match(html,/By payee/);assert.match(app,/data-report-payee/);
  assert.match(app,/txExactDesc/);assert.match(app,/reportPeriod=\{type:'custom'/);
});

import {adjustToNextBusinessDay,effectiveDueDate as effDue} from '../app/js/scheduler.js';
test('business-day shift: weekend nominal -> Monday, original preserved',()=>{
  // 2026-12-05 Sat, 2026-12-06 Sun, 2026-12-07 Mon; 2027-01-24 Sun -> 25 Mon
  assert.equal(adjustToNextBusinessDay('2026-12-05'),'2026-12-07');
  assert.equal(adjustToNextBusinessDay('2026-12-06'),'2026-12-07');
  assert.equal(adjustToNextBusinessDay('2026-12-07'),'2026-12-07');
  assert.equal(adjustToNextBusinessDay('2027-01-24'),'2027-01-25');
  assert.equal(nextDueOnOrAfter(5,'2026-12-06','monthly','next'),'2026-12-05');
  assert.equal(nextDueOnOrAfter(5,'2026-12-08','monthly','next'),'2027-01-05');
  const L=sampleLedger();normalizeScheduled(L);
  const a=L.accounts.find(x=>x.name==='Checking'),c=L.accounts.find(x=>x.name==='Rent');
  const loan=upsertBill(L,{name:'Car loan',amount:400,accountId:a.id,categoryId:c.id,
    dueDay:17,frequency:'monthly',nextDate:'2026-10-17'}); // Sat
  assert.equal(loan.businessDayShift,'next'); // inferred for loans
  assert.equal(effDue(loan),'2026-10-19');
  const up=upcomingBills(L,'2026-10-18',60).find(b=>b.id===loan.id);
  assert.equal(up.nominalDate,'2026-10-17');assert.equal(up.effectiveDate,'2026-10-19');
  assert.equal(up.shifted,true);assert.equal(up.overdue,false);
  advanceBill(L,loan.id,'2026-10-19');
  assert.equal(loan.nextDate,'2026-11-17'); // nominal advances, not Monday-based
  const rent=upsertBill(L,{name:'Rent',amount:100,accountId:a.id,categoryId:c.id,
    dueDay:3,frequency:'monthly',nextDate:'2026-10-03',businessDayShift:'none'});
  assert.equal(effDue(rent),'2026-10-03');
});
