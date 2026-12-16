import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {Window} from 'happy-dom';
import {indexedDB,IDBKeyRange} from 'fake-indexeddb';
const win=new Window({url:'http://localhost:4173/#/overview'});
win.document.body.innerHTML='<div id="app"></div><div id="toasts"></div><dialog id="dialog"></dialog><input id="file-input" type="file" multiple><input id="template-input" type="file">';
for(const key of ['document','location','FormData','Event','MouseEvent'])globalThis[key]=win[key];
globalThis.window=win;globalThis.indexedDB=indexedDB;globalThis.IDBKeyRange=IDBKeyRange;
globalThis.requestAnimationFrame=fn=>setTimeout(fn,0);
const ref=JSON.parse(await fs.readFile(new URL('./fixtures/legacy-reference.json',import.meta.url),'utf8'));
// Existing operational data, distinct from the empty first-use catalogue.
ref.dataPolicy=2;for(const item of ref.items)item.pricingSource={kind:'manual'};
const {saveProject}=await import('../client/storage.mjs');await saveProject(ref);
globalThis.fetch=async()=>new Response(JSON.stringify(ref),{status:200});
const $=s=>win.document.querySelector(s);
// Happy DOM 21 can select the second option when the third carries `selected`
// during innerHTML parsing (also reproducible with an isolated three-option
// select). Restore the declared defaults on newly rendered controls only.
new win.MutationObserver(records=>{for(const record of records)for(const node of record.addedNodes)if(node.querySelectorAll)for(const select of node.querySelectorAll('select')){const selected=select.querySelector('option[selected]');if(selected)select.value=selected.value;}}).observe($('#app'),{childList:true});
async function waitFor(fn){for(let n=0;n<100;n++){if(fn())return;await new Promise(r=>setTimeout(r,10));}assert.fail('A interface não chegou ao estado esperado. '+$('#toasts').textContent);}
await import('../client/app.mjs');
test('an existing operational project is retained and all navigable pages render',async()=>{
  assert.match($('#main').textContent,/2\.943\.332,26/);assert.equal(win.document.querySelectorAll('tbody tr').length,8);
  for(const name of ['ss','manual','calculation','items','bus','checks','imports','history','settings','overview']){
    win.location.hash='#/'+name;win.dispatchEvent(new win.Event('hashchange'));assert.ok($('#main h1')?.textContent);assert.doesNotMatch($('#main').textContent,/undefined|NaN/);
  }
});
test('quantity editing updates the item total and survives persistence',async()=>{
  win.location.hash='#/ss/998';win.dispatchEvent(new win.Event('hashchange'));const input=$('[data-qty="1.1.2.2.1"]');assert.ok(input);input.value='2';input.dispatchEvent(new win.Event('change',{bubbles:true}));
  await waitFor(()=>$('#main').textContent.includes('1.114.862,71'));
  const {loadProject}=await import('../client/storage.mjs');const stored=await loadProject();assert.equal(stored.ss.find(s=>s.id==='998').quantities['1.1.2.2.1'],'2');
});
test('the SS form creates an empty SS and routes to its detail',async()=>{
  $('[data-action="new-ss"]')?.click();if(!$('#ss-form')){win.location.hash='#/ss';win.dispatchEvent(new win.Event('hashchange'));$('[data-action="new-ss"]').click();}
  $('#ss-code').value='SS-TESTE';$('#ss-name').value='Obra de teste';$('#ss-aliases').value='SS TESTE';$('#ss-form').dispatchEvent(new win.Event('submit',{bubbles:true,cancelable:true}));
  await waitFor(()=>win.location.hash.includes('SS-TESTE'));assert.match($('#main').textContent,/Obra de teste/);assert.match($('#main').textContent,/R\$\s*0,00/);
});
test('close dialog lists real blockers instead of closing an unchecked measurement',async()=>{
  win.location.hash='#/overview';win.dispatchEvent(new win.Event('hashchange'));$('[data-action="close"]').click();assert.ok($('#dialog').open);assert.match($('#dialog').textContent,/pendentes|pendência/);assert.equal($('#confirm-close'),null);assert.ok($('#dialog [data-action="go-settings"]'));
});
test('contractual template controls appear in settings and do not offer a reconstructed export',()=>{
  win.location.hash='#/settings';win.dispatchEvent(new win.Event('hashchange'));assert.match($('#main').textContent,/Modelos contratuais originais/);assert.equal(win.document.querySelectorAll('[data-action="template-select"]').length,2);assert.doesNotMatch($('#main').textContent,/novo layout/);
  assert.match($('#main').textContent,/TAB-DIN-HH e DINÂMICA são retiradas/);
});
test('export without an original model asks for the XLSX rather than creating another layout',async()=>{
  $('#dialog').close();win.location.hash='#/overview';win.dispatchEvent(new win.Event('hashchange'));$('[data-action="export-general"]').click();await waitFor(()=>$('#dialog').open&&$('#dialog').textContent.includes('XLSX original'));assert.equal($('#dialog [data-action="template-select"]').dataset.kind,'general');$('#dialog [data-action="dismiss"]').click();
});
test('the actual general model is stored locally with its hash and preserves the project data',async()=>{
  win.location.hash='#/settings';win.dispatchEvent(new win.Event('hashchange'));$('[data-action="template-select"][data-kind="general"]').click();const raw=await fs.readFile(new URL('../test-fixtures/BMM GERAL 26.xlsx',import.meta.url));const transfer=new win.DataTransfer();transfer.items.add(new win.File([raw],'BMM GERAL 26.xlsx',{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'}));const input=$('#template-input');input.files=transfer.files;input.dispatchEvent(new win.Event('change',{bubbles:true}));await waitFor(()=>!$('#busy'));
  const {loadProject,loadTemplate}=await import('../client/storage.mjs');const stored=await loadProject();assert.equal(stored.ss.find(s=>s.id==='998').quantities['1.1.2.2.1'],'2');assert.ok(stored.templateRefs.general);const model=await loadTemplate('hash:'+stored.templateRefs.general);assert.equal(model.fileName,'BMM GERAL 26.xlsx');assert.equal(model.profile.sheetCount,2);assert.equal(model.bytes.length,raw.length);assert.match($('#main').textContent,/BMM GERAL 26.xlsx/);
});

test('bus page previews source counts, applies the selected weights and persists its own calculations',async()=>{
  win.location.hash='#/bus';win.dispatchEvent(new win.Event('hashchange'));
  assert.match($('#main h1').textContent,/Rateio de ônibus/);assert.match($('#main').textContent,/1\.353/);assert.match($('#main').textContent,/4,85/);assert.match($('#main').textContent,/3,45/);assert.match($('#main').textContent,/5,55/);
  assert.equal(win.document.querySelectorAll('[name="bus-ss"]:checked').length,5);assert.equal($('#bus-date-mode').value,'all');
  $('[data-action="bus-apply"]').click();await waitFor(()=>$('[data-action="bus-apply"]')?.disabled&&$('#main').textContent.includes('Rateio aplicado'));
  const {loadProject}=await import('../client/storage.mjs'),stored=await loadProject();assert.ok(stored.busRateio.applied);assert.equal(stored.ss.find(s=>s.id==='SS113/24').quantities['2.1.1.1.1.12'],'1.35');assert.equal(stored.ss.find(s=>s.id==='998').quantities['1.1.2.2.1'],'2');
  assert.equal($('[data-bus-mode="JI-470"]').value,'source',$('[data-bus-mode="JI-470"]').outerHTML);
  $('#bus-date-mode').value='period';$('#bus-date-mode').dispatchEvent(new win.Event('change',{bubbles:true}));$('#bus-config-form').dispatchEvent(new win.Event('submit',{bubbles:true,cancelable:true}));
  await waitFor(()=>!$('[data-action="bus-apply"]').disabled);assert.match($('#main').textContent,/Prévia do cálculo/);
  win.location.hash='#/checks';win.dispatchEvent(new win.Event('hashchange'));const button=$('[data-action="go-bus"]');assert.ok(button);button.click();await waitFor(()=>win.location.hash==='#/bus');
});

test('all bus tags can be selected for rateio or a direct SS, with unsaved choices kept out of BMM application',async()=>{
  win.location.hash='#/bus';win.dispatchEvent(new win.Event('hashchange'));$('#bus-date-mode').value='all';$('#bus-config-form').dispatchEvent(new win.Event('submit',{bubbles:true,cancelable:true}));await waitFor(()=>$('#bus-date-mode').value==='all'&&!$('#bus-config-form').dataset.dirty);
  assert.equal(win.document.querySelectorAll('[data-bus-mode]').length,6);assert.equal($('#bus-base-days').value,'20');assert.match($('#main').textContent,/JI-90|JI-448|JI-470|JI-511|JI-542|JI-569/);
  let mode=$('[data-bus-mode="JI-448"]');mode.value='direct';mode.dispatchEvent(new win.Event('change',{bubbles:true}));assert.equal($('[data-bus-ss="JI-448"]').disabled,false);assert.ok($('[data-action="bus-apply"]').disabled);assert.equal($('#bus-pending-changes').hidden,false);
  $('[data-bus-ss="JI-448"]').value='SS113/24';$('#bus-vehicles-form').dispatchEvent(new win.Event('submit',{bubbles:true,cancelable:true}));
  await waitFor(()=>!$('[data-action="bus-apply"]').disabled);assert.match($('#main').textContent,/2,45/);assert.equal($('[data-bus-mode="JI-448"]').value,'direct');assert.equal($('[data-bus-ss="JI-448"]').value,'SS113/24');
  $('[data-action="bus-apply"]').click();await waitFor(()=>$('[data-action="bus-apply"]').disabled);const {loadProject}=await import('../client/storage.mjs'),stored=await loadProject();assert.equal(stored.ss.find(s=>s.id==='SS113/24').quantities['2.1.1.1.1.12'],'2.35');assert.equal(stored.busRateio.config.vehicleChoices['JI-448'].mode,'direct');
});

test('manual measurements use quantity only and compute their value with the QQP price',async()=>{
  win.location.hash='#/manual/998';win.dispatchEvent(new win.Event('hashchange'));assert.match($('#main h1').textContent,/Lançamentos manuais/);
  assert.equal($('#manual-mode'),null);assert.doesNotMatch($('#manual-form').textContent,/Valor total em reais|Como deseja informar/);$('#manual-item').value='1.1.2.2.1';$('#manual-item').dispatchEvent(new win.Event('input',{bubbles:true}));$('#manual-value').value='2,5';$('#manual-value').dispatchEvent(new win.Event('input',{bubbles:true}));assert.match($('#manual-preview').textContent,/Total calculado/);$('#manual-note').value='Canteiro medido manualmente';$('#manual-form').dispatchEvent(new win.Event('submit',{bubbles:true,cancelable:true}));
  const {loadProject}=await import('../client/storage.mjs');await waitFor(()=>$('#manual-table').textContent.includes('Canteiro medido manualmente'));const stored=await loadProject(),ss=stored.ss.find(s=>s.id==='998');assert.equal(ss.quantities['1.1.2.2.1'],'2.5');assert.equal(ss.origins['1.1.2.2.1'].entryMode,'quantity');
});

function pickDemobilization(id){
  const search=$('[data-demob-search]');search.focus();search.value=id;search.dispatchEvent(new win.Event('input',{bubbles:true}));const choice=$('[data-demob-choice="'+id+'"]');assert.ok(choice&&!choice.disabled,'Item disponível: '+id);choice.click();
}
function demobRow(id){return $('[data-demob-row][data-item-id="'+id+'"]');}
function demobQuantity(id,value){const input=demobRow(id).querySelector('[data-demob-quantity]');input.value=value;input.dispatchEvent(new win.Event('input',{bubbles:true}));}

test('selecting an item immediately adds one list entry and clears and focuses the only selector',async()=>{
  $('#demob-ss').value='SS-TESTE';$('#demob-ss').dispatchEvent(new win.Event('change',{bubbles:true}));
  const people=ref.items.find(i=>i.id.startsWith('1.1.3.1.')),equipment=ref.items.find(i=>i.id.startsWith('1.1.3.2.')),options=[...$('[data-demob-item]').options].filter(o=>o.value);assert.equal(options.length,99);assert.ok(options.every(o=>o.value.startsWith('1.1.3.')));assert.equal(win.document.querySelectorAll('[data-demob-row]').length,0);assert.equal($('[data-action="demob-add"]'),null);
  $('#manual-item').value='1.1.2.2.1';$('#manual-value').value='3';$('#manual-value').dispatchEvent(new win.Event('input',{bubbles:true}));pickDemobilization(people.id);assert.ok(demobRow(people.id));assert.equal(win.document.querySelectorAll('[data-demob-row]').length,1);assert.equal($('[data-demob-item]').value,'');assert.equal($('[data-demob-search]').value,'');assert.equal(win.document.activeElement,$('[data-demob-search]'));assert.equal($('#manual-value').value,'3');assert.equal(demobRow(people.id).querySelector('[data-demob-quantity]').value,'');assert.equal(demobRow(people.id).querySelector('select'),null);
  demobQuantity(people.id,'2');pickDemobilization(equipment.id);assert.equal(win.document.querySelectorAll('[data-demob-row]').length,2);assert.equal(win.document.querySelectorAll('[data-demob-search]').length,1);assert.equal(demobRow(people.id).querySelector('[data-demob-quantity]').value,'2');assert.ok([...$('[data-demob-item]').options].find(o=>o.value===people.id).disabled);demobQuantity(equipment.id,'1,5');const toastNodes=new Set([...$('#toasts').children]);$('#demob-form').dispatchEvent(new win.Event('submit',{bubbles:true,cancelable:true}));await waitFor(()=>[...$('#toasts').children].some(node=>!toastNodes.has(node)));
  const {loadProject}=await import('../client/storage.mjs'),stored=await loadProject(),ss=stored.ss.find(s=>s.id==='SS-TESTE');assert.equal(ss.quantities[people.id],'2');assert.equal(ss.quantities[equipment.id],'1.5');assert.equal(ss.origins[equipment.id].entryMode,'quantity');assert.equal(stored.ss.find(s=>s.id==='998').quantities['1.1.2.2.1'],'2.5');
});

test('removing saved list items changes the BMM only on save and can clear the entire list',async()=>{
  const people=ref.items.find(i=>i.id.startsWith('1.1.3.1.')),equipment=ref.items.find(i=>i.id.startsWith('1.1.3.2.')),{loadProject}=await import('../client/storage.mjs');demobRow(people.id).querySelector('[data-action="demob-remove"]').click();assert.equal((await loadProject()).ss.find(s=>s.id==='SS-TESTE').quantities[people.id],'2');let toastNodes=new Set([...$('#toasts').children]);$('#demob-form').dispatchEvent(new win.Event('submit',{bubbles:true,cancelable:true}));await waitFor(()=>[...$('#toasts').children].some(node=>!toastNodes.has(node)));
  let ss=(await loadProject()).ss.find(s=>s.id==='SS-TESTE');assert.equal(ss.quantities[people.id],'0');assert.equal(ss.quantities[equipment.id],'1.5');demobRow(equipment.id).querySelector('[data-action="demob-remove"]').click();assert.equal(win.document.querySelectorAll('[data-demob-row]').length,0);assert.ok(!$('#demob-form button[type="submit"]').disabled);assert.equal((await loadProject()).ss.find(s=>s.id==='SS-TESTE').quantities[equipment.id],'1.5');toastNodes=new Set([...$('#toasts').children]);$('#demob-form').dispatchEvent(new win.Event('submit',{bubbles:true,cancelable:true}));await waitFor(()=>[...$('#toasts').children].some(node=>!toastNodes.has(node)));
  ss=(await loadProject()).ss.find(s=>s.id==='SS-TESTE');assert.equal(ss.quantities[equipment.id],'0');assert.ok($('#demob-form button[type="submit"]').disabled);assert.equal(win.document.querySelectorAll('[data-demob-search]').length,1);
});

test('switching SS retains auto-added items and their quantities without changing another SS',async()=>{
  const equipment=ref.items.find(i=>i.id.startsWith('1.1.3.2.')),{loadProject}=await import('../client/storage.mjs'),before=(await loadProject()).ss.find(s=>s.id==='SS113/24').quantities[equipment.id];pickDemobilization(equipment.id);demobQuantity(equipment.id,'4,25');$('#demob-ss').value='SS113/24';$('#demob-ss').dispatchEvent(new win.Event('change',{bubbles:true}));assert.equal($('#demob-ss').value,'SS113/24');$('#demob-ss').value='SS-TESTE';$('#demob-ss').dispatchEvent(new win.Event('change',{bubbles:true}));assert.ok(demobRow(equipment.id));assert.equal(demobRow(equipment.id).querySelector('[data-demob-quantity]').value,'4,25');assert.equal($('[data-demob-item]').value,'');const toastNodes=new Set([...$('#toasts').children]);$('#demob-form').dispatchEvent(new win.Event('submit',{bubbles:true,cancelable:true}));await waitFor(()=>[...$('#toasts').children].some(node=>!toastNodes.has(node)));
  const stored=await loadProject(),ss=stored.ss.find(s=>s.id==='SS-TESTE');assert.equal(ss.quantities[equipment.id],'4.25');assert.equal(stored.ss.find(s=>s.id==='SS113/24').quantities[equipment.id],before);
});

test('search supports names without accents and codes and Enter also inserts the item and clears the field',()=>{
  const added=ref.items.find(i=>i.id.startsWith('1.1.3.2.')),candidate=ref.items.find(i=>i.id.startsWith('1.1.3.2.')&&i.id!==added.id),people=ref.items.find(i=>i.id.startsWith('1.1.3.')&&i.description.includes('Almoxarife'));let search=$('[data-demob-search]');assert.equal(search.getAttribute('role'),'combobox');search.focus();assert.equal(win.document.querySelectorAll('[data-demob-choice]').length,99);
  search.value='ALMOXARIFE';search.dispatchEvent(new win.Event('input',{bubbles:true}));assert.equal(win.document.querySelectorAll('[data-demob-choice]').length,1);$('[data-demob-choice="'+people.id+'"]').click();assert.ok(demobRow(people.id));assert.equal($('[data-demob-search]').value,'');assert.equal(demobRow(added.id).querySelector('[data-demob-quantity]').value,'4,25');demobQuantity(people.id,'2');
  search=$('[data-demob-search]');search.value='tecnico';search.dispatchEvent(new win.Event('input',{bubbles:true}));const found=[...win.document.querySelectorAll('[data-demob-choice]')];assert.ok(found.length>0&&found.length<99);assert.ok(found.every(button=>button.textContent.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().includes('tecnico')));search.dispatchEvent(new win.KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}));assert.equal(win.document.querySelectorAll('[data-demob-row]').length,2);
  search.value=candidate.id;search.dispatchEvent(new win.Event('input',{bubbles:true}));search.dispatchEvent(new win.KeyboardEvent('keydown',{key:'ArrowDown',bubbles:true,cancelable:true}));search.dispatchEvent(new win.KeyboardEvent('keydown',{key:'ArrowUp',bubbles:true,cancelable:true}));const enter=new win.KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true});search.dispatchEvent(enter);assert.ok(enter.defaultPrevented);assert.ok(demobRow(candidate.id));assert.equal(win.document.querySelectorAll('[data-demob-row]').length,3);assert.equal($('[data-demob-item]').value,'');assert.equal($('[data-demob-search]').value,'');assert.equal(win.document.activeElement,$('[data-demob-search]'));demobQuantity(candidate.id,'1,5');
});

