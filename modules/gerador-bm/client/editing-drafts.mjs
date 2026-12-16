import {clone} from './core.mjs';
export const editingContext=p=>JSON.stringify([p.settings.measurement,p.settings.start,p.settings.end]);
export function editingDraft(p){const d=p.editingDrafts;return d?.version===1&&d.context===editingContext(p)&&d.forms&&d.cells?d:null;}
function ensure(p){return editingDraft(p)||(p.editingDrafts={version:1,context:editingContext(p),forms:{},cells:{},custom:{}});}
const controls=form=>[...form.querySelectorAll('input,select,textarea')].filter(el=>!['file','password','button','submit','reset','hidden'].includes(el.type));
function identity(el,index){const row=el.closest('[data-bus-vehicle]');return {index,id:el.id,name:el.name||'',type:el.type,tag:el.tagName,fixed:['checkbox','radio'].includes(el.type)?el.value:null,vehicle:row?row.dataset.busVehicle:null,vehicleField:row?el.hasAttribute('data-bus-mode')?'mode':'ss':null};}
function match(el,saved,index){const id=identity(el,index);return id.tag===saved.tag&&id.type===saved.type&&(saved.id?id.id===saved.id:saved.vehicle?id.vehicle===saved.vehicle&&id.vehicleField===saved.vehicleField:id.name===saved.name&&id.fixed===saved.fixed&&index===saved.index);}
export function captureFormDraft(p,form,key,custom){const d=ensure(p);d.forms[key]={fields:controls(form).map((el,index)=>({...identity(el,index),value:el.value,checked:el.checked===true,values:el.multiple?[...el.selectedOptions].map(o=>o.value):null})),at:new Date().toISOString()};d.custom=clone(custom);}
export function restoreFormDraft(p,form,key){
  const saved=editingDraft(p)?.forms[key];if(!Array.isArray(saved?.fields))return false;
  const fields=controls(form);let restored=false;
  for(const field of saved.fields){const el=fields.find((el,index)=>match(el,field,index));if(!el)continue;
    if(el.tagName==='SELECT'){if(el.multiple){for(const option of el.options)option.selected=(field.values||[]).includes(option.value);}else if([...el.options].some(o=>o.value===field.value))el.value=field.value;}
    else el.value=String(field.value??'');
    if(['checkbox','radio'].includes(el.type))el.checked=field.checked===true;restored=true;
  }
  return restored;
}
export const cellSelector='[data-qty],[data-price],[data-contract-qty],[data-previous-qty]';
export function cellDraftKey(el,ssId){for(const attr of ['data-qty','data-price','data-contract-qty','data-previous-qty'])if(el.hasAttribute(attr))return JSON.stringify([attr,attr==='data-qty'?ssId:'',el.getAttribute(attr)]);return null;}
export function captureCellDraft(p,el,ssId){const key=cellDraftKey(el,ssId);if(key)ensure(p).cells[key]={value:el.value,at:new Date().toISOString()};}
export function restoreCellDrafts(p,root,ssId){const cells=editingDraft(p)?.cells;if(!cells)return;for(const el of root.querySelectorAll(cellSelector)){const saved=cells[cellDraftKey(el,ssId)];if(saved){el.value=saved.value;el.title='Campo em edição salvo automaticamente. Confirme a quantidade ao sair do campo.';}}}
export function clearFormDraft(p,key,custom){const d=editingDraft(p);if(d){delete d.forms[key];d.custom=clone(custom);}}
export function clearCellDraft(p,el,ssId){const d=editingDraft(p),key=cellDraftKey(el,ssId);if(d&&key)delete d.cells[key];}
