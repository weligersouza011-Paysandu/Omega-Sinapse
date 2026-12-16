import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {Window} from 'happy-dom';
import {indexedDB,IDBKeyRange} from 'fake-indexeddb';
const win=new Window({url:'http://localhost:4173/#/overview'});
win.document.body.innerHTML='<div id="app"></div><div id="toasts"></div><dialog id="dialog"></dialog><input id="file-input" type="file" multiple><input id="template-input" type="file">';
for(const key of ['document','location','FormData','Event','MouseEvent'])globalThis[key]=win[key];
globalThis.window=win;globalThis.indexedDB=indexedDB;globalThis.IDBKeyRange=IDBKeyRange;globalThis.requestAnimationFrame=fn=>setTimeout(fn,0);
const legacy=JSON.parse(await fs.readFile(new URL('./fixtures/legacy-reference.json',import.meta.url),'utf8'));
// Even an old cached bootstrap response must open an empty project.
globalThis.fetch=async()=>new Response(JSON.stringify(legacy),{status:200});
const $=s=>win.document.querySelector(s),{loadProject}=await import('../client/storage.mjs');
new win.MutationObserver(records=>{for(const record of records)for(const node of record.addedNodes)if(node.querySelectorAll)for(const select of node.querySelectorAll('select')){const selected=select.querySelector('option[selected]');if(selected)select.value=selected.value;}}).observe($('#app'),{childList:true});
async function waitFor(fn){for(let n=0;n<200;n++){if(fn())return;await new Promise(r=>setTimeout(r,10));}assert.fail('A interface não chegou ao estado esperado. '+$('#toasts').textContent);}
await import('../client/app.mjs');

