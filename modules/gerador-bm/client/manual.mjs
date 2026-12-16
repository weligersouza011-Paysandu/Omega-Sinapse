import {D,parseDecimal,touchSs,normalize} from './core.mjs';
import {isAutomaticItem} from './appropriation.mjs';
import {adjustedAppropriationTotals} from './measurement-adjustments.mjs';

export function manualCategory(item){
  if(item.id==='2.1.1.1.1.20')return 'Andaimes';
  if(item.id.startsWith('1.1.1'))return 'Mobilização';
  if(item.id.startsWith('1.1.2'))return 'Canteiro';
  if(item.id.startsWith('1.1.3'))return 'Desmobilização';
  if(isAutomaticItem(item))return 'Ajustes do cálculo';
  return 'Materiais e outros';
}
export const isBusItem=item=>item.id.startsWith('2.1')&&/\bONIBUS\b/.test(normalize(item.description));
export function repriceManualAmounts(p){
  const items=new Map(p.items.map(i=>[i.id,i]));for(const ss of p.ss)for(const [id,origin] of Object.entries(ss.origins))if(origin.kind==='manual'&&origin.entryMode==='amount'&&items.has(id)&&D(items.get(id).price).gt(0))ss.quantities[id]=D(origin.enteredValue).div(items.get(id).price).toString();
}
export function setManualValue(p,{ssId,itemId,value,mode='quantity',note=''}){
  const ss=p.ss.find(s=>s.id===ssId),item=p.items.find(i=>i.id===itemId);if(!ss||!item)throw Error('Selecione uma SS e um item da QQP.');
  if(isBusItem(item))throw Error('Defina a medição dos ônibus na página Rateio de ônibus.');
  if(!['amount','quantity'].includes(mode))throw Error('Selecione quantidade ou valor total.');
  const entered=D(parseDecimal(value));if(mode==='amount'&&D(item.price).isZero()&&!entered.isZero())throw Error('O item está sem preço na QQP. Confira o cadastro contratual.');
  const q=mode==='amount'?(entered.isZero()?D(0):entered.div(item.price)):entered;
  const finalNote=String(note).trim()||'Medição específica informada na aplicação',old=ss.origins[itemId];if(D(ss.quantities[itemId]).eq(q)&&old?.kind==='manual'&&old.note===finalNote&&old.entryMode===mode)return;
  touchSs(p,ss,'Lançamento manual',`${ssId} · ${itemId} · ${mode==='amount'?'R$ ':''}${entered.toString()} · ${note}`);
  ss.quantities[itemId]=q.toString();ss.origins[itemId]={kind:'manual',entryMode:mode,enteredValue:entered.toString(),note:finalNote,updatedAt:new Date().toISOString()};delete ss.sourcePrices[itemId];
  if(ss.autoExcluded&&!q.isZero()){ss.included=true;delete ss.autoExcluded;}
}
export function resumeAutomaticValue(p,ssId,itemId){
  const ss=p.ss.find(s=>s.id===ssId),item=p.items.find(i=>i.id===itemId);if(!ss||!item||!isAutomaticItem(item)||isBusItem(item))throw Error('Este item não possui cálculo automático.');
  if(!p.appropriation)throw Error('Importe a Apropriação para retomar o cálculo deste item.');
  const adjusted=p.appropriation.baseTotals?adjustedAppropriationTotals(p,p.appropriation.baseTotals):null;
  touchSs(p,ss,'Cálculo automático retomado',`${ssId} · ${itemId}`);ss.quantities[itemId]=p.appropriation.totals[ssId]?.[itemId]||'0';ss.origins[itemId]=adjusted?.origins[ssId]?.[itemId]||{kind:'appropriation-calculated',file:p.appropriation.source.file,sheet:'APROPRIAÇÃO',note:'Retomado o cálculo automático.'};delete ss.sourcePrices[itemId];
  if(ss.autoExcluded&&!D(ss.quantities[itemId]).isZero()){ss.included=true;delete ss.autoExcluded;}
}
export function manualRows(p,{ssId='',category='',search=''}={}){
  const map=new Map(p.items.map(i=>[i.id,i])),rows=[];
  for(const ss of p.ss)if(!ssId||ss.id===ssId)for(const [id,q] of Object.entries(ss.quantities)){
    const item=map.get(id),origin=ss.origins[id];if(!item||isBusItem(item)||isAutomaticItem(item)&&origin?.kind!=='manual'||D(q).isZero()&&origin?.kind!=='manual')continue;
    const group=manualCategory(item);if(category&&group!==category||!normalize(ss.id+' '+item.id+' '+item.description).includes(normalize(search)))continue;
    rows.push({ssId:ss.id,item,quantity:D(q),amount:D(q).mul(item.price),origin,category:group});
  }
  return rows;
}
