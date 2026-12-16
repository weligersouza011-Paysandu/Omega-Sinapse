import {D,clone,parseDecimal} from './core.mjs';
import {setManualValue} from './manual.mjs';

export const isDemobilizationItem=item=>!!item?.id.startsWith('1.1.3.');
export const newDemobilizationRow=()=>({key:crypto.randomUUID(),itemId:'',quantity:''});
export function createDemobilizationDraft(p,ssId){
  const ss=p.ss.find(s=>s.id===ssId),rows=p.items.filter(i=>isDemobilizationItem(i)&&!D(ss?.quantities[i.id]).isZero()).map(i=>({key:crypto.randomUUID(),itemId:i.id,quantity:D(ss.quantities[i.id]).toString().replace('.',',')}));
  return {ssId,initialIds:rows.map(r=>r.itemId),rows,pendingItemId:'',note:'',open:true};
}

export function applyDemobilizations(p,draft){
  if(!p.ss.some(s=>s.id===draft.ssId))throw Error('Escolha uma SS para as desmobilizações.');
  const items=new Map(p.items.filter(isDemobilizationItem).map(i=>[i.id,i])),selected=new Map();
  for(const [index,row] of draft.rows.entries()){
    if(!row.itemId&&!String(row.quantity).trim())continue;
    if(!items.has(row.itemId))throw Error(`Selecione uma desmobilização válida na linha ${index+1}.`);
    if(selected.has(row.itemId))throw Error('Essa desmobilização já foi selecionada. Informe sua quantidade em uma única linha.');
    if(!String(row.quantity).trim())throw Error(`Informe a quantidade da desmobilização na linha ${index+1}.`);
    selected.set(row.itemId,parseDecimal(row.quantity));
  }
  const removed=[...new Set(draft.initialIds||[])].filter(id=>items.has(id)&&!selected.has(id));
  if(!selected.size&&!removed.length)throw Error('Adicione pelo menos uma desmobilização à lista.');
  const next=clone(p),ss=next.ss.find(s=>s.id===draft.ssId);
  for(const [itemId,value] of selected)setManualValue(next,{ssId:ss.id,itemId,value,mode:'quantity',note:String(draft.note||'').trim()||ss.origins[itemId]?.note||'Desmobilização informada na aplicação'});
  for(const itemId of removed)setManualValue(next,{ssId:ss.id,itemId,value:'0',mode:'quantity',note:'Desmobilização retirada na seleção manual'});
  return {project:next,saved:selected.size,removed:removed.length};
}