test('first use shows an empty measurement and registering the real general model imports no values',async()=>{
  assert.match($('#main').textContent,/R\$\s*0,00/);assert.doesNotMatch($('#main').textContent,/2\.943\.332|143\.213\.847/);let p=await loadProject();assert.equal(p.ss.length,0);assert.ok(p.items.every(i=>i.price==='0'));
  win.location.hash='#/settings';win.dispatchEvent(new win.Event('hashchange'));$('[data-action="template-select"][data-kind="general"]').click();const raw=await fs.readFile(new URL('../test-fixtures/BMM GERAL 26.xlsx',import.meta.url)),transfer=new win.DataTransfer();transfer.items.add(new win.File([raw],'BMM GERAL 26.xlsx',{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'}));$('#template-input').files=transfer.files;$('#template-input').dispatchEvent(new win.Event('change',{bubbles:true}));await waitFor(()=>!$('#busy'));p=await loadProject();assert.ok(p.templateRefs.general);assert.equal(p.ss.length,0);assert.equal(p.settings.previousAmount,'0');assert.ok(p.items.every(i=>i.price==='0'));
});

test('the first appropriation supplies its QQP and movements while the old fixed model measurements stay absent',async()=>{
  globalThis.Worker=class{postMessage({project,buffer,file,hash,operation}){Promise.resolve().then(async()=>{try{const {readWorkbook,importWorkbook}=await import('../client/xlsx.mjs');if(operation==='history'){const {previewPreviousHistory}=await import('../client/history-import.mjs');this.onmessage({data:{preview:previewPreviousHistory(project,readWorkbook(buffer),file,hash)}});}else this.onmessage({data:{project:importWorkbook(project,readWorkbook(buffer),file,hash)}});}catch(error){this.onmessage({data:{error:error.message}});}});}terminate(){}};
  const raw=await fs.readFile(new URL('../test-fixtures/APROPRIAÇÃO BMM 26 RV 4.xlsx',import.meta.url)),transfer=new win.DataTransfer();transfer.items.add(new win.File([raw],'APROPRIAÇÃO BMM 26 RV 4.xlsx',{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'}));$('#file-input').files=transfer.files;$('#file-input').dispatchEvent(new win.Event('change',{bubbles:true}));await waitFor(()=>!$('#busy')&&$('#main h1')?.textContent==='Cálculo da Apropriação');
  const p=await loadProject();assert.ok(p.ss.length>0);assert.equal(p.settings.previousAmount,'0');assert.equal(p.settings.end,'2026-11-15');assert.ok(p.items.find(i=>i.id==='2.1.1.1.1.12').pricingSource.kind==='appropriation');assert.ok(p.ss.every(ss=>!Number(ss.quantities['2.1.1.1.1.20']||0)));assert.equal(p.appropriation.diagnostics.filter(d=>d.severity==='blocking').length,0);
});

test('approved historical quantities can be entered directly in the application and update its own prior total',async()=>{
  win.location.hash='#/items';win.dispatchEvent(new win.Event('hashchange'));$('#search').value='1.1.2.2.1';$('#search').dispatchEvent(new win.Event('input',{bubbles:true}));const input=$('[data-previous-qty="1.1.2.2.1"]');assert.ok(input);input.value='2';input.dispatchEvent(new win.Event('change',{bubbles:true}));await waitFor(()=>!$('#busy')&&$('#toasts').textContent.includes('Quantidade anterior atualizada'));
  const p=await loadProject(),item=p.items.find(i=>i.id==='1.1.2.2.1');assert.equal(p.previousQuantities[item.id],'2');const {D}=await import('../client/core.mjs');assert.ok(D(p.settings.previousAmount).eq(D(item.price).mul(2)));assert.equal(p.historySource,'manual');assert.equal(p.settings.historyVerified,false);
});

test('the history UI previews approved detail separately from models and cancelling preserves all stored data',async()=>{
  win.location.hash='#/settings';win.dispatchEvent(new win.Event('hashchange'));const form=$('#settings-form');form.querySelector('[name="contract"]').value='4800001236';form.querySelector('[name="measurement"]').value='26';form.dispatchEvent(new win.Event('submit',{bubbles:true,cancelable:true}));await waitFor(()=>$('#toasts').textContent.includes('Configuração salva.'));
  const before=await loadProject();$('[data-action="history-use-general"]').click();await waitFor(()=>$('#dialog').open&&!$('#busy')&&!!$('[data-action="history-apply"]'));
  assert.match($('#dialog').textContent,/146\.327\.737,21/);assert.match($('#dialog').textContent,/143\.213\.847,14/);assert.match($('#dialog').textContent,/destino BM 26/);assert.deepEqual(await loadProject(),before);$('#dialog [data-action="dismiss"]').click();assert.equal($('#dialog').open,false);assert.deepEqual(await loadProject(),before);
});

test('uploading approved history updates both prior totals, persists its source and preserves the month; the saved BMM can be reread without duplication',async()=>{
  const before=await loadProject(),raw=await fs.readFile(new URL('../test-fixtures/BMM GERAL 26.xlsx',import.meta.url)),transfer=new win.DataTransfer();transfer.items.add(new win.File([raw],'BMM GERAL 26.xlsx'));$('#history-input').files=transfer.files;$('#history-input').dispatchEvent(new win.Event('change',{bubbles:true}));await waitFor(()=>$('#dialog').open&&!$('#busy')&&!!$('[data-action="history-apply"]'));
  $('[data-action="history-apply"]').click();await waitFor(()=>!$('#dialog').open&&$('#toasts').textContent.includes('Histórico anterior importado.'));
  const p=await loadProject(),{D}=await import('../client/core.mjs');assert.ok(D(p.settings.previousAmount).toDP(2).eq('146327737.21'));assert.equal(p.settings.historyVerified,true);assert.equal(p.historySource,'approved-general');assert.equal(p.historyImport.file,'BMM GERAL 26.xlsx');assert.deepEqual(p.ss.map(s=>s.quantities),before.ss.map(s=>s.quantities));assert.deepEqual(p.items,before.items);assert.match($('#main').textContent,/Última importação/);assert.match($('#main').textContent,/146\.327\.737,21/);assert.equal($('[name="historyVerified"]').checked,true);
  $('[data-action="history-use-general"]').click();await waitFor(()=>$('#dialog').open&&!$('#busy')&&!!$('[data-action="history-apply"]'));$('[data-action="history-apply"]').click();await waitFor(()=>!$('#dialog').open);const again=await loadProject();assert.deepEqual(again.previousQuantities,p.previousQuantities);assert.equal(again.settings.previousAmount,p.settings.previousAmount);
});
