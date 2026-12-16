import {D,sum,normalize,clone,busInputSignature,busRateioIsCurrent,touchSs,audit} from './core.mjs';
import {readBusCalendar,calculateBusProportional} from './bus-proportional.mjs';
import {isExcludedAppropriationStatus} from './appropriation-status.mjs';
import {busWorkEvidence} from './bus-work.mjs';
import {APPROPRIATION_DUPLICATE_POLICY,sourceDuplicateKey} from './appropriation-duplicates.mjs';

const cell=(s,c,r)=>s[c+r]?.v??'';
const busDescription=value=>/\bONIBUS\b/.test(normalize(value));
const serialDate=value=>Number.isFinite(+value)&&+value>0?new Date(Date.UTC(1899,11,30)+Math.floor(+value)*86400000).toISOString().slice(0,10):'';
const aliases=p=>new Map(p.ss.flatMap(s=>[s.id,...s.aliases].map(a=>[normalize(a),s.id])));
const key=values=>JSON.stringify(values);

// Retain daily aggregates only. Names, badge numbers and time clock records
// never enter the saved/public reference or this rateio's working data.
export function buildBusBasis(sheet,source,pivotDefaults=null,calendarSheet=null){
  const functions=new Map(),buses=new Map(),seen=new Map(),duplicates=[];let records=0;
  const rows=[...new Set(Object.keys(sheet).map(ref=>Number(ref.match(/\d+$/)?.[0])).filter(r=>r>1))].sort((a,b)=>a-b);
  for(const r of rows){
    const type=normalize(cell(sheet,'AF',r)),ss=String(cell(sheet,'L',r)).trim(),date=serialDate(cell(sheet,'F',r));
    const role=String(cell(sheet,'E',r)).trim(),description=String(cell(sheet,'AE',r)).trim(),itemId=String(cell(sheet,'AD',r)).trim();
    if(!type&&!ss&&!role&&!itemId)continue;records++;
    if(isExcludedAppropriationStatus(ss))continue;
    const duplicateKey=sourceDuplicateKey(sheet,r),first=duplicateKey===null?null:seen.get(duplicateKey);
    if(first){duplicates.push({row:r,duplicateOf:first});continue;}if(duplicateKey!==null)seen.set(duplicateKey,r);
    if(role&&sheet['E'+r]?.t!=='e'){
      const name=description||role,k=key([date,ss,name,type]);
      const entry=functions.get(k)||{date,ss,function:name,type,count:0};entry.count++;functions.set(k,entry);
    }
    if(busDescription(description||role)&&type.includes('EQUIP')){
      const tag=String(cell(sheet,'C',r)).trim(),k=key([date,ss,itemId,type,normalize(tag)]),entry=buses.get(k)||{date,ss,tag,itemId,description:description||role,type,quantity:'0',valid:0,missing:0,records:0};
      const value=sheet['U'+r];entry.records++;
      const evidence=busWorkEvidence(Object.fromEntries(['H','I','J','T','U'].map(col=>[col,sheet[col+r]])));
      entry.worked=entry.records===1?evidence.worked:entry.worked===true||evidence.worked===true?true:entry.worked===false&&evidence.worked===false?false:null;
      if(evidence.manualQuantity!==null&&(entry.manualQuantity==null||D(evidence.manualQuantity).gt(entry.manualQuantity)))entry.manualQuantity=evidence.manualQuantity;
      if(value&&value.t!=='e'&&value.v!==''&&Number.isFinite(Number(value.v))){entry.quantity=D(entry.quantity).plus(value.v).toString();entry.valid++;}else entry.missing++;
      buses.set(k,entry);
    }
  }
  return {version:2,duplicatePolicy:APPROPRIATION_DUPLICATE_POLICY,duplicates,source:{...source,records},calendar:readBusCalendar(calendarSheet),functions:[...functions.values()],buses:[...buses.values()],defaults:pivotDefaults};
}

export function defaultBusConfig(p,basis){
  const lookup=aliases(p),raw=basis.defaults?.eligibleRawSs;
  const eligibleSs=raw?.length?[...new Set(raw.map(v=>lookup.get(normalize(v))).filter(Boolean))]:p.ss.filter(s=>basis.functions.some(r=>lookup.get(normalize(r.ss))===s.id&&['MOD','MOI'].includes(r.type))).map(s=>s.id);
  return {dateMode:'all',start:p.settings.start,end:p.settings.end,eligibleSs,weightTypes:['MOD','MOI'],functions:[],poolLabels:['RATEIO ONIBUS'],baseDays:basis.calendar?.baseDays||'',vehicleChoices:{}};
}

