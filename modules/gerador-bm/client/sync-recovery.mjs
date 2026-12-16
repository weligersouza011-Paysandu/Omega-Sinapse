import {clone,consolidated,D} from './core.mjs';
const canonical=value=>JSON.stringify(sort(value));
function sort(v){if(Array.isArray(v))return v.map(sort);if(v&&typeof v==='object')return Object.fromEntries(Object.keys(v).sort().map(k=>[k,sort(v[k])]));return v;}
export function sameDocument(a,b){return canonical(a)===canonical(b);}
export function sameMeasurementContext(a,b){return !!a&&!!b&&['contract','measurement','start','end'].every(k=>String(a.settings?.[k]||'')===String(b.settings?.[k]||''));}
export function operationalDocument(p){const result=clone(p);delete result.editingDrafts;return result;}
export function mergeRecoveryDrafts(remote,local){
  const result=clone(remote);if(!sameMeasurementContext(remote,local)||!local.editingDrafts)return result;
  const a=remote.editingDrafts,b=local.editingDrafts;if(!a||a.context!==b.context){result.editingDrafts=clone(b);return result;}
  result.editingDrafts={...clone(a),...clone(b),forms:{...clone(a.forms||{}),...clone(b.forms||{})},cells:{...clone(a.cells||{}),...clone(b.cells||{})},custom:{...clone(a.custom||{}),...clone(b.custom||{})}};return result;
}
export function recoverySummary(local,remote){
  const summarize=p=>p?{measurement:p.settings.measurement,contract:p.settings.contract,start:p.settings.start,end:p.settings.end,total:consolidated(p).total.toString(),ss:p.ss.length,drafts:Object.keys(p.editingDrafts?.forms||{}).length+Object.keys(p.editingDrafts?.cells||{}).length}:null;
  const changes=[];
  if(local&&remote){const ls=new Map(local.ss.map(s=>[s.id,s])),rs=new Map(remote.ss.map(s=>[s.id,s]));
    for(const id of new Set([...ls.keys(),...rs.keys()])){const a=ls.get(id),b=rs.get(id);if(a?.included!==b?.included)changes.push({ssId:id,itemId:'Composição',local:a?.included?'Incluída':'Fora',remote:b?.included?'Incluída':'Fora'});
      for(const itemId of new Set([...Object.keys(a?.quantities||{}),...Object.keys(b?.quantities||{})]))if(!D(a?.quantities[itemId]).eq(b?.quantities[itemId]))changes.push({ssId:id,itemId,local:a?.quantities[itemId]||'0',remote:b?.quantities[itemId]||'0'});
    }
  }
  return {local:summarize(local),remote:summarize(remote),sameContext:sameMeasurementContext(local,remote),changes};
}
