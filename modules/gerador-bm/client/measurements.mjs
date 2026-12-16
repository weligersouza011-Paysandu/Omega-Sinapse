import {clone,consolidated,nextMeasurement,validateProject,audit} from './core.mjs';

export function measurementInfo(p){return {id:p.id,contract:p.settings.contract,measurement:p.settings.measurement,start:p.settings.start,end:p.settings.end,total:consolidated(p).total.toString()};}
export function sameMeasurement(a,b){return String(a).trim().replace(/^0+(?=\d)/,'')===String(b).trim().replace(/^0+(?=\d)/,'');}
export async function measurementId(contract,number){
  const value=String(contract).trim()+'\u0000'+String(number).trim().replace(/^0+(?=\d)/,'');
  return 'bm-'+[...new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(value)))].map(v=>v.toString(16).padStart(2,'0')).join('');
}
export function validateMeasurementSettings(settings){
  if(!/^[1-9]\d{0,5}$/.test(settings.measurement))throw Error('Informe um número de medição inteiro maior que zero.');
  const validDate=s=>/^\d{4}-\d{2}-\d{2}$/.test(s)&&!Number.isNaN(Date.parse(s))&&new Date(s).toISOString().slice(0,10)===s;
  if(!validDate(settings.start)||!validDate(settings.end)||settings.start>settings.end)throw Error('Informe um período válido para a medição.');
}
export async function createMeasurementProject(current,settings,{carryHistory=false}={}){
  validateMeasurementSettings(settings);
  if(!current.settings.contract.trim())throw Error('Informe o contrato em Configuração antes de criar outra medição.');
  if(sameMeasurement(current.settings.measurement,settings.measurement))throw Error('Esta é a medição que já está aberta.');
  let p;
  if(carryHistory){
    if(Number(settings.measurement)!==Number(current.settings.measurement)+1||settings.start<=current.settings.end)throw Error('Para transferir acumulados, informe o número seguinte e um período posterior ao atual.');
    p=clone(current);nextMeasurement(p,settings);delete p.editingDrafts;
  }else{
    p={schema:1,dataPolicy:current.dataPolicy,settings:{...clone(current.settings),...settings,previousAmount:'0',historyVerified:false},items:clone(current.items),layout:clone(current.layout||[]),addonMap:clone(current.addonMap||{}),templateRefs:clone(current.templateRefs||{}),previousQuantities:{},ss:[],imports:[],audit:[],closures:[],reviews:{},referenceIssues:[]};
    if(current.calculationRules)p.calculationRules=clone(current.calculationRules);
    if(current.sinapse){p.sinapse=clone(current.sinapse);delete p.sinapse.apropriacao;}
    audit(p,'Medição criada',`BM ${settings.measurement} · ${settings.start} a ${settings.end}. Catálogo e modelos do contrato reaproveitados.`);
  }
  p.id=await measurementId(p.settings.contract,settings.measurement);
  return validateProject(p);
}
export function sortMeasurements(rows){return [...rows].sort((a,b)=>String(b.measurement).localeCompare(String(a.measurement),'pt-BR',{numeric:true})||String(b.start).localeCompare(String(a.start)));}
