import {clone,D,normalize,activeClosure,audit,busInputSignature,busRateioIsCurrent} from './core.mjs';
import {applyAppropriationCalculation} from './appropriation.mjs';
import {appropriationIsCurrent} from './appropriation-signature.mjs';
import {isExcludedAppropriationRecord} from './appropriation-status.mjs';
import {APPROPRIATION_DUPLICATE_POLICY,uniqueAppropriationRecords} from './appropriation-duplicates.mjs';
import {calculateBusRateio,applyBusRateio} from './bus.mjs';
import {isBusItem} from './manual.mjs';

export function applyAppropriationDuplicatePolicy(project){
  if(!project.appropriation||activeClosure(project)||!appropriationIsCurrent(project))return {project,changed:false};
  if(project.appropriation.duplicatePolicy===APPROPRIATION_DUPLICATE_POLICY&&(!project.busRateio||project.busRateio.basis.duplicatePolicy===APPROPRIATION_DUPLICATE_POLICY))return {project,changed:false};
  const next=clone(project),duplicates=uniqueAppropriationRecords(project.appropriation.records.filter(r=>!isExcludedAppropriationRecord(r))).duplicates;
  const wasBusCurrent=project.busRateio&&busRateioIsCurrent(project),changes=[];
  applyAppropriationCalculation(next);
  // Keep unaffected origins/approvals and all explicit manual overrides.
  next.ss=next.ss.map(ss=>{
    const old=project.ss.find(s=>s.id===ss.id);let changed=false;
    for(const id of new Set([...Object.keys(old.quantities),...Object.keys(ss.quantities)])){
      if(isBusItem(next.items.find(i=>i.id===id))||D(ss.quantities[id]).eq(D(old.quantities[id]))){for(const key of ['quantities','origins','sourcePrices'])if(old[key]?.[id]===undefined)delete ss[key][id];else ss[key][id]=clone(old[key][id]);}
      else {changed=true;changes.push({ssId:ss.id,itemId:id,before:D(old.quantities[id]).toString(),after:D(ss.quantities[id]).toString()});}
    }
    return changed?ss:clone(old);
  });
  let busApplied=false,busSignatureRefreshed=false;
  if(next.busRateio){
    const basis=next.busRateio.basis;
    if(basis.duplicatePolicy!==APPROPRIATION_DUPLICATE_POLICY){
      const unresolved=[];
      for(const {record} of duplicates){
        const role=normalize(record.sourceFunction||next.items.find(i=>i.id===record.itemId)?.description),ss=normalize(record.sourceSs||record.ssId);
        const functions=basis.functions.filter(f=>f.date===record.date&&normalize(f.ss)===ss&&normalize(f.type)===normalize(record.type)&&normalize(f.function)===role);
        if(functions.length===1&&functions[0].count>0)functions[0].count--;
        else unresolved.push(record.row);
        if(record.busTag){
          const buses=basis.buses.filter(b=>b.date===record.date&&normalize(b.ss)===ss&&b.itemId===record.itemId&&normalize(b.tag)===normalize(record.busTag));
          if(buses.length!==1||buses[0].records<2){unresolved.push(record.row);continue;}
          const bus=buses[0],cell=record.fields.U;bus.records--;
          if(cell?.t!=='e'&&String(cell?.v??'').trim()!==''&&Number.isFinite(Number(cell.v))){bus.quantity=D(bus.quantity).minus(cell.v).toString();bus.valid--;}
          else bus.missing--;
        }
      }
      basis.functions=basis.functions.filter(f=>f.count>0);
      basis.duplicatePolicy=APPROPRIATION_DUPLICATE_POLICY;
      basis.duplicates=duplicates.map(({record,original})=>({row:record.row,duplicateOf:original.row}));
      if(unresolved.length)basis.duplicateRebuildRequired=[...new Set(unresolved)];
    }
    const result=calculateBusRateio(next);
    if(!result.errors.length){
      const sameQuantities=result.rows.every(row=>result.items.every(item=>D(next.ss.find(s=>s.id===row.id).quantities[item.id]).eq(row.items[item.id]?.quantity||0)));
      if(wasBusCurrent&&sameQuantities){next.busRateio.applied.signature=busInputSignature(next);busSignatureRefreshed=true;}
      else if(wasBusCurrent||!project.busRateio.applied){applyBusRateio(next);busApplied=true;}
    }
  }
  audit(next,'Linhas idênticas consideradas uma única vez',`${duplicates.length} linhas repetidas desconsideradas nos proporcionais, adicionais e pesos. Apontamentos com horários ou dados diferentes permanecem separados. Lançamentos manuais preservados.`);
  return {project:next,changed:true,duplicates:duplicates.map(({record,original})=>({row:record.row,duplicateOf:original.row,ssId:record.ssId,itemId:record.itemId,date:record.date})),changes,busApplied,busSignatureRefreshed};
}
