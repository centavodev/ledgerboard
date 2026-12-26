// FX helpers. Rates convention: rates[CODE] = units of CODE per 1 unit of base.
// e.g. base USD, rates.PHP = 58 means 1 USD = 58 PHP.
// No DOM here; fetch is injectable for tests.
export const COMMON_CURRENCIES=['USD','EUR','GBP','PHP','BRL','JPY','AUD','CAD','CHF','CNY','INR','KRW','MXN','SGD','HKD','NZD','SEK','NOK','DKK','PLN','TRY','ZAR','THB','MYR','IDR','ILS','CZK','HUF','RON','BGN','ISK'];
export const normalizeCurrency=c=>String(c||'').trim().toUpperCase().replace(/[^A-Z]/g,'').slice(0,3);
export function effectiveRates(fx){
  if(!fx)return {};
  return {...(fx.rates||{}),...(fx.overrides||{})};
}
// Convert amount from->to using an fx object {base,rates,overrides}. Returns null if a rate is missing.
export function convertAmount(amount,from,to,fx){
  const f=normalizeCurrency(from),t=normalizeCurrency(to),v=Number(amount);
  if(!Number.isFinite(v))return null;
  if(!f||!t||f===t)return v;
  if(!fx||!fx.base)return null;
  const base=normalizeCurrency(fx.base),rates=effectiveRates(fx);
  const perBase=c=>c===base?1:Number(rates[c]);
  const rf=perBase(f),rt=perBase(t);
  if(!rf||!rt||!Number.isFinite(rf)||!Number.isFinite(rt))return null;
  return v/rf*rt;
}
export function missingCurrencies(currencies,base,fx){
  const b=normalizeCurrency(base),rates=effectiveRates(fx||{});
  return [...new Set((currencies||[]).map(normalizeCurrency).filter(Boolean))]
    .filter(c=>c!==b&&!(Number(rates[c])>0)).sort();
}
// Rebase an fx object to a new base without network, when rates allow.
export function rebaseFx(fx,newBase){
  const nb=normalizeCurrency(newBase);
  if(!fx||!nb)return null;
  if(normalizeCurrency(fx.base)===nb)return {...fx,base:nb};
  const rates=effectiveRates(fx),div=Number(rates[nb]);
  if(!div)return null;
  const out={};for(const[c,r]of Object.entries(rates))if(c!==nb&&Number(r)>0)out[c]=Number(r)/div;
  out[normalizeCurrency(fx.base)]=1/div;
  return {base:nb,date:fx.date||'',fetchedAt:fx.fetchedAt||'',source:fx.source||'cache',rates:out,overrides:{}};
}
// Fetch latest ECB reference rates from Frankfurter (free, no API key).
// Privacy: the request contains ONLY currency codes — no amounts, accounts, or file data.
export async function fetchFrankfurter(base,symbols,fetchImpl=globalThis.fetch){
  const b=normalizeCurrency(base);
  const syms=[...new Set((symbols||[]).map(normalizeCurrency).filter(c=>c&&c!==b))].sort();
  if(!b)throw new Error('base currency required');
  if(!syms.length)return {base:b,date:new Date().toISOString().slice(0,10),fetchedAt:new Date().toISOString(),source:'Frankfurter (ECB)',rates:{}};
  if(typeof fetchImpl!=='function')throw new Error('fetch unavailable');
  const url=`https://api.frankfurter.dev/v1/latest?base=${encodeURIComponent(b)}&symbols=${syms.map(encodeURIComponent).join(',')}`;
  const res=await fetchImpl(url,{headers:{accept:'application/json'}});
  if(!res.ok)throw new Error(`Frankfurter HTTP ${res.status}`);
  const data=await res.json();
  const rates={};
  for(const c of syms){const r=Number(data?.rates?.[c]);if(r>0)rates[c]=r;}
  if(!Object.keys(rates).length)throw new Error('Frankfurter returned no usable rates');
  return {base:b,date:String(data.date||''),fetchedAt:new Date().toISOString(),source:'Frankfurter (ECB)',rates};
}
