import {emptyLedger,ensureAccount,postTransaction} from './ledger.js';
export function sampleLedger(){
  const L=emptyLedger();L.baseCurrency='USD';
  const A={checking:ensureAccount(L,'Assets:Checking','BANK'),savings:ensureAccount(L,'Assets:Savings','BANK'),
    card:ensureAccount(L,'Liabilities:Credit Card','CREDIT'),salary:ensureAccount(L,'Income:Salary','INCOME'),
    rent:ensureAccount(L,'Expenses:Rent','EXPENSE'),groceries:ensureAccount(L,'Expenses:Groceries','EXPENSE'),
    dining:ensureAccount(L,'Expenses:Dining','EXPENSE'),equity:ensureAccount(L,'Equity:Opening Balances','EQUITY'),
    euro:ensureAccount(L,'Assets:Euro Savings','BANK','EUR'),freelance:ensureAccount(L,'Income:Freelance','INCOME','EUR')};
  const add=(date,description,from,to,amount)=>postTransaction(L,{date,description,splits:[
    {accountId:to.id,value:amount},{accountId:from.id,value:-amount}]});
  add('2026-01-01','Opening balance',A.equity,A.checking,5000);
  for(let m=1;m<=6;m++){const mm=String(m).padStart(2,'0');
    add(`2026-${mm}-01`,'Monthly salary',A.salary,A.checking,4200);
    add(`2026-${mm}-03`,'Rent',A.checking,A.rent,1450);
    add(`2026-${mm}-07`,'Market Basket',A.card,A.groceries,182.44+m);
    add(`2026-${mm}-12`,'Cafe Luna',A.card,A.dining,36.50);
    add(`2026-${mm}-15`,'Transfer to savings',A.checking,A.savings,600);
    add(`2026-${mm}-20`,'Card payment',A.checking,A.card,210+m);}
  for(let m=1;m<=6;m++){const mm=String(m).padStart(2,'0');
    postTransaction(L,{date:`2026-${mm}-18`,description:'Freelance invoice (EUR)',currency:'EUR',splits:[
      {accountId:A.euro.id,value:650,quantity:650},{accountId:A.freelance.id,value:-650,quantity:-650}]});}
  L.scheduled=[{id:'sched-rent',name:'Rent',amount:1450,day:3,from:'Assets:Checking',to:'Expenses:Rent'},
    {id:'sched-savings',name:'Savings transfer',amount:600,day:15,from:'Assets:Checking',to:'Assets:Savings'}];
  L.audit=[];return L;
}
