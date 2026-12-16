import {D,sum,normalize,activeClosure,nextMeasurement,audit} from './core.mjs';
import {excelDate,additionalItemIndex,findAdditionalItem,timeSeconds as parseTimeSeconds,nightSeconds,workDuration,additionalHours,allocateDecimal} from './measurement-common.mjs';
import {appropriationInputSignature,appropriationPrices,measurementAdjustmentSignature} from './appropriation-signature.mjs';
import {isExcludedAppropriationStatus,isExcludedAppropriationRecord} from './appropriation-status.mjs';
import {APPROPRIATION_DUPLICATE_POLICY,sourceDuplicateIdentity,uniqueAppropriationRecords} from './appropriation-duplicates.mjs';
import {adjustedAppropriationTotals} from './measurement-adjustments.mjs';

const val=(sheet,col,row)=>sheet?.[col+row]?.v??'';
const number=c=>c&&c.t!=='e'&&String(c.v??'').trim()!==''&&Number.isFinite(Number(c.v));
const literal=c=>number(c)&&!c.formula?D(c.v).toString():null;
const dateOf=v=>excelDate(v,{coerce:true});
const canonicalSs=value=>{const s=normalize(value).replace(/\s+/g,'');let m=s.match(/^(?:SS)?SF0*(\d+)(?=$|[^0-9])/);if(m)return `SF ${Number(m[1])}`;if(s==='998-PORTAODAHORTA')return '998';m=s.match(/^SS0*(\d+)\/(\d{2,4})$/);if(m)return `SS${Number(m[1])}/${m[2]}`;m=s.match(/^(\d+)(?:-MATURIDADE)?$/);return m?String(Number(m[1])):null;};
const autoItem=i=>i.id!=='2.1.1.1.1.20'&&/^(1\.1\.4\.|2\.1\.|2\.2\.1\.)/.test(i.id);
export const isAutomaticItem=autoItem;
export const APPROPRIATION_ADDON_POLICY='source-pqrs-blank-zero-v2';

export function defaultAppropriationRules(calendar){
  return {baseDays:calendar.baseDays||'',weekdayHours:'9',fridayHours:'8',weekdayEnd:'17:00',fridayEnd:'16:00',nightStart:'22:00',nightEnd:'05:00',honorManualInputs:true};
}
function ensureAddonMappings(p){
  const index=additionalItemIndex(p.items);
  for(const base of p.items.filter(i=>i.id.startsWith('1.1.4')||i.id.startsWith('2.2.1.1')))for(const kind of ['20','30','50','100']){
    const extra=findAdditionalItem(index,base,kind);if(extra){p.addonMap[base.id]??={};p.addonMap[base.id][kind]??=extra.id;}
  }
}
export function readWorkCalendar(sheet){
  const days=[];for(const [ref,cell] of Object.entries(sheet||{}))if(/^B\d+$/.test(ref)&&+ref.slice(1)>=9&&number(cell)){
    const date=dateOf(cell.v),hours=sheet['F'+ref.slice(1)];if(date)days.push({date,hours:number(hours)?D(hours.v).toString():null});
  }
  return {baseDays:number(sheet?.F7)?D(sheet.F7.v).toString():'',days};
}
function monthAfter(iso){const [y,m,d]=iso.split('-').map(Number),last=new Date(Date.UTC(y,m+1,0)).getUTCDate();return new Date(Date.UTC(y,m,Math.min(d,last))).toISOString().slice(0,10);}
export function advanceAppropriationPeriod(p,book){
  const dates=readWorkCalendar(book.sheets.CALENDARIO).days.map(d=>d.date).sort();if(!dates.length)return false;
  if(!p.settings.start||!p.settings.end){const start=dates[0],end=new Date(Date.parse(monthAfter(start)+'T00:00:00Z')-86400000).toISOString().slice(0,10);if(dates.at(-1)>end)throw Error('O calendário cobre mais de uma medição mensal. Informe o período inicial em Configuração.');p.settings.start=start;p.settings.end=end;return false;}
  const first=dates[0],last=dates.at(-1);if(first<=p.settings.end&&last>=p.settings.start)return false;
  if(last<p.settings.start)throw Error('Esta Apropriação pertence a um período anterior à medição aberta. Confira o período em Configuração.');
  const start=monthAfter(p.settings.start),end=monthAfter(p.settings.end);
  if(first<start||last>end)throw Error('O período da Apropriação não corresponde à próxima medição mensal. Confira os dados em Configuração.');
  if(!activeClosure(p))throw Error('A Apropriação é de outra medição. Feche a medição atual antes de enviar o arquivo do próximo período, ou corrija a Configuração inicial.');
  const next=Number(p.settings.measurement)+1;if(!Number.isSafeInteger(next))throw Error('Informe o número da próxima medição em Histórico.');
  nextMeasurement(p,{measurement:String(next),start,end});audit(p,'Próxima medição aberta','Período identificado na Apropriação: '+start+' a '+end);return true;
}
const timeSeconds=value=>parseTimeSeconds(value,{excel:true,trim:true});
const nightHours=(start,end,from,to)=>D(nightSeconds(start,end,from,to)).div(3600);