test('unmatched searches and duplicate choices do not add extra items or change existing quantities',async()=>{
  const search=$('[data-demob-search]'),added=$('[data-demob-row]').dataset.itemId,ids=[...win.document.querySelectorAll('[data-demob-row]')].map(row=>row.dataset.itemId);search.focus();search.value='zzzz_sem_item_999';search.dispatchEvent(new win.Event('input',{bubbles:true}));assert.equal(win.document.querySelectorAll('[data-demob-choice]').length,0);assert.match($('[data-demob-results]').textContent,/Nenhuma desmobilização encontrada/);const enter=new win.KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true});search.dispatchEvent(enter);assert.ok(enter.defaultPrevented);assert.equal($('[data-demob-item]').value,'');search.dispatchEvent(new win.KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}));
  search.value=added;search.dispatchEvent(new win.Event('input',{bubbles:true}));const duplicate=$('[data-demob-choice="'+added+'"]');assert.ok(duplicate.disabled);duplicate.click();assert.deepEqual([...win.document.querySelectorAll('[data-demob-row]')].map(row=>row.dataset.itemId),ids);assert.equal(demobRow(added).querySelector('[data-demob-quantity]').value,'4,25');const toastNodes=new Set([...$('#toasts').children]);$('#demob-form').dispatchEvent(new win.Event('submit',{bubbles:true,cancelable:true}));await waitFor(()=>[...$('#toasts').children].some(node=>!toastNodes.has(node)));const {loadProject}=await import('../client/storage.mjs'),ss=(await loadProject()).ss.find(s=>s.id==='SS-TESTE');assert.equal(ss.quantities[added],'4.25');assert.equal($('[data-demob-item]').value,'');
});


