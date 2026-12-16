export function validateAppropriation(state){
  if(!state)return;
  if(state.version!==1||!state.source||!Array.isArray(state.records)||state.records.length>200000||!state.calendar||!Array.isArray(state.calendar.days)||!state.rules||!Array.isArray(state.diagnostics)||!state.summary||!state.totals)throw Error('Base de cálculo da Apropriação inválida.');
  for(const r of state.records)if(!Number.isSafeInteger(r.row)||typeof r.ssId!=='string'||typeof r.itemId!=='string'||typeof r.date!=='string'||!r.fields)throw Error('Apontamento inválido no backup.');
  for(const key of ['baseDays','weekdayHours','fridayHours'])if(state.rules[key]!==''&&(!Number.isFinite(Number(state.rules[key]))||Number(state.rules[key])<=0||Number(state.rules[key])>366))throw Error('Regra de jornada inválida no backup.');
  for(const day of state.calendar.days)if(typeof day.date!=='string'||day.hours!==null&&!Number.isFinite(Number(day.hours)))throw Error('Calendário de jornada inválido.');
  if(typeof state.rules.honorManualInputs!=='boolean')throw Error('Regra de ajustes explícitos inválida.');
  for(const price of Object.values(state.sourcePrices||{}))if(!Number.isFinite(Number(price))||Number(price)<0)throw Error('Preço de origem inválido.');
}