export function receiveBusBasis(p,basis){
  const previous=p.busRateio||(p.busPreferences?{config:p.busPreferences,basis:{calendar:{}}}:null);
  const keptBase=previous?.config.baseDays!=null&&previous.config.baseDays!==previous.basis.calendar?.baseDays;
  const config=previous?.config?{...previous.config,baseDays:keptBase?previous.config.baseDays:basis.calendar?.baseDays??'',vehicleChoices:previous.config.vehicleChoices||{}}:defaultBusConfig(p,basis);
  p.busRateio={basis,config,applied:previous?.applied||null};
}
export function attachBusReference(p,reference){
  if(!reference.busRateio||p.id!==reference.id||['measurement','start','end'].some(k=>p.settings[k]!==reference.settings[k]))return false;
  if(p.busRateio){
    if(p.busRateio.basis.version<2&&p.busRateio.basis.source.hash===reference.busRateio.basis.source.hash){receiveBusBasis(p,clone(reference.busRateio.basis));audit(p,'Tags de ônibus disponibilizadas',reference.busRateio.basis.source.file);return true;}
    return false;
  }
  if(p.imports.some(i=>/lançamentos agrupados/.test(i.summary)&&i.hash!==reference.busRateio.basis.source.hash))return false;
  p.busRateio=clone(reference.busRateio);audit(p,'Base de rateio disponibilizada',reference.busRateio.basis.source.file);return true;
}

export function calculateBusRateio(p,options={}){
  const state=p.busRateio;
  if(!state?.basis)return {available:false,errors:['Importe a Apropriação para calcular o rateio de ônibus.']};
  const proportional=calculateBusProportional(p,options);
  const {basis,config}=state,activeBuses=basis.buses.filter(r=>!isExcludedAppropriationStatus(r.ss)),lookup=aliases(p),catalog=new Map(p.items.map(i=>[i.id,i])),errors=[...proportional.errors],warnings=[...proportional.warnings];
  if(basis.duplicateRebuildRequired?.length)errors.push('Reenvie a Apropriação para atualizar os pesos das linhas repetidas: '+basis.duplicateRebuildRequired.join(', ')+'.');
  const eligible=new Set(config.eligibleSs),types=new Set(config.weightTypes),names=new Set(config.functions),labels=new Set(config.poolLabels.map(normalize));
  const period=config.dateMode==='period'?p.settings:config;
  const inRange=r=>config.dateMode==='all'||r.date&&r.date>=period.start&&r.date<=period.end;
  if(!['all','period','custom'].includes(config.dateMode))errors.push('Selecione um filtro de datas válido.');
  if(config.dateMode!=='all'&&(!/^\d{4}-\d{2}-\d{2}$/.test(period.start)||!/^\d{4}-\d{2}-\d{2}$/.test(period.end)||period.start>period.end))errors.push('Informe um período válido para o rateio.');
  if(!labels.size)errors.push('Informe a identificação dos lançamentos compartilhados, como RATEIO ONIBUS.');
  const rows=p.ss.map(s=>({id:s.id,name:s.name,eligible:eligible.has(s.id),count:0,share:D(0),direct:D(0),allocated:D(0),quantity:D(0),amount:D(0),current:D(0),items:{}})),bySs=new Map(rows.map(r=>[r.id,r]));
  const details=new Map();
  for(const record of basis.functions){
    if(isExcludedAppropriationStatus(record.ss))continue;
    const row=bySs.get(lookup.get(normalize(record.ss)));
    if(!row?.eligible||!inRange(record)||!types.has(record.type)||(names.size&&!names.has(record.function)))continue;
    row.count+=record.count;const d=details.get(record.function)||{function:record.function,counts:{},total:0};d.counts[row.id]=(d.counts[row.id]||0)+record.count;d.total+=record.count;details.set(record.function,d);
  }
  const count=sum(rows.map(r=>r.count)),previousIds=Object.values(state.applied?.allocations||{}).flatMap(Object.keys),emptyItems=!activeBuses.length&&p.appropriation?p.items.filter(i=>i.id.startsWith('2.1')&&/\bONIBUS\b/.test(normalize(i.description))).map(i=>i.id):[],itemIds=[...new Set([...activeBuses.map(r=>r.itemId),...previousIds,...emptyItems])],totals=new Map(itemIds.map(id=>[id,{id,quantity:D(0),pool:D(0),direct:D(0),valid:0,missing:0}]));
  let missing=0,valid=0;const unknown=new Map();
  for(const record of proportional.records.filter(inRange)){
    const item=totals.get(record.itemId);item.quantity=item.quantity.plus(record.quantity);item.valid+=record.valid;item.missing+=record.missing;valid+=record.valid;missing+=record.missing;
    if(D(record.quantity).isNegative())errors.push(`Há proporcional negativo de ônibus na origem: ${record.ss}.`);
    if(!record.directExtra&&labels.has(normalize(record.ss))){item.pool=item.pool.plus(record.quantity);continue;}
    const row=bySs.get(lookup.get(normalize(record.ss)));
    if(!row){if(!D(record.quantity).isZero())unknown.set(record.ss,D(unknown.get(record.ss)).plus(record.quantity));continue;}
    const data=row.items[record.itemId]??={direct:D(0),allocated:D(0),quantity:D(0)};data.direct=data.direct.plus(record.quantity);item.direct=item.direct.plus(record.quantity);
  }
  if(!proportional.records.length&&(basis.buses.some(r=>!isExcludedAppropriationStatus(r.ss))||!p.appropriation))errors.push('Não há lançamentos de ônibus para as datas selecionadas.');
  for(const [ss,q] of unknown)errors.push(`${ss||'SS em branco'} tem ${q.toString()} de ônibus sem SS cadastrada. Cadastre a SS ou sua identificação de origem.`);
  const totalPool=sum([...totals.values()].map(i=>i.pool));
  if(totalPool.gt(0)&&count.isZero())errors.push('O proporcional compartilhado precisa de pelo menos um apontamento nas SS e funções selecionadas.');
  if(config.eligibleSs.some(id=>!bySs.has(id)))errors.push('Há uma SS selecionada para o rateio que não está mais cadastrada.');
  const recipients=rows.filter(r=>r.count>0);for(const row of rows)if(!count.isZero())row.share=D(row.count).div(count);
  for(const item of totals.values()){
    const tariff=catalog.get(item.id);if(!tariff){errors.push(`O item de ônibus ${item.id||'sem código'} não está na QQP.`);continue;}
    if(p.dataPolicy>=2&&!tariff.pricingSource&&item.quantity.gt(0))errors.push(`Informe o preço do ônibus ${item.id} na QQP da Apropriação ou em Itens contratuais.`);
    let distributed=D(0);
    for(const [index,row] of recipients.entries()){
      const allocation=index===recipients.length-1?item.pool.minus(distributed):item.pool.mul(row.count).div(count);distributed=distributed.plus(allocation);
      const data=row.items[item.id]??={direct:D(0),allocated:D(0),quantity:D(0)};data.allocated=allocation;
    }
    for(const row of rows){const data=row.items[item.id]??={direct:D(0),allocated:D(0),quantity:D(0)};data.quantity=data.direct.plus(data.allocated);row.direct=row.direct.plus(data.direct);row.allocated=row.allocated.plus(data.allocated);row.quantity=row.quantity.plus(data.quantity);row.amount=row.amount.plus(data.quantity.mul(tariff.price));row.current=row.current.plus(D(p.ss.find(s=>s.id===row.id).quantities[item.id]).mul(tariff.price));}
  }
  const quantity=sum([...totals.values()].map(i=>i.quantity)),amount=sum([...totals.values()].map(i=>i.quantity.mul(catalog.get(i.id)?.price||0))),current=sum(rows.map(r=>r.current));
  const currentQuantity=sum(p.ss.flatMap(s=>itemIds.map(id=>s.quantities[id]||0)));
  const quantitiesMatch=rows.every(row=>itemIds.every(id=>D(p.ss.find(s=>s.id===row.id).quantities[id]).eq(row.items[id]?.quantity||0)));
  return {available:true,errors:[...new Set(errors)],warnings,rows,details:[...details.values()].sort((a,b)=>a.function.localeCompare(b.function,'pt-BR')),items:[...totals.values()],count,quantity,pool:totalPool,direct:sum([...totals.values()].map(i=>i.direct)),amount,current,currentQuantity,difference:amount.minus(current),missing,valid,proportional,currentApplied:busRateioIsCurrent(p)&&quantitiesMatch,signature:busInputSignature(p)};
}