export function prepareAppropriation(p,book,source){
  ensureAddonMappings(p);
  const sheet=book.sheets['APROPRIAÇÃO'],lookup=new Map(),canonical=new Map(),created=[];
  for(const ss of p.ss){canonical.set(canonicalSs(ss.id),ss);for(const alias of [ss.id,...ss.aliases])lookup.set(normalize(alias),ss);}
  const rows=[...new Set(Object.keys(sheet).map(r=>+r.match(/\d+$/)[0]).filter(r=>r>1))].sort((a,b)=>a-b);
  const catalog=new Map(p.items.map(i=>[i.id,i])),effective=book.sheets['EFETIVO 5']||{},assignments=new Map();
  for(const ref of Object.keys(effective))if(/^A\d+$/.test(ref)){const row=+ref.slice(1),code=val(effective,'A',row),item=val(effective,'E',row);if(code&&catalog.has(item))assignments.set(String(code),item);}
  const records=[],groups=new Map(),dedupGroups=new Map(),ignored=new Map();let groupIndex=0;
  for(const row of rows){
    const raw=String(val(sheet,'L',row)).trim();if(!raw)continue;
    if(isExcludedAppropriationStatus(raw)){ignored.set(raw,(ignored.get(raw)||0)+1);continue;}
    let ss=lookup.get(normalize(raw));const key=canonicalSs(raw);
    if(!ss&&key){ss=canonical.get(key);if(!ss){ss={id:key.startsWith('SF ')?key:/^\d/.test(raw)?key:raw.replace(/\s+/g,''),name:'Serviços da '+(key.startsWith('SF ')?key:raw),aliases:[raw],included:true,revision:1,approved:false,quantities:{},origins:{},sourcePrices:{},source:source.file};p.ss.push(ss);canonical.set(key,ss);created.push(ss.id);}if(!ss.aliases.includes(raw))ss.aliases.push(raw);lookup.set(normalize(raw),ss);}
    if(!ss){ignored.set(raw,(ignored.get(raw)||0)+1);continue;}
    const code=String(val(sheet,'C',row)),direct=String(val(sheet,'AD',row)).trim(),itemId=catalog.has(direct)?direct:String(assignments.get(code)||direct||'').trim();
    const item=catalog.get(itemId),type=normalize(val(sheet,'AF',row))||(itemId.startsWith('1.1.4')?'MOI':itemId.startsWith('2.2.1.1')?'MOD':itemId.startsWith('2.1')?'EQUIPAMENTOS':'');
    const date=dateOf(val(sheet,'F',row)),groupKey=code?JSON.stringify([code,date]):'row:'+row;if(!groups.has(groupKey))groups.set(groupKey,++groupIndex);
    const fields={};for(const col of ['H','I','J','K','P','Q','R','S','T','U','X']){const cell=sheet[col+row];fields[col]={v:cell?.v??'',formula:!!cell?.formula,t:cell?.t||'n'};}
    const record={row,ssId:ss.id,sourceSs:raw,itemId,type,date,group:groups.get(groupKey),fields,...(item&&/\bONIBUS\b/.test(normalize(item.description))?{busTag:code}:{})};
    // Cache-independent lookups used by the bus and function-count engines.
    if(item){sheet['AD'+row]={v:itemId,t:'str',formula:false};if(!val(sheet,'AE',row)||sheet['AE'+row]?.t==='e')sheet['AE'+row]={v:item.description,t:'str',formula:false};if(!val(sheet,'E',row)||sheet['E'+row]?.t==='e')sheet['E'+row]={v:item.description,t:'str',formula:false};if(!val(sheet,'AF',row)||sheet['AF'+row]?.t==='e')sheet['AF'+row]={v:type,t:'str',formula:false};}
    const dedupKey=sourceDuplicateIdentity(sheet,row);if(!dedupGroups.has(dedupKey))dedupGroups.set(dedupKey,dedupGroups.size+1);
    record.dedupGroup=dedupGroups.get(dedupKey);record.sourceFunction=String(val(sheet,'AE',row)||val(sheet,'E',row));records.push(record);
  }
  const calendar=readWorkCalendar(book.sheets.CALENDARIO),previous=p.appropriation,previousRules=previous?.rules||p.calculationRules,previousBase=previous?.calendar.baseDays||p.calculationRules?.sourceBaseDays;
  const rules=previousRules?{...previousRules,baseDays:previousRules.baseDays===previousBase?calendar.baseDays:previousRules.baseDays}:defaultAppropriationRules(calendar);
  const sourcePrices={},qqp=book.sheets['QQP TAC3']||{};for(const ref of Object.keys(qqp))if(/^B\d+$/.test(ref)&&+ref.slice(1)>=11){const row=+ref.slice(1),id=val(qqp,'B',row);if(catalog.has(id)&&number(qqp['S'+row]))sourcePrices[id]=D(qqp['S'+row].v).toString();}
  return {version:1,source:{...source,rows:records.length},calendar,rules,records,sourcePrices,created,ignored:[...ignored].map(([label,count])=>({label,count})),totals:{},diagnostics:[],summary:{}};
}

