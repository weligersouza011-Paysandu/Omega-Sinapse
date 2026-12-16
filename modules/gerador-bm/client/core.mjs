import {D,sum,normalize} from './measurement-common.mjs';
export {D,sum,normalize} from './measurement-common.mjs';
import {validateAppropriation} from './appropriation-validation.mjs';
import {appropriationInputSignature,appropriationIsCurrent} from './appropriation-signature.mjs';
export const money=v=>new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL'}).format(D(v).toNumber());
export const quantity=v=>new Intl.NumberFormat('pt-BR',{maximumFractionDigits:6}).format(D(v).toNumber());
export const clone=v=>JSON.parse(JSON.stringify(v));
export function parseDecimal(v){
  let s=String(v??'').trim();
  if(s.includes(','))s=s.replace(/\./g,'').replace(',','.');
  if(!/^-?(?:\d+(?:\.\d*)?|\.\d+)$/.test(s))throw Error('Informe um número válido. Exemplo: 1,25.');
  const d=D(s);if(!d.isFinite()||d.abs().gt('1000000000000'))throw Error('Quantidade fora do intervalo permitido.');
  return d.toString();
}
export const included=p=>p.ss.filter(s=>s.included);
export const itemMap=p=>Object.fromEntries(p.items.map(i=>[i.id,i]));
export function ssTotal(p,ss){const map=itemMap(p);return sum(Object.entries(ss.quantities).map(([id,q])=>map[id]?D(q).mul(map[id].price):0));}
export function consolidated(p){
  const quantities={};for(const ss of included(p))for(const [id,q] of Object.entries(ss.quantities))quantities[id]=D(quantities[id]).plus(q).toString();
  const items=p.items.map(i=>({...i,quantity:quantities[i.id]||'0',amount:D(quantities[i.id]).mul(i.price).toString()}));
  const total=sum(items.map(i=>i.amount));
  const roundedSs=sum(included(p).map(s=>ssTotal(p,s).toDP(2)));
  return {items,quantities,total,active:items.filter(i=>!D(i.quantity).isZero()),roundedSs,roundingDifference:total.toDP(2).minus(roundedSs),previous:D(p.settings.previousAmount),accumulated:D(p.settings.previousAmount).plus(total),balance:D(p.settings.contractValue).minus(D(p.settings.previousAmount).plus(total))};
}
export function audit(p,action,detail){p.audit.unshift({id:crypto.randomUUID(),at:new Date().toISOString(),action,detail});p.audit=p.audit.slice(0,600);}
export function touchSs(p,ss,action,detail){if(ss.approved){ss.revision++;ss.approved=false;delete ss.approvedAt;}audit(p,action,detail);}
export function setQuantity(p,ssId,itemId,v,note=''){
  const ss=p.ss.find(s=>s.id===ssId),item=p.items.find(i=>i.id===itemId);if(!ss||!item)throw Error('SS ou item não encontrado.');
  const next=parseDecimal(v);if(D(next).eq(D(ss.quantities[itemId])))return;
  touchSs(p,ss,'Quantidade alterada',`${ss.id} · ${itemId}: ${ss.quantities[itemId]||0} → ${next}`);
  ss.quantities[itemId]=next;ss.origins[itemId]={kind:'manual',note:note||'Lançamento na aplicação',updatedAt:new Date().toISOString()};delete ss.sourcePrices[itemId];
}
export function busInputSignature(p){
  const state=p.busRateio;if(!state)return '';
  const ids=new Set(state.basis.buses.map(r=>r.itemId));
  return JSON.stringify({basis:state.basis,config:state.config,period:[p.settings.start,p.settings.end],prices:p.items.filter(i=>ids.has(i.id)).map(i=>[i.id,i.price]),ss:p.ss.map(s=>[s.id,s.aliases])});
}
export function busRateioIsCurrent(p){
  const applied=p.busRateio?.applied;if(!applied||applied.signature!==busInputSignature(p))return false;
  return Object.entries(applied.allocations).every(([id,items])=>{const ss=p.ss.find(s=>s.id===id);return ss&&Object.entries(items).every(([item,q])=>D(ss.quantities[item]).eq(q));});
}
export function issues(p){
  const all=[];const c=consolidated(p),map=itemMap(p),selected=included(p);
  const calc=p.appropriation;
  if(calc){
    const blocking=(calc.diagnostics||[]).filter(d=>d.severity==='blocking');
    if(blocking.length)all.push({id:'appropriation-errors',severity:'blocking',title:`${blocking.length} apontamentos precisam de correção`,detail:'Abra Cálculo da Apropriação para conferir as linhas e os dados faltantes.',action:'calculation'});
    if(!appropriationIsCurrent(p))all.push({id:'appropriation-stale',severity:'blocking',title:'Cálculo da Apropriação desatualizado',detail:'Recalcule os apontamentos antes de fechar a medição.',action:'calculation'});
  }
  if(p.busRateio&&!busRateioIsCurrent(p))all.push({id:'bus-rateio',severity:'blocking',title:p.busRateio.applied?'Rateio de ônibus desatualizado':'Rateio de ônibus aguardando aplicação',detail:'Confira os proporcionais, apontamentos e pesos na página Rateio de ônibus e aplique o cálculo aos BMMs antes do fechamento.',action:'bus'});
  if(!p.settings.historyVerified)all.push({id:'history',severity:'blocking',title:'Histórico contratual pendente',detail:'Confira os acumulados anteriores em Configuração para fechar o geral.',action:'settings'});
  const historyTotal=sum(p.items.map(i=>D(p.previousQuantities[i.id]).mul(i.price)));
  if(historyTotal.minus(p.settings.previousAmount).abs().gt('.02'))all.push({id:'history-sum',severity:'blocking',title:'Anterior do cabeçalho diverge dos itens',detail:`Itens: ${money(historyTotal)}. Cabeçalho: ${money(p.settings.previousAmount)}. Revise a base anterior.`,action:'settings'});
  for(const r of p.referenceIssues||[])if(r.type!=='history'&&!p.reviews[r.id])all.push({...r,action:r.ssId?'ss':'review'});
  for(const ss of selected){
    if(!ss.approved)all.push({id:'approval:'+ss.id,severity:'pending',title:`${ss.id} aguardando conferência`,detail:'Revise os itens e registre a conferência do BMM individual.',action:'ss',ssId:ss.id});
    for(const [id,q] of Object.entries(ss.quantities)){
      if(!map[id]){if(!D(q).isZero())all.push({id:`missing:${ss.id}:${id}`,severity:'blocking',title:'Item não cadastrado',detail:`${ss.id} · ${id}`,ssId:ss.id});continue;}
      if(p.dataPolicy>=2&&!D(q).isZero()&&!map[id].pricingSource)all.push({id:`unpriced:${ss.id}:${id}`,severity:'blocking',title:'Preço contratual ainda não informado',detail:`${ss.id} · ${id}: envie a QQP na Apropriação ou informe o preço em Itens contratuais.`,ssId:ss.id,action:'catalog'});
      if(ss.origins[id]?.entryMode==='amount'&&!D(ss.origins[id].enteredValue).isZero()&&D(map[id].price).isZero())all.push({id:`manual-price:${ss.id}:${id}`,severity:'blocking',title:'Valor manual em reais sem tarifa',detail:`${ss.id} · ${id}: informe um preço para converter o valor manual em quantidade.`,ssId:ss.id,action:'catalog'});
      if(!D(q).isZero()&&ss.sourcePrices?.[id]!=null&&D(ss.sourcePrices[id]).minus(map[id].price).abs().gt('0.00000001'))all.push({id:`price:${ss.id}:${id}`,severity:'blocking',title:'Preço de origem diferente da QQP',detail:`${ss.id} · ${id}: ${money(ss.sourcePrices[id])} na origem e ${money(map[id].price)} na QQP. Reimporte com a mesma versão contratual.`,ssId:ss.id});
    }
  }
  const excess=c.items.filter(i=>D(p.previousQuantities[i.id]).plus(i.quantity).gt(D(i.contractQty).plus('0.00000001')));
  if(excess.length)all.push({id:'balances',severity:'warning',title:`${excess.length} itens excedem a quantidade contratual`,detail:'Confira aditivos e autorização de medição na tela de Itens contratuais.',action:'catalog'});
  if(!c.roundingDifference.isZero())all.push({id:'rounding',severity:'info',title:'Arredondamento do fechamento',detail:`Diferença de ${money(c.roundingDifference)} entre a soma dos totais das SS em centavos e a consolidação com precisão integral. A exportação preserva a precisão original.`});
  return all;
}
export function approveSs(p,id){
  const ss=p.ss.find(s=>s.id===id);if(!ss)throw Error('SS não encontrada.');
  const blocking=issues(p).filter(i=>i.ssId===id&&i.severity==='blocking');if(blocking.length)throw Error(blocking[0].detail);
  ss.approved=true;ss.approvedAt=new Date().toISOString();audit(p,'SS conferida',`${ss.id} · revisão ${ss.revision} · ${money(ssTotal(p,ss))}`);
}
export function signature(p){return JSON.stringify({settings:p.settings,items:p.items.map(i=>[i.id,i.price,i.contractQty]),previous:p.previousQuantities,ss:included(p).map(s=>[s.id,s.revision,s.approved,s.quantities]),reviews:p.reviews,templates:p.templateRefs||{},...(p.busRateio?{bus:p.busRateio}:{}),...(p.appropriation?{appropriation:{input:appropriationInputSignature(p.appropriation),source:p.appropriation.source,diagnostics:p.appropriation.diagnostics}}:{}),...(p.measurementAdjustments?.length?{measurementAdjustments:p.measurementAdjustments}:{})});}
export const activeClosure=p=>(p.closures||[]).find(c=>c.measurement===p.settings.measurement&&c.signature===signature(p));
export function closeMeasurement(p){
  if(!included(p).length)throw Error('Inclua ao menos uma SS na composição.');
  const blocking=issues(p).filter(i=>['blocking','pending','review'].includes(i.severity));if(blocking.length)throw Error(`Há ${blocking.length} pendências para o fechamento. Consulte Conferência.`);
  if(activeClosure(p))throw Error('Esta composição já está fechada.');
  const previous=p.closures.filter(c=>c.measurement===p.settings.measurement);
  const snapshot=clone({...p,closures:[],audit:[]});const c=consolidated(p);
  const closure={id:crypto.randomUUID(),measurement:p.settings.measurement,revision:previous.length,at:new Date().toISOString(),total:c.total.toString(),signature:signature(p),composition:included(p).map(s=>({id:s.id,revision:s.revision,total:ssTotal(p,s).toString()})),snapshot};
  p.closures.unshift(closure);audit(p,'Medição fechada',`BM ${closure.measurement} · R${String(closure.revision).padStart(2,'0')} · ${money(c.total)}`);return closure;
}
export function validateProject(p){
  if(p?.schema!==1||!p.settings||!Array.isArray(p.items)||!Array.isArray(p.ss)||p.items.length>15000||p.ss.length>1000)throw Error('Backup não reconhecido ou fora do limite.');
  if(new Set(p.items.map(i=>i.id)).size!==p.items.length||new Set(p.ss.map(s=>s.id)).size!==p.ss.length)throw Error('O backup contém itens ou SS duplicados.');
  for(const i of p.items){if(!i.id||!D(i.price).isFinite()||D(i.price).isNegative()||!D(i.contractQty).isFinite())throw Error('Cadastro de item inválido no backup.');}
  const ids=new Set(p.items.map(i=>i.id));for(const ss of p.ss){if(!ss.quantities||!Array.isArray(ss.aliases))throw Error('SS inválida no backup.');for(const [id,q] of Object.entries(ss.quantities)){if(!ids.has(id)||!D(q).isFinite()||D(q).abs().gt('1e12'))throw Error('Quantidade inválida no backup.');}ss.origins??={};ss.sourcePrices??={};}
  p.audit??=[];p.imports??=[];p.closures??=[];p.reviews??={};p.referenceIssues??=[];p.addonMap??={};p.layout??=[];p.templateRefs??={};
  if(p.measurementAdjustments!==undefined){
    if(!Array.isArray(p.measurementAdjustments)||p.measurementAdjustments.length>1000||new Set(p.measurementAdjustments.map(a=>a?.id)).size!==p.measurementAdjustments.length)throw Error('Ajustes da medição inválidos.');
    for(const a of p.measurementAdjustments){
      if(!a?.id||a.kind!=='historical-one-off'||!a.reason||!a.scope||!['workspaceId','contract','measurement','start','end','ssId'].every(k=>typeof a.scope[k]==='string')||!a.source||!Array.isArray(a.entries)||!a.entries.length||a.entries.length>15000||new Set(a.entries.map(e=>e.itemId)).size!==a.entries.length)throw Error('Ajuste histórico inválido.');
      if(!p.ss.some(s=>s.id===a.scope.ssId))throw Error('SS do ajuste histórico inválida.');
      for(const e of a.entries){const item=p.items.find(i=>i.id===e.itemId);if(!item||item.id==='2.1.1.1.1.20'||!/^(1\.1\.4\.|2\.1\.|2\.2\.1\.)/.test(item.id)||/\bONIBUS\b/.test(normalize(item.description))||!D(e.quantity).isFinite()||!D(e.quantity).lt(0)||D(e.quantity).abs().gt('1e12'))throw Error('Quantidade de ajuste histórico inválida.');}
    }
  }
  validateBusState(p.busRateio);
  validateAppropriation(p.appropriation);
  return p;
}
function validateBusState(state){
  if(!state)return;
  const {basis,config}=state;if(![1,2].includes(basis?.version)||!basis.source||!Array.isArray(basis.functions)||!Array.isArray(basis.buses)||basis.functions.length+basis.buses.length>100000)throw Error('Base de rateio de ônibus inválida.');
  for(const r of basis.functions)if(!Number.isSafeInteger(r.count)||r.count<0||![r.date,r.ss,r.function,r.type].every(v=>typeof v==='string'))throw Error('Contagem de função inválida no rateio.');
  for(const r of basis.buses)if(!Number.isFinite(Number(r.quantity))||!D(r.quantity).isFinite()||![r.valid,r.missing].every(n=>Number.isSafeInteger(n)&&n>=0)||![r.date,r.ss,r.itemId,r.type].every(v=>typeof v==='string'))throw Error('Proporcional de ônibus inválido no rateio.');
  if(!config||![config.eligibleSs,config.weightTypes,config.functions,config.poolLabels].every(a=>Array.isArray(a)&&a.every(v=>typeof v==='string')))throw Error('Configuração do rateio de ônibus inválida.');
  if(basis.version===2){
    if(!basis.calendar||!Array.isArray(basis.calendar.days)||basis.calendar.days.length>10000||basis.buses.some(r=>typeof r.tag!=='string'))throw Error('Tags ou calendário de ônibus inválidos.');
    for(const day of basis.calendar.days)if(typeof day.date!=='string'||day.normal!==null&&typeof day.normal!=='boolean')throw Error('Dia de calendário inválido.');
    if(config.baseDays!==undefined&&config.baseDays!==''&&(!Number.isFinite(Number(config.baseDays))||D(config.baseDays).lte(0)||D(config.baseDays).gt(366)))throw Error('Dias-base de ônibus inválidos.');
  }
  if(config.vehicleChoices){if(typeof config.vehicleChoices!=='object'||Array.isArray(config.vehicleChoices))throw Error('Seleção de tags inválida.');for(const choice of Object.values(config.vehicleChoices))if(!choice||!['source','pool','direct'].includes(choice.mode)||typeof choice.ssId!=='string')throw Error('Medição por tag inválida.');}
  if(state.applied){if(typeof state.applied.signature!=='string'||!state.applied.allocations||typeof state.applied.allocations!=='object')throw Error('Aplicação do rateio de ônibus inválida.');for(const items of Object.values(state.applied.allocations))for(const q of Object.values(items))if(!Number.isFinite(Number(q)))throw Error('Quantidade aplicada de ônibus inválida.');}
}
export function nextMeasurement(p,settings){
  if(!activeClosure(p))throw Error('Feche a medição atual antes de iniciar a próxima.');
  const totals=consolidated(p);for(const i of p.items)p.previousQuantities[i.id]=D(p.previousQuantities[i.id]).plus(totals.quantities[i.id]||0).toString();
  p.settings={...p.settings,...settings,previousAmount:totals.accumulated.toString(),historyVerified:true};
  p.historySource='rollforward';
  for(const ss of p.ss){ss.quantities={};ss.origins={};ss.sourcePrices={};ss.approved=false;ss.revision=1;delete ss.approvedAt;}
  delete p.busRateio;
  delete p.appropriation;
  if(p.sinapse)delete p.sinapse.apropriacao;
  delete p.measurementAdjustments;
  p.referenceIssues=[];p.reviews={};audit(p,'Nova medição',`BM ${p.settings.measurement} · ${p.settings.start} a ${p.settings.end}`);
}