export function applyBusRateio(p){
  const result=calculateBusRateio(p);if(result.errors.length)throw Error(result.errors.join(' '));
  if(result.currentApplied&&result.rows.every(row=>result.items.every(item=>D(p.ss.find(s=>s.id===row.id).quantities[item.id]).eq(row.items[item.id]?.quantity||0))))return {changed:0,result};
  const allocations={};let changed=0;
  for(const row of result.rows){
    const ss=p.ss.find(s=>s.id===row.id);allocations[ss.id]={};
    const affected=row.count>0||!row.quantity.isZero()||result.items.some(i=>!D(ss.quantities[i.id]).isZero());
    if(affected){touchSs(p,ss,'Rateio de ônibus aplicado',`${ss.id} · ${row.count} apontamentos · proporcional ${row.quantity.toString()}`);changed++;}
    for(const item of result.items){
      const q=row.items[item.id]?.quantity||D(0);allocations[ss.id][item.id]=q.toString();
      if(affected){ss.quantities[item.id]=q.toString();ss.origins[item.id]={kind:'bus-rateio',file:p.busRateio.basis.source.file,sheet:'APROPRIAÇÃO',note:`Direto ${row.items[item.id].direct.toString()} + rateio ${row.items[item.id].allocated.toString()}; ${row.count}/${result.count.toString()} apontamentos.`,updatedAt:new Date().toISOString()};delete ss.sourcePrices[item.id];}
    }
    if(ss.autoExcluded&&!row.quantity.isZero()){ss.included=true;delete ss.autoExcluded;}
  }
  p.busRateio.applied={at:new Date().toISOString(),signature:result.signature,allocations};
  audit(p,'Rateio de ônibus concluído',`${result.pool.toString()} rateado + ${result.direct.toString()} direto; ${result.count.toString()} apontamentos; ${changed} SS atualizadas.`);
  return {changed,result};
}
