// Change detection only; source provenance uses the XLSX SHA-256 separately.
export function appropriationInputSignature(state){
  const text=JSON.stringify({rules:state.rules,records:state.records,calendar:state.calendar,sourcePrices:state.sourcePrices,...(state.addonPolicy?{addonPolicy:state.addonPolicy}:{}),...(state.duplicatePolicy?{duplicatePolicy:state.duplicatePolicy}:{})});let a=2166136261,b=2246822519;
  for(let i=0;i<text.length;i++){const c=text.charCodeAt(i);a=Math.imul(a^c,16777619);b=Math.imul(b^c,3266489917);}
  return text.length+':'+(a>>>0).toString(16)+':'+(b>>>0).toString(16);
}
export const appropriationPrices=p=>JSON.stringify(p.items.map(i=>[i.id,i.price]));
export const measurementAdjustmentSignature=p=>p.measurementAdjustments?.length?JSON.stringify({scope:[p.id,p.settings.contract,String(p.settings.measurement),p.settings.start,p.settings.end],adjustments:p.measurementAdjustments}):'';
export function appropriationIsCurrent(p){return !p.appropriation||p.appropriation.inputSignature===appropriationInputSignature(p.appropriation)&&p.appropriation.priceSignature===appropriationPrices(p)&&(p.appropriation.adjustmentSignature||'')===measurementAdjustmentSignature(p);}
