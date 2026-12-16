import {clone,D,normalize,audit,activeClosure,busRateioIsCurrent,busInputSignature} from '../client/core.mjs';
import {prepareAppropriation,applyAppropriationCalculation,isAutomaticItem} from '../client/appropriation.mjs';
import {calculateBusRateio,applyBusRateio} from '../client/bus.mjs';
import {isBusItem} from '../client/manual.mjs';

export function bindAppropriationSs(project,book,{sourceLabel,targetId,sourceHash}){
  if(activeClosure(project))throw Error('A medição está fechada. Abra uma revisão antes de reclassificar apontamentos.');
  if(!project.appropriation||project.appropriation.source.hash!==sourceHash)throw Error('Use a mesma versão da Apropriação já importada.');
  if(!sourceLabel||!targetId||!project.ss.some(s=>s.id===targetId))throw Error('SS ou identificação de origem não encontrada.');
  const next=clone(project),target=next.ss.find(s=>s.id===targetId),knownRows=new Map(project.appropriation.records.map(r=>[r.row,r]));
  for(const ss of next.ss)if(ss.id!==targetId)ss.aliases=ss.aliases.filter(a=>normalize(a)!==normalize(sourceLabel));
  if(!target.aliases.some(a=>normalize(a)===normalize(sourceLabel)))target.aliases.push(sourceLabel);
  const prepared=prepareAppropriation(next,book,project.appropriation.source),assigned=prepared.records.filter(r=>normalize(r.sourceSs)===normalize(sourceLabel));
  if(!assigned.length||assigned.some(r=>r.ssId!==targetId))throw Error('A identificação de origem não foi vinculada exclusivamente à SS escolhida.');
  if(assigned.every(r=>knownRows.get(r.row)?.ssId===targetId&&normalize(knownRows.get(r.row)?.sourceSs)===normalize(sourceLabel))&&project.ss.find(s=>s.id===targetId).aliases.some(a=>normalize(a)===normalize(sourceLabel))&&!project.appropriation.ignored.some(r=>normalize(r.label)===normalize(sourceLabel)))return {project,changed:false,assignedRows:assigned.map(r=>r.row),includedInBusWeights:false};
  for(const record of prepared.records){const old=knownRows.get(record.row);if(old&&old.ssId!==record.ssId&&normalize(record.sourceSs)!==normalize(sourceLabel))throw Error('Outra identificação de SS seria alterada.');if(!old&&normalize(record.sourceSs)!==normalize(sourceLabel))throw Error('Outra origem não solicitada seria importada.');
    // Re-reading the same source must retain previously confirmed corrections.
    if(old?.correction){
      const equal=(a,b)=>a&&b&&['v','t','formula'].every(key=>a[key]===b[key]);
      for(const [field,correction] of Object.entries(old.correction.fields)){
        if(!equal(record.fields[field],correction.before)&&!equal(record.fields[field],correction.after))throw Error('A correção da linha '+record.row+' diverge dos dados desta Apropriação.');
        record.fields[field]=clone(correction.after);
      }
      record.correction=clone(old.correction);
    }
  }
  for(const old of project.appropriation.records)if(!prepared.records.some(r=>r.row===old.row))throw Error('Um apontamento anterior desapareceria da Apropriação.');
  prepared.created=project.appropriation.created;prepared.newPeriod=project.appropriation.newPeriod;next.appropriation=prepared;
  applyAppropriationCalculation(next);
  for(const ss of next.ss){const old=project.ss.find(s=>s.id===ss.id);if(!old)throw Error('Uma SS não solicitada seria criada.');
    for(const item of next.items.filter(isBusItem))for(const key of ['quantities','origins','sourcePrices'])if(old[key][item.id]===undefined)delete ss[key][item.id];else ss[key][item.id]=clone(old[key][item.id]);
    for(const item of next.items.filter(i=>isAutomaticItem(i)&&!isBusItem(i)))if(ss.id!==targetId){if(!D(ss.quantities[item.id]).eq(D(old.quantities[item.id])))throw Error('O cálculo automático de '+ss.id+' seria alterado no item '+item.id);if(old.quantities[item.id]===undefined)delete ss.quantities[item.id];else ss.quantities[item.id]=old.quantities[item.id];if(old.origins[item.id]===undefined)delete ss.origins[item.id];else ss.origins[item.id]=clone(old.origins[item.id]);if(old.sourcePrices[item.id]===undefined)delete ss.sourcePrices[item.id];else ss.sourcePrices[item.id]=old.sourcePrices[item.id];}
    if(ss.id!==targetId){ss.revision=old.revision;ss.approved=old.approved;if(old.approvedAt)ss.approvedAt=old.approvedAt;else delete ss.approvedAt;}
  }
  let includedInBusWeights=false,busSignatureRefreshed=false;
  if(next.busRateio){
    const originalFilters=next.busRateio.basis.defaults?.eligibleRawSs||[],sourceSelected=originalFilters.some(label=>normalize(label)===normalize(sourceLabel)||normalize(label)===normalize(targetId));
    if(sourceSelected&&!next.busRateio.config.eligibleSs.includes(targetId)){next.busRateio.config.eligibleSs.push(targetId);includedInBusWeights=true;}
    const result=calculateBusRateio(next);if(result.errors.length)throw Error('Rateio precisa de conferência: '+result.errors.join(' '));
    const sameQuantities=result.rows.every(row=>result.items.every(item=>D(next.ss.find(s=>s.id===row.id).quantities[item.id]).eq(row.items[item.id]?.quantity||0)));
    if(busRateioIsCurrent(project)&&sameQuantities){next.busRateio.applied.signature=busInputSignature(next);busSignatureRefreshed=true;}else applyBusRateio(next);
  }
  audit(next,'Identificação de origem vinculada à SS',`${sourceLabel} → ${targetId} · ${assigned.length} apontamentos exclusivos. Manuais preservados.`);
  return {project:next,changed:true,assignedRows:assigned.map(r=>r.row),includedInBusWeights,busSignatureRefreshed};
}
