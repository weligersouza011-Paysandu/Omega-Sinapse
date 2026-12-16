import test,{after} from 'node:test';
import assert from 'node:assert/strict';
import {Window} from 'happy-dom';
import {indexedDB,IDBKeyRange} from 'fake-indexeddb';
import {testDatabase} from './helpers/postgres-db.mjs';
import {createApi} from '../server/api.mjs';
import {blankProject} from '../client/project-data.mjs';
import {importWorkbook} from '../client/xlsx.mjs';
import {emptyDocument,calculateDocument,measurementWorkbook} from '../../apropriacao/calculos.mjs';

const doc=emptyDocument({numero:'26',inicio:'2026-10-16',fim:'2026-11-15'});
doc.itens=[{codigo:'2.2.1.1.99',descricao:'Mecânico',unidade:'mês',preco:'2100',quantidade:'10',tipo:'MOD'}];
doc.recursos=[{id:'m1',matricula:'m1',nome:'Teste',codigoItem:doc.itens[0].codigo,tipo:'MOD'}];
doc.lancamentos=[{id:'l1',matricula:'m1',data:'2026-10-19',ss:'SS016/26',entrada:'07:00',saida:'17:00',intervalo:'01:00',adicionais:{20:'0',30:'0',50:'0',100:'0'}}];
const initial=blankProject({schema:1,items:[],ss:[],layout:[],addonMap:{}});initial.settings={...initial.settings,contract:'CT-TESTE',measurement:'26',start:doc.configuracao.inicio,end:doc.configuracao.fim};
const project=importWorkbook(initial,measurementWorkbook(doc,calculateDocument(doc)),'Sinapse BM 26','test-hash');project.sinapse={apropriacao:{id:12,revisao:1}};
const db=await testDatabase();after(()=>db.close());
const api=createApi({database:db,userId:'native-ui',workspaceId:project.id});
assert.equal((await api(new Request('http://sinapse.test/api/workspace',{method:'PUT',headers:{'X-BMM-Request':'1'},body:JSON.stringify({project,expectedRevision:'0',writeId:crypto.randomUUID()})}))).status,200);
const win=new Window({url:'http://sinapse.test/gerador-bm/?contrato=4#/calculation'}),sent=[];
const parent={postMessage(data){sent.push(data);if(data.type==='bmm:ready')queueMicrotask(()=>win.dispatchEvent(new win.MessageEvent('message',{source:parent,origin:'http://sinapse.test',data:{type:'sinapse:bmm-session',contratoId:4,userId:1,apiBase:'http://sinapse.test/api',token:'test',navegacaoExterna:true,rotaInicial:'#/calculation'}})));}};
Object.defineProperty(win,'parent',{value:parent});
win.document.body.innerHTML='<div id="app"></div><div id="toasts"></div><dialog id="dialog"></dialog><input id="file-input" type="file"><input id="template-input" type="file">';
for(const key of ['document','location','FormData','Event','MouseEvent'])globalThis[key]=win[key];
Object.assign(globalThis,{window:win,indexedDB,IDBKeyRange,requestAnimationFrame:fn=>setTimeout(fn,0)});
globalThis.fetch=async(url,options={})=>String(url).includes('/contexto')?new Response(JSON.stringify({contrato:{id:4,id_vale:'CT-TESTE',obras:[],aditivos:[]},itens:[]})):api(new Request(url,options));
const $=selector=>win.document.querySelector(selector);
async function waitFor(fn){for(let n=0;n<200;n++){if(await fn())return;await new Promise(resolve=>setTimeout(resolve,10));}assert.fail('Interface: '+$('#app').textContent+' '+$('#toasts').textContent);}
const route=id=>{win.location.hash='#/'+id;win.dispatchEvent(new win.Event('hashchange'));};
await import('../client/app.mjs');
after(()=>win.happyDOM.abort());

test('no Sinapse, importação e regras levam à Apropriação mantendo o BM selecionado',async()=>{
  assert.equal($('#main h1').textContent,'Memória da apropriação');assert.equal($('#appropriation-rules-form'),null);
  $('[data-action="open-appropriation-calendar"]').click();await waitFor(()=>sent.some(m=>m.type==='bmm:open-apropriacao'));
  assert.deepEqual(sent.find(m=>m.type==='bmm:open-apropriacao'),{type:'bmm:open-apropriacao',secao:'calendario',measurement:'26'});
  route('imports');assert.equal($('#dropzone'),null);$('[data-action="import"]').click();await waitFor(()=>sent.some(m=>m.secao==='arquivos'));
});

test('QQP vinculada tem um único editor, e o histórico anterior continua editável',async()=>{
  route('items');assert.equal($('[data-price]').readOnly,true);assert.equal($('[data-contract-qty]').readOnly,true);assert.equal($('[data-previous-qty]').readOnly,false);
  const price=$('[data-price]');price.value='999';price.dispatchEvent(new win.Event('change',{bubbles:true}));await waitFor(()=>$('#toasts').textContent.includes('Altere o item na QQP'));
  const {loadProject}=await import('../client/storage.mjs');assert.equal((await loadProject()).items.find(i=>i.id===doc.itens[0].codigo).price,'2100');
  $('[data-action="open-appropriation-qqp"]').click();await waitFor(()=>sent.some(m=>m.secao==='qqp'));
  route('settings');assert.ok($('[data-action="restore-backup"]'));assert.equal($('[data-action="import"]'),null);
});

test('o seletor legado recusa XLSX integrado e mantém a restauração JSON',async()=>{
  const transfer=new win.DataTransfer();transfer.items.add(new win.File(['test'],'apropriacao.xlsx'));$('#file-input').files=transfer.files;$('#file-input').dispatchEvent(new win.Event('change',{bubbles:true}));await waitFor(()=>$('#toasts').textContent.includes('Importe a planilha em Medição'));
  const json=new win.DataTransfer();json.items.add(new win.File([JSON.stringify(project)],'backup.json'));$('#file-input').files=json.files;$('#file-input').dispatchEvent(new win.Event('change',{bubbles:true}));await waitFor(()=>$('#dialog').open);assert.match($('#dialog').textContent,/Restaurar backup/);assert.ok($('[data-action="confirm-restore"]'));
});