export function calculateAppropriation(p,state=p.appropriation){
  const {rules,calendar}=state,unique=uniqueAppropriationRecords(state.records.filter(r=>!isExcludedAppropriationRecord(r))),records=unique.records,catalog=new Map(p.items.map(i=>[i.id,i])),days=new Map(calendar.days.map(d=>[d.date,d.hours])),diagnostics=unique.duplicates.map(({record,original})=>({row:record.row,ssId:record.ssId,severity:'info',detail:`Linha idêntica à ${original.row}; considerada uma única vez.`,duplicateOf:original.row})),totals={},lines=[];
  const base=Number.isFinite(Number(rules.baseDays))&&D(rules.baseDays).gt(0)&&D(rules.baseDays).lte(366)?D(rules.baseDays):null;
  if(!base)diagnostics.push({severity:'blocking',detail:'Informe os dias-base da Apropriação.',row:null});
  const nStart=timeSeconds(rules.nightStart),nEnd=timeSeconds(rules.nightEnd),weekEnd=timeSeconds(rules.weekdayEnd),friEnd=timeSeconds(rules.fridayEnd);
  if([nStart,nEnd,weekEnd,friEnd].some(v=>v===null))diagnostics.push({severity:'blocking',detail:'Confira os horários nas regras de cálculo.',row:null});
  for(const [id,price] of Object.entries(state.sourcePrices||{}))if(catalog.has(id)&&D(catalog.get(id).price).minus(price).abs().gt('.00000001'))diagnostics.push({severity:'blocking',row:null,detail:`O preço do item ${id} na QQP da Apropriação (${price}) diverge do cadastro (${catalog.get(id).price}). Confira a versão contratual antes de gerar os BMMs.`});
  for(const record of records){
    if(isExcludedAppropriationRecord(record))continue;
    const {row,fields:f,ssId,itemId,type,date}=record,item=catalog.get(itemId);const problem=detail=>diagnostics.push({row,ssId,severity:'blocking',detail});
    if(!item){problem(`Item ${itemId||'sem código'} não encontrado na QQP.`);continue;}
    if(!date){problem('Data da apropriação ausente ou inválida.');continue;}
    if(!autoItem(item)||/\bONIBUS\b/.test(normalize(item.description)))continue;
    if(p.dataPolicy>=2&&!item.pricingSource){problem(`Informe o preço do item ${itemId} em Itens contratuais ou na QQP da Apropriação.`);continue;}
    const weekday=new Date(date+'T12:00:00Z').getUTCDay(),nominal=weekday===5?D(rules.fridayHours):D(rules.weekdayHours),cal=days.get(date);
    const criterion=!f.K.formula?normalize(f.K.v):'',holiday=cal!==undefined&&cal!==null&&D(cal).isZero()&&weekday!==0&&weekday!==6;
    const manualNormal=rules.honorManualInputs?literal(f.X):null;
    const kind=['FER','DOM','SAB','DN'].includes(criterion)?criterion:holiday?'FER':cal===undefined&&manualNormal!==null&&D(manualNormal).gt(0)?'DN':weekday===0?'DOM':weekday===6?'SAB':'DN';
    const normal=kind==='DN'?(manualNormal!==null?D(manualNormal):rules.honorManualInputs&&cal!==undefined&&cal!==null&&D(cal).gt(0)?D(cal):nominal):D(0);
    const start=timeSeconds(f.H.v),exit=timeSeconds(f.I.v),breakSeconds=f.J.v===''?0:timeSeconds(f.J.v),manualWorked=rules.honorManualInputs?literal(f.T):null;
    let {hours:worked,end}=workDuration(start,exit,breakSeconds);
    if(manualWorked!==null&&D(manualWorked).gte(0))worked=D(manualWorked);
    const manualQty=rules.honorManualInputs?literal(f.U):null;
    if(cal===undefined&&weekday!==0&&weekday!==6&&manualNormal===null&&manualQty===null){problem('Calendário ou jornada da data não informado. Confira os complementos de outro período.');continue;}
    if(worked===null){if(manualQty!==null){worked=normal;diagnostics.push({row,ssId,severity:'info',detail:'Horário incompleto; usado proporcional explicitamente informado na Apropriação.'});}else{problem('Entrada, saída ou intervalo inválido; informe os horários ou uma medição explícita.');continue;}}
    const afterSchedule=kind==='DN'&&start!==null&&exit!==null&&exit>start&&start>=(weekday===5?friEnd:weekEnd)&&!(manualQty!==null&&D(manualQty).gt(0));
    const extraOnly=manualQty!==null&&D(manualQty).isZero()&&worked.gt(0)||afterSchedule;
    let quantity=manualQty!==null?D(manualQty):base&&kind==='DN'&&!extraOnly&&worked.gt(0)?D(1).div(base):D(0);
    const values=additionalHours({kind,worked,normal,equipment:type==='EQUIPAMENTOS',extraOnly,night:start===null||end===null||nStart===null||nEnd===null?0:nightHours(start,end,nStart,nEnd)});
    // P/Q/R/S are the authoritative additional quantities. Empty cells mean
    // zero; clock calculations are used for comparison, never to fill charges.
    const adjustments=[];
    let invalidAddon=false;
    for(const [col,kind] of [['P','20'],['Q','30'],['R','50'],['S','100']]){
      const cell=f[col];
      if(!cell?.formula&&cell?.t!=='e'&&String(cell?.v??'').trim()===''){
        if(!values[kind].isZero())adjustments.push(kind+'%');values[kind]=D(0);
      }else if(number(cell)){
        const input=D(cell.v);if(input.minus(values[kind]).abs().gt('.000001'))adjustments.push(kind+'%');values[kind]=input;
      }else if(cell?.formula&&cell.t==='str'&&cell.v===''){
        // A saved Excel formula returning "" explicitly means no additional.
        if(!values[kind].isZero())adjustments.push(kind+'%');values[kind]=D(0);
      }else if(cell?.formula||cell?.t==='e'||String(cell?.v??'').trim()!==''){
        problem(`Adicional ${kind}% na coluna ${col} sem quantidade válida. Confira o valor ou recalcule e salve a Apropriação.`);invalidAddon=true;
      }
    }
    if(invalidAddon)continue;
    if(quantity.isNegative()||Object.values(values).some(h=>h.isNegative())){problem('Há uma medição negativa na origem; confira o lançamento.');continue;}
    lines.push({row,ssId,itemId,group:record.group,date,kind,quantity,manualQty:manualQty!==null,worked,normal,addons:values,adjustments});
  }
  // When inputs have no explicit quantities, split a daily proportional among
  // the SS of the same anonymous person/day group instead of charging twice.
  const groups=new Map();for(const line of lines)if(!line.manualQty&&line.quantity.gt(0)){const entries=groups.get(line.group)||[];entries.push(line);groups.set(line.group,entries);}
  for(const entries of groups.values())if(entries.length>1){const shares=allocateDecimal(base?D(1).div(base):0,entries.map(l=>l.worked));entries.forEach((line,index)=>{line.quantity=shares[index];});}
  const add=(line,id,q)=>{if(q.isZero())return;totals[line.ssId]??={};totals[line.ssId][id]=D(totals[line.ssId][id]).plus(q).toString();};
  for(const line of lines){
    add(line,line.itemId,line.quantity);
    for(const [kind,hours] of Object.entries(line.addons))if(hours.gt(0)){
      const id=p.addonMap[line.itemId]?.[kind];if(!id||!catalog.has(id)||p.dataPolicy>=2&&!catalog.get(id).pricingSource){diagnostics.push({row:line.row,ssId:line.ssId,severity:'blocking',detail:`Adicional ${kind}% sem item/tarifa para ${line.itemId}.`});continue;}add(line,id,hours);
    }
    if(line.adjustments.length)diagnostics.push({row:line.row,ssId:line.ssId,severity:'info',detail:'Respeitado ajuste explícito da origem: '+line.adjustments.join(', ')+'.'});
  }
  const amount=sum(Object.values(totals).flatMap(items=>Object.entries(items).map(([id,q])=>D(q).mul(catalog.get(id)?.price||0))));
  const sourceAmount=sum(records.filter(r=>!isExcludedAppropriationRecord(r)&&catalog.has(r.itemId)&&autoItem(catalog.get(r.itemId))&&!/\bONIBUS\b/.test(normalize(catalog.get(r.itemId).description))).flatMap(r=>[['U',r.itemId],...Object.entries({P:'20',Q:'30',R:'50',S:'100'}).map(([col,kind])=>[col,p.addonMap[r.itemId]?.[kind]])].map(([col,id])=>number(r.fields[col])&&catalog.has(id)?D(r.fields[col].v).mul(catalog.get(id).price):0)));
  return {totals,diagnostics,summary:{rows:state.records.length,uniqueRows:records.length,duplicateRows:unique.duplicates.length,calculated:lines.length,ss:Object.keys(totals).length,amount:amount.toString(),sourceAmount:sourceAmount.toString(),difference:amount.minus(sourceAmount).toString(),worked:sum(lines.map(l=>l.worked)).toString(),proportional:sum(lines.map(l=>l.quantity)).toString(),hours:Object.fromEntries(['20','30','50','100'].map(kind=>[kind,sum(lines.map(l=>l.addons[kind])).toString()])),adjustments:diagnostics.filter(d=>d.severity==='info'&&!d.duplicateOf).length}};
}

