import {D,sum,normalize} from './core.mjs';
import {isExcludedAppropriationStatus} from './appropriation-status.mjs';
import {savedBusWorkEvidence,isWeekend} from './bus-work.mjs';

const numeric=cell=>cell&&cell.t!=='e'&&cell.v!==''&&Number.isFinite(Number(cell.v));
const dateOf=serial=>Number.isFinite(Number(serial))&&Number(serial)>0?new Date(Date.UTC(1899,11,30)+Math.floor(Number(serial))*86400000).toISOString().slice(0,10):'';
export const busTag=tag=>normalize(tag);

export function readBusCalendar(sheet){
  const days=[];
  for(const [ref,cell] of Object.entries(sheet||{}))if(/^B\d+$/.test(ref)&&Number(ref.slice(1))>=9&&numeric(cell)){
    const date=dateOf(cell.v),normal=sheet['F'+ref.slice(1)];if(date)days.push({date,normal:numeric(normal)?Number(normal.v)>0:null});
  }
  const base=sheet?.F7;
  return {baseDays:numeric(base)&&D(base.v).gt(0)?D(base.v).toString():'',days};
}

function resolveMode(vehicle,config,lookup,calendar){
  const choice=config.vehicleChoices?.[vehicle.key];
  const origins=[...new Set(vehicle.sourceRecords.filter(r=>calendar.get(r.date)===true&&!isWeekend(r.date)).map(r=>config.poolLabels.some(label=>normalize(label)===normalize(r.ss))?'pool':lookup.get(normalize(r.ss))||'unknown:'+r.ss))];
  const directIds=origins.filter(id=>id!=='pool'&&!id.startsWith('unknown:'));
  const defaultMode=origins.length===1&&origins[0]==='pool'?'pool':origins.length===1&&directIds.length===1?'direct':'source';
  return {mode:choice?.mode||defaultMode,ssId:choice?.ssId??(directIds.length===1?directIds[0]:'')};
}

