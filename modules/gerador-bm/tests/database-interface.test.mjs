import test,{after} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {testDatabase} from './helpers/postgres-db.mjs';
import {Window} from 'happy-dom';
import {indexedDB,IDBKeyRange} from 'fake-indexeddb';
import {createApi} from '../server/api.mjs';
const db=await testDatabase();after(()=>db.close());
const api=createApi({database:{query:(...a)=>db.query(...a)},userId:'interface-owner'});
const p={schema:1,id:'omega-medicoes',dataPolicy:2,settings:{contract:'test',company:'Empresa de teste',measurement:'26',start:'2026-10-16',end:'2026-11-15',contractValue:'1000',previousAmount:'0',historyVerified:true,qqpVersion:'test'},items:[{id:'1.1.2.2.1',description:'Mobilização de teste',category:'Mobilização',unit:'UN',price:'10',contractQty:'100',pricingSource:{kind:'manual'}}],previousQuantities:{},ss:[{id:'SS1',name:'SS de teste',aliases:['SS1'],included:true,revision:1,approved:false,quantities:{'1.1.2.2.1':'2'},origins:{'1.1.2.2.1':{kind:'manual'}},sourcePrices:{}}],audit:[],imports:[],closures:[],reviews:{},referenceIssues:[],templateRefs:{},layout:[],addonMap:{}};
p.items.push({id:'1.1.3.1.1.1',description:'Desmobilização de teste',category:'Desmobilização',unit:'UN',price:'5',contractQty:'100',pricingSource:{kind:'manual'}});
const seed=await api(new Request('http://127.0.0.1:4173/api/workspace',{method:'PUT',headers:{'X-BMM-Request':'1'},body:JSON.stringify({project:p,expectedRevision:'0',writeId:randomUUID()})}));assert.equal(seed.status,200);
const win=new Window({url:'http://127.0.0.1:4173/#/settings'});win.document.body.innerHTML='<div id="app"></div><div id="toasts"></div><dialog id="dialog"></dialog><input id="file-input" type="file" multiple><input id="template-input" type="file">';
for(const key of ['document','location','FormData','Event','MouseEvent'])globalThis[key]=win[key];globalThis.window=win;globalThis.indexedDB=indexedDB;globalThis.IDBKeyRange=IDBKeyRange;globalThis.requestAnimationFrame=fn=>setTimeout(fn,0);
let online=true;globalThis.fetch=async(url,options={})=>{if(!online)throw Error('Banco de teste indisponível');return api(new Request(new URL(url,'http://127.0.0.1:4173'),options));};
const $=s=>win.document.querySelector(s);
async function waitFor(fn){for(let n=0;n<200;n++){if(await fn())return;await new Promise(r=>setTimeout(r,10));}assert.fail('Interface não chegou ao estado esperado: '+$('#toasts').textContent);}
await import('../client/app.mjs');
const {loadProject}=await import('../client/storage.mjs');
const qty=async()=> (await db.query("SELECT quantity::text FROM bmm.item_measurements WHERE owner_id='interface-owner' AND item_code='1.1.2.2.1'")).rows[0].quantity;
const documentInDatabase=async()=> (await db.query("SELECT document_text FROM bmm.workspaces WHERE owner_id='interface-owner'")).rows[0].document_text;
const stored=async()=>JSON.parse(await documentInDatabase());
const go=route=>{win.location.hash='#/'+route;win.dispatchEvent(new win.Event('hashchange'));};

test('the application loads PostgreSQL, saves a manual edit, shows an outage and resends the durable pending change',async()=>{
  assert.match($('#main').textContent,/Banco de dados PostgreSQL/);assert.equal($('#storage-label').textContent,'Salvo no PostgreSQL');assert.equal((await loadProject()).ss[0].quantities['1.1.2.2.1'],'2');
  win.location.hash='#/ss/SS1';win.dispatchEvent(new win.Event('hashchange'));let input=$('[data-qty="1.1.2.2.1"]');input.value='3';input.dispatchEvent(new win.Event('change',{bubbles:true}));await waitFor(async()=>await qty()==='3'&&$('#storage-label').textContent==='Salvo no PostgreSQL');
  online=false;input=$('[data-qty="1.1.2.2.1"]');input.value='4';input.dispatchEvent(new win.Event('change',{bubbles:true}));await waitFor(()=>$('#storage-label').textContent.includes('banco pendente'));assert.equal((await loadProject()).ss[0].quantities['1.1.2.2.1'],'4');assert.equal(await qty(),'3');assert.match($('#database-notice').textContent,/Salvo neste navegador/);
  online=true;win.location.hash='#/settings';win.dispatchEvent(new win.Event('hashchange'));$('[data-action="database-retry"]').click();await waitFor(async()=>await qty()==='4'&&$('#storage-label').textContent==='Salvo no PostgreSQL');assert.equal($('#database-notice').textContent,'');assert.equal((await loadProject()).ss[0].origins['1.1.2.2.1'].kind,'manual');
});