export function applyAppropriationCalculation(p){
  const state=p.appropriation,result=calculateAppropriation(p,state),automatic=p.items.filter(autoItem),busIds=new Set(p.busRateio?.basis.buses.map(r=>r.itemId)||[]);
  const adjusted=adjustedAppropriationTotals(p,result.totals),baseTotals=result.totals;
  if(adjusted.count){
    result.totals=adjusted.totals;
    const before=result.summary.amount;result.summary={...result.summary,amountBeforeAdjustments:before,measurementAdjustmentAmount:adjusted.amount.toString(),measurementAdjustmentItems:adjusted.count,amount:D(before).plus(adjusted.amount).toString(),difference:D(before).plus(adjusted.amount).minus(result.summary.sourceAmount).toString()};
  }
  state.addonPolicy=APPROPRIATION_ADDON_POLICY;
  state.duplicatePolicy=APPROPRIATION_DUPLICATE_POLICY;
  state.totals=result.totals;state.diagnostics=result.diagnostics;state.summary=result.summary;
  if(adjusted.count)state.baseTotals=baseTotals;else delete state.baseTotals;
  for(const ss of p.ss){
    let changed=false;
    for(const item of automatic){if(busIds.has(item.id)||ss.origins[item.id]?.kind==='manual')continue;
      const qty=result.totals[ss.id]?.[item.id]||'0';if(!D(ss.quantities[item.id]).eq(qty))changed=true;
      if(!D(qty).isZero()||ss.quantities[item.id]!==undefined){ss.quantities[item.id]=qty;ss.origins[item.id]={...(adjusted.origins[ss.id]?.[item.id]||{kind:'appropriation-calculated',file:state.source.file,sheet:'APROPRIAÇÃO',note:'Jornada, calendário e ajustes explícitos da Apropriação.'}),updatedAt:new Date().toISOString()};delete ss.sourcePrices[item.id];}
    }
    if(changed||state.records.some(r=>r.ssId===ss.id)){if(ss.approved)ss.revision++;ss.approved=false;delete ss.approvedAt;}
  }
  state.calculatedAt=new Date().toISOString();
  state.inputSignature=appropriationInputSignature(state);
  state.priceSignature=appropriationPrices(p);
  if(p.measurementAdjustments?.length)state.adjustmentSignature=measurementAdjustmentSignature(p);else delete state.adjustmentSignature;
  p.calculationRules={...state.rules,sourceBaseDays:state.calendar.baseDays};
  return result;
}
