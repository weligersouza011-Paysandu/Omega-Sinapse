import {clone,D,activeClosure,audit} from './core.mjs';
import {applyAppropriationCalculation,APPROPRIATION_ADDON_POLICY} from './appropriation.mjs';
import {appropriationIsCurrent} from './appropriation-signature.mjs';

export function applyAppropriationAddonPriority(project){
  if(!project.appropriation||project.appropriation.addonPolicy===APPROPRIATION_ADDON_POLICY||activeClosure(project)||!appropriationIsCurrent(project))return {project,changed:false};
  const next=clone(project),changes=[];
  applyAppropriationCalculation(next);
  next.ss=next.ss.map(ss=>{
    const old=project.ss.find(s=>s.id===ss.id);
    let changed=false;
    for(const id of new Set([...Object.keys(ss.quantities),...Object.keys(old.quantities)])){
      if(!D(ss.quantities[id]).eq(D(old.quantities[id]))){changed=true;changes.push({ssId:ss.id,itemId:id,before:D(old.quantities[id]).toString(),after:D(ss.quantities[id]).toString()});}
      else for(const key of ['quantities','origins','sourcePrices'])if(old[key]?.[id]===undefined)delete ss[key][id];else ss[key][id]=clone(old[key][id]);
    }
    return changed?ss:clone(old);
  });
  audit(next,'Adicionais da Apropriação priorizados','P: 20%; Q: 30%; R: 50%; S: 100%. Quantidades válidas da origem prevalecem, incluindo resultados de fórmulas. Células vazias ou zeradas não geram cobrança de adicional. '+changes.length+' itens atualizados; lançamentos manuais preservados.');
  return {project:next,changed:true,changes};
}
