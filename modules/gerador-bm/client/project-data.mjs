import {D,clone,audit} from './core.mjs';
import {applyAppropriationCalculation} from './appropriation.mjs';
import {applyBusRateio,calculateBusRateio} from './bus.mjs';

export const DATA_POLICY=2;
export function blankProject(catalog){
  const p=clone(catalog);
  p.id='omega-medicoes';p.dataPolicy=DATA_POLICY;
  p.settings={contract:'',company:'Ômega Serviços e Montagens Industriais',measurement:'1',start:'',end:'',qqpVersion:'',contractValue:'0',previousAmount:'0',historyVerified:false,rounding:'full'};
  for(const item of p.items){item.price='0';item.contractQty='0';delete item.pricingSource;delete item.quantitySource;}
  p.previousQuantities={};p.ss=[];p.imports=[];p.audit=[];p.closures=[];p.reviews={};p.referenceIssues=[];p.templateRefs={};
  delete p.busRateio;delete p.appropriation;delete p.calculationRules;delete p.measurementAdjustments;
  return p;
}

// Only operational origins survive the upgrade. The original browser state is
// archived by the caller before saving the cleaned project.
export function migrateModelData(project){
  if(project.dataPolicy>=DATA_POLICY)return {project,changed:false};
  const p=clone(project);p.dataPolicy=DATA_POLICY;
  const changedItems=new Map();
  for(const entry of [...(p.audit||[])].reverse())if(entry.action==='Item contratual alterado'){
    const m=entry.detail.match(/^(\S+) · (preço|quantidade) = /);if(m){const value=changedItems.get(m[1])||{};value[m[2]]=true;changedItems.set(m[1],value);}
  }
  for(const item of p.items){
    const edited=changedItems.get(item.id),sourcePrice=p.appropriation?.sourcePrices?.[item.id];
    if(edited?.preço)item.pricingSource={kind:'manual'};
    else if(sourcePrice!==undefined){item.price=sourcePrice;item.pricingSource={kind:'appropriation',...p.appropriation.source};}
    else{item.price='0';delete item.pricingSource;}
    if(edited?.quantidade)item.quantitySource={kind:'manual'};else item.contractQty='0';
  }
  let removed=0;
  if(p.busRateio&&!p.appropriation){p.busPreferences=clone(p.busRateio.config);delete p.busRateio;}
  for(const ss of p.ss){
    for(const id of Object.keys(ss.quantities))if(!['manual','appropriation','appropriation-calculated',...(p.appropriation?['bus-rateio']:[])].includes(ss.origins[id]?.kind)){
      delete ss.quantities[id];delete ss.origins[id];delete ss.sourcePrices[id];removed++;
    }
    ss.approved=false;delete ss.approvedAt;
    if(!Object.values(ss.quantities).some(q=>!D(q).isZero())){ss.included=false;ss.autoExcluded=true;}
  }
  p.previousQuantities={};
  // These are identifiers for the retired example defaults, never input values.
  if(D(p.settings.previousAmount).eq('143213847.14'))p.settings.previousAmount='0';
  if(D(p.settings.contractValue).eq('157087293.70'))p.settings.contractValue='0';
  else if(!D(p.settings.contractValue).isZero())p.settings.contractValueSource='manual';
  p.settings.historyVerified=false;p.referenceIssues=[];p.reviews={};
  for(const closure of p.closures||[])if(!closure.snapshot?.dataPolicy)closure.requiresRebuild=true;
  p.imports=p.imports.filter(i=>p.appropriation&&i.hash===p.appropriation.source.hash);
  p.modelDataCleanup={at:new Date().toISOString(),removed,backupAvailable:true,needsSourceRefresh:true};
  if(p.appropriation){applyAppropriationCalculation(p);if(p.busRateio&&!calculateBusRateio(p).errors.length)applyBusRateio(p);}
  audit(p,'Dados de exemplo retirados','Modelos passam a fornecer somente estrutura e formatação. Lançamentos manuais e dados operacionais preservados.');
  return {project:p,changed:true};
}