test('uploading only the appropriation runs the worker pipeline, applies the bus choices and retains manual values',async()=>{
  const {readWorkbook,importWorkbook}=await import('../client/xlsx.mjs');
  globalThis.Worker=class {postMessage(message){queueMicrotask(()=>{try{this.onmessage({data:{project:importWorkbook(message.project,readWorkbook(message.buffer),message.file,message.hash)}});}catch(error){this.onmessage({data:{error:error.message}});}});}terminate(){}};
  win.location.hash='#/imports';win.dispatchEvent(new win.Event('hashchange'));const raw=await fs.readFile(new URL('../test-fixtures/APROPRIAÇÃO BMM 26 RV 4.xlsx',import.meta.url)),transfer=new win.DataTransfer();transfer.items.add(new win.File([raw],'APROPRIAÇÃO BMM 26 RV 4.xlsx',{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'}));$('#file-input').files=transfer.files;$('#file-input').dispatchEvent(new win.Event('change',{bubbles:true}));
  await waitFor(()=>win.location.hash==='#/calculation'&&!$('#busy')&&$('#main h1')?.textContent.includes('Cálculo da Apropriação'));assert.match($('#main h1').textContent,/Cálculo da Apropriação/);assert.match($('#main').textContent,/3[.]?228/);
  const {loadProject}=await import('../client/storage.mjs'),stored=await loadProject(),{D,busRateioIsCurrent}=await import('../client/core.mjs');assert.ok(stored.appropriation);assert.ok(busRateioIsCurrent(stored));assert.equal(stored.busRateio.config.vehicleChoices['JI-448'].ssId,'SS113/24');assert.equal(stored.ss.find(s=>s.id==='SS113/24').quantities['2.1.1.1.1.12'],'2.35');const ss=stored.ss.find(s=>s.id==='998'),item=stored.items.find(i=>i.id==='1.1.2.2.1');assert.equal(ss.quantities[item.id],'2.5');assert.equal(ss.origins[item.id].entryMode,'quantity');
});