test('unfinished configuration fields are automatically saved in PostgreSQL and restored on navigation',async()=>{
  go('settings');const original=(await stored()).settings.company,input=$('[name="company"]');input.value='Empresa em edição';input.dispatchEvent(new win.Event('input',{bubbles:true}));
  await waitFor(async()=> (await stored()).editingDrafts?.forms['settings-form']?.fields.some(f=>f.id==='company'&&f.value==='Empresa em edição'));assert.equal((await stored()).settings.company,original);
  go('overview');go('settings');assert.equal($('[name="company"]').value,'Empresa em edição');assert.match($('#settings-form').textContent,/guardados automaticamente/);
  $('#settings-form').dispatchEvent(new win.Event('submit',{bubbles:true,cancelable:true}));await waitFor(async()=> (await stored()).settings.company==='Empresa em edição'&&!((await stored()).editingDrafts.forms['settings-form']));
});

test('manual input is stored while incomplete and saving the launch clears the draft and writes the quantity',async()=>{
  go('manual/SS1');$('#manual-item').value='1.1.2.2.1 — Mobilização de teste';$('#manual-item').dispatchEvent(new win.Event('input',{bubbles:true}));$('#manual-value').value='1,';$('#manual-value').dispatchEvent(new win.Event('input',{bubbles:true}));$('#manual-note').value='Memória ainda em edição';$('#manual-note').dispatchEvent(new win.Event('input',{bubbles:true}));
  await waitFor(async()=> (await stored()).editingDrafts?.custom.manualDraft.value==='1,');assert.equal(await qty(),'4');go('overview');go('manual/SS1');assert.equal($('#manual-value').value,'1,');assert.equal($('#manual-note').value,'Memória ainda em edição');
  $('#manual-value').value='6';$('#manual-value').dispatchEvent(new win.Event('input',{bubbles:true}));$('#manual-form').dispatchEvent(new win.Event('submit',{bubbles:true,cancelable:true}));await waitFor(async()=>await qty()==='6');assert.equal((await stored()).editingDrafts.forms['manual-form'],undefined);
});

test('an automatically selected demobilization and its quantity survive loading the database before confirmation',async()=>{
  go('manual/SS1');const picker=$('[data-demob-item]');picker.value='1.1.3.1.1.1';picker.dispatchEvent(new win.Event('change',{bubbles:true}));const input=$('[data-demob-quantity]');assert.ok(input);input.value='2';input.dispatchEvent(new win.Event('input',{bubbles:true}));
  await waitFor(async()=> (await stored()).editingDrafts?.custom.demobDrafts.some(([id,d])=>id==='SS1'&&d.rows.some(r=>r.itemId==='1.1.3.1.1.1'&&r.quantity==='2')));
  assert.equal((await stored()).ss[0].quantities['1.1.3.1.1.1'],undefined);go('settings');$('[data-action="database-reload"]').click();await waitFor(()=>$('#toasts').textContent.includes('Dados carregados do PostgreSQL.'));go('manual/SS1');assert.equal($('[data-demob-quantity]').value,'2');assert.equal($('[data-demob-row]').dataset.itemId,'1.1.3.1.1.1');
  $('#demob-form').dispatchEvent(new win.Event('submit',{bubbles:true,cancelable:true}));await waitFor(async()=> (await stored()).ss[0].quantities['1.1.3.1.1.1']==='2');assert.equal((await stored()).editingDrafts.forms['demob-form'],undefined);
});

test('the measurement window creates an empty 27, switches back to 26, and keeps manual quantities and unfinished fields separate',async()=>{
  go('manual/SS1');$('#manual-note').value='Rascunho exclusivo da 26';$('#manual-note').dispatchEvent(new win.Event('input',{bubbles:true}));await waitFor(async()=> (await stored()).editingDrafts?.custom.manualDraft.note==='Rascunho exclusivo da 26');
  $('[data-action="measurements"]').click();await waitFor(()=>$('#measurement-search'));assert.match($('#dialog').textContent,/Medição 26/);assert.match($('#dialog').textContent,/70,00/);$('[data-action="new-measurement"]').click();await waitFor(()=>$('#new-measurement-form'));assert.equal($('#new-number').value,'27');$('#new-measurement-form').dispatchEvent(new win.Event('submit',{bubbles:true,cancelable:true}));await waitFor(()=>$('#main h1')?.textContent==='Medição 27'&&!$('#busy'));assert.equal((await loadProject()).ss.length,0);assert.equal((await loadProject()).settings.previousAmount,'0');
  const rows=(await db.query("SELECT workspace_id,document_text FROM bmm.workspaces WHERE owner_id='interface-owner'")).rows;assert.equal(rows.length,2);const old=JSON.parse(rows.find(r=>r.workspace_id==='omega-medicoes').document_text);assert.equal(old.ss[0].quantities['1.1.2.2.1'],'6');assert.equal(old.ss[0].quantities['1.1.3.1.1.1'],'2');
  $('[data-action="measurements"]').click();await waitFor(()=>$('#measurement-search'));assert.match($('#dialog').textContent,/Medição 26/);assert.match($('#dialog').textContent,/Medição 27/);$('#measurement-search').value='26';$('#measurement-search').dispatchEvent(new win.Event('input',{bubbles:true}));assert.equal($('[data-action="open-measurement"][aria-current="true"]').hidden,true);$('[data-action="open-measurement"][data-id="omega-medicoes"]').click();await waitFor(()=>$('#main h1')?.textContent==='Medição 26'&&!$('#busy'));go('manual/SS1');assert.equal($('#manual-note').value,'Rascunho exclusivo da 26');assert.equal((await loadProject()).ss[0].quantities['1.1.2.2.1'],'6');assert.equal($('#storage-label').textContent,'Salvo no PostgreSQL');
});
