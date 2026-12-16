import {clone,activeClosure,busRateioIsCurrent,audit} from './core.mjs';
import {calculateBusRateio,applyBusRateio} from './bus.mjs';

export function applyNonWorkingBusDays(project){
  if(!project.busRateio||activeClosure(project))return {project,changed:false};
  const result=calculateBusRateio(project);
  if(result.errors.length||!result.proportional.extraDays||result.currentApplied)return {project,changed:false};
  if(project.busRateio.applied&&!busRateioIsCurrent(project))return {project,changed:false,pending:true};
  const next=clone(project);next.busRateio.basis.nonWorkingDayPolicy=1;applyBusRateio(next);
  const days=result.proportional.vehicles.flatMap(v=>v.daily.filter(d=>d.directExtra).map(d=>({tag:v.tag,date:d.date,ss:d.ss,quantity:d.quantity.toString()})));
  audit(next,'Ônibus em dias não úteis cobrados diretamente',`${days.length} dias trabalhados fora de dias úteis · proporcional ${result.proportional.extraQuantity.toString()} · cobrança nas SS de origem, sem rateio.`);
  return {project:next,changed:true,days};
}