export function calculateBusProportional(p,{allowLegacy=false}={}){
  const {basis,config}=p.busRateio,errors=[],warnings=[];
  const activeBuses=basis.buses.filter(r=>!isExcludedAppropriationStatus(r.ss));
  if(!activeBuses.length&&p.appropriation)return {records:[],vehicles:[],errors,warnings,legacy:false,ready:true,baseDays:null,days:0,nonWorkingDays:0};
  if(basis.version!==2){
    if(!allowLegacy)errors.push('Reimporte a Apropriação para carregar as tags e o calendário dos ônibus. Esta base antiga contém somente totais.');
    return {records:activeBuses,vehicles:[],errors,warnings,legacy:true,ready:allowLegacy,baseDays:null,days:0,nonWorkingDays:0};
  }
  const lookup=new Map(p.ss.flatMap(s=>[s.id,...s.aliases].map(a=>[normalize(a),s.id]))),calendar=new Map(basis.calendar.days.map(day=>[day.date,day.normal]));
  const baseValue=config.baseDays??basis.calendar.baseDays,baseDays=Number.isFinite(Number(baseValue))&&Number(baseValue)>0&&Number(baseValue)<=366?D(baseValue):null;
  if(!baseDays)errors.push('Informe os dias-base da medição para calcular o proporcional dos ônibus.');
  const period=config.dateMode==='period'?p.settings:config,inRange=r=>config.dateMode==='all'||r.date&&r.date>=period.start&&r.date<=period.end;
  const vehicles=new Map();
  for(const record of activeBuses){
    const tag=busTag(record.tag),vehicle=vehicles.get(tag)||{key:tag,tag:record.tag||'Sem tag',sourceRecords:[],sourceSs:[],itemIds:new Set(),days:0,nonWorkingDays:0,extraDays:0,extraQuantity:D(0),quantity:D(0),sourceQuantity:D(0),direct:D(0),pool:D(0),daily:[],pending:false};
    vehicle.sourceRecords.push(record);vehicle.itemIds.add(record.itemId);vehicles.set(tag,vehicle);
  }
  const records=[];
  for(const vehicle of vehicles.values()){
    Object.assign(vehicle,resolveMode(vehicle,config,lookup,calendar));
    if(!vehicle.key){errors.push('Há um ônibus sem tag na Apropriação. Preencha sua identificação antes de aplicar o cálculo.');vehicle.pending=true;}
    if(!['source','pool','direct'].includes(vehicle.mode)){errors.push(`Selecione uma medição válida para ${vehicle.tag}.`);vehicle.pending=true;}
    if(vehicle.mode==='direct'&&!p.ss.some(s=>s.id===vehicle.ssId)){errors.push(`Escolha a SS para medir diretamente o ônibus ${vehicle.tag}.`);vehicle.pending=true;}
    const daily=new Map();
    for(const record of vehicle.sourceRecords.filter(inRange)){
      const list=daily.get(record.date)||[];list.push(record);daily.set(record.date,list);
      vehicle.sourceQuantity=vehicle.sourceQuantity.plus(record.quantity);
    }
    vehicle.sourceSs=[...new Set(vehicle.sourceRecords.map(r=>r.ss))];
    for(const [date,entries] of [...daily].sort(([a],[b])=>a.localeCompare(b))){
      const calendarNormal=calendar.get(date),normal=calendarNormal===true&&!isWeekend(date),itemIds=new Set(entries.map(r=>r.itemId));
      if(calendarNormal!==true&&calendarNormal!==false){errors.push(`O calendário não informa se ${date||'a data em branco'} é útil para ${vehicle.tag}. Importe o calendário completo.`);vehicle.pending=true;}
      if(itemIds.size!==1){errors.push(`O ônibus ${vehicle.tag} tem mais de um item da QQP em ${date}. Confira os lançamentos.`);vehicle.pending=true;}
      const assignments=[...new Set(entries.map(r=>config.poolLabels.some(label=>normalize(label)===normalize(r.ss))?'pool':lookup.get(normalize(r.ss))||'unknown:'+r.ss))];
      if(normal===true&&vehicle.mode==='source'&&assignments.length>1){errors.push(`${vehicle.tag} tem mais de um destino em ${date}. Escolha rateio ou uma SS direta para esse ônibus.`);vehicle.pending=true;}
      if(entries.reduce((n,r)=>n+r.records,0)>1)warnings.push(`${vehicle.tag} tem mais de um lançamento em ${date}; o dia é contado uma única vez.`);
      const day={date,normal,known:typeof calendarNormal==='boolean',itemId:entries[0].itemId,sourceSs:[...new Set(entries.map(r=>r.ss))],sourceQuantity:sum(entries.map(r=>r.quantity)),quantity:D(0),directExtra:false};
      if(day.known){if(day.normal)vehicle.days++;else vehicle.nonWorkingDays++;}
      day.ss=vehicle.mode==='pool'?config.poolLabels[0]||'RATEIO ONIBUS':vehicle.mode==='direct'?vehicle.ssId:assignments.length===1?entries[0].ss:'DESTINO NÃO DEFINIDO';
      if(day.known&&!day.normal){
        const evidence=entries.map(record=>({record,evidence:savedBusWorkEvidence(p,record)}));
        if(evidence.some(r=>r.evidence.manualQuantity!==null&&D(r.evidence.manualQuantity).lt(0))){errors.push(`Há proporcional manual negativo para ${vehicle.tag} em ${date}. Confira o lançamento.`);vehicle.pending=true;}
        const worked=evidence.filter(({evidence})=>evidence.manualQuantity!==null?D(evidence.manualQuantity).gt(0):evidence.worked===true);
        if(worked.length&&baseDays){
          const sourceIds=[...new Set(worked.map(({record})=>lookup.get(normalize(record.ss))).filter(Boolean))],unknown=worked.filter(({record})=>!lookup.has(normalize(record.ss))&&!config.poolLabels.some(s=>normalize(s)===normalize(record.ss)));
          const destination=sourceIds.length===1&&!unknown.length?sourceIds[0]:sourceIds.length===0&&!unknown.length&&vehicle.mode==='direct'?vehicle.ssId:null;
          if(!destination){errors.push(`${vehicle.tag} trabalhou em ${date} fora de dia útil. Informe uma única SS de origem para a cobrança direta; esse dia não participa do rateio.`);vehicle.pending=true;}
          day.ss=destination||'SS DIRETA PENDENTE';day.directExtra=true;
          const explicit=worked.map(r=>r.evidence.manualQuantity).filter(q=>q!==null);day.quantity=explicit.length?explicit.reduce((a,b)=>D(a).gte(b)?a:D(b),D(0)):D(1).div(baseDays);
          vehicle.extraDays++;vehicle.extraQuantity=vehicle.extraQuantity.plus(day.quantity);
        }else if(entries.some(r=>r.valid>0&&D(r.quantity).gt(0)&&savedBusWorkEvidence(p,r).worked===null)){
          errors.push(`Reimporte a Apropriação para verificar o trabalho de ${vehicle.tag} em ${date}; esta base antiga não guarda os horários desse dia.`);vehicle.pending=true;
        }
      }
      vehicle.daily.push(day);
    }
    if(!baseDays)vehicle.pending=true;
    const ordinaryQuantity=baseDays?D(vehicle.days).div(baseDays):D(0);vehicle.quantity=ordinaryQuantity.plus(vehicle.extraQuantity);
    let assigned=D(0),processed=0;
    for(const day of vehicle.daily){
      if(day.normal&&baseDays){processed++;day.quantity=processed===vehicle.days?ordinaryQuantity.minus(assigned):D(1).div(baseDays);assigned=assigned.plus(day.quantity);}
      if(!day.directExtra&&config.poolLabels.some(label=>normalize(label)===normalize(day.ss)))vehicle.pool=vehicle.pool.plus(day.quantity);else vehicle.direct=vehicle.direct.plus(day.quantity);
      records.push({date:day.date,tag:vehicle.tag,ss:day.ss,itemId:day.itemId,quantity:day.quantity.toString(),valid:day.quantity.gt(0)?1:0,missing:0,records:1,directExtra:day.directExtra});
    }
  }
  const list=[...vehicles.values()].sort((a,b)=>a.tag.localeCompare(b.tag,'pt-BR',{numeric:true}));
  return {records,vehicles:list,errors:[...new Set(errors)],warnings:[...new Set(warnings)],legacy:false,ready:!list.some(v=>v.pending),baseDays,days:list.reduce((n,v)=>n+v.days,0),nonWorkingDays:list.reduce((n,v)=>n+v.nonWorkingDays,0),extraDays:list.reduce((n,v)=>n+v.extraDays,0),extraQuantity:sum(list.map(v=>v.extraQuantity))};
}

export function setBusVehicleChoices(p,choices,baseDays){
  const available=new Set(p.busRateio.basis.buses.map(r=>busTag(r.tag))),next={};
  for(const [tag,choice] of Object.entries(choices)){
    if(!available.has(tag)||!['source','pool','direct'].includes(choice.mode))throw Error('Seleção de ônibus inválida.');
    if(choice.mode==='direct'&&!p.ss.some(s=>s.id===choice.ssId))throw Error(`Escolha a SS direta de ${tag}.`);
    next[tag]={mode:choice.mode,ssId:choice.mode==='direct'?choice.ssId:''};
  }
  const n=D(baseDays);if(!n.isFinite()||n.lte(0)||n.gt(366))throw Error('Informe dias-base maiores que zero e de até 366 dias.');
  p.busRateio.config={...p.busRateio.config,baseDays:n.toString(),vehicleChoices:next};
}
