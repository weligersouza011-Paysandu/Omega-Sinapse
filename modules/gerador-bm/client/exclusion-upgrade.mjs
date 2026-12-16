import {clone,D,activeClosure,audit,busInputSignature,busRateioIsCurrent} from './core.mjs';
import {isExcludedAppropriationStatus,isExcludedAppropriationRecord} from './appropriation-status.mjs';
import {applyAppropriationCalculation} from './appropriation.mjs';
import {calculateBusRateio,applyBusRateio} from './bus.mjs';

export function applyAppropriationExclusions(project){
  if(activeClosure(project))return {project,changed:false,closed:true};
  const records=project.appropriation?.records.filter(isExcludedAppropriationRecord)||[],functions=project.busRateio?.basis.functions.filter(r=>isExcludedAppropriationStatus(r.ss))||[],buses=project.busRateio?.basis.buses.filter(r=>isExcludedAppropriationStatus(r.ss))||[];
  if(!records.length&&!functions.length&&!buses.length)return {project,changed:false};
  const next=clone(project),stats={records:records.length,functionRows:functions.reduce((n,r)=>n+r.count,0),busRows:buses.reduce((n,r)=>n+r.records,0)},wasCurrent=project.busRateio&&busRateioIsCurrent(project);
  if(records.length){
    next.appropriation.records=next.appropriation.records.filter(r=>!isExcludedAppropriationRecord(r));
    const ignored=new Map((next.appropriation.ignored||[]).map(r=>[r.label,r.count]));for(const r of records){const label=r.sourceSs||r.ssId;ignored.set(label,(ignored.get(label)||0)+1);}next.appropriation.ignored=[...ignored].map(([label,count])=>({label,count}));
    applyAppropriationCalculation(next);
  }
  let busApplied=false,busSignatureRefreshed=false;
  if(next.busRateio){
    next.busRateio.basis.functions=next.busRateio.basis.functions.filter(r=>!isExcludedAppropriationStatus(r.ss));next.busRateio.basis.buses=next.busRateio.basis.buses.filter(r=>!isExcludedAppropriationStatus(r.ss));
    const result=calculateBusRateio(next);
    if(!result.errors.length){
      const sameQuantities=result.rows.every(row=>result.items.every(item=>D(next.ss.find(s=>s.id===row.id).quantities[item.id]).eq(row.items[item.id]?.quantity||0)));
      if(wasCurrent&&sameQuantities){next.busRateio.applied.signature=busInputSignature(next);busSignatureRefreshed=true;}
      else if(wasCurrent||!project.busRateio.applied&&buses.length>0){applyBusRateio(next);busApplied=true;}
    }
  }
  audit(next,'Linhas sem medição desconsideradas',`${stats.records} apontamentos, ${stats.functionRows} registros de função e ${stats.busRows} registros de ônibus marcados como desmobilização ou manutenção retirados dos cálculos e pesos. Lançamentos manuais preservados.`);
  return {project:next,changed:true,stats,busApplied,busSignatureRefreshed};
}
export const applyDemobilizationExclusions=applyAppropriationExclusions;
