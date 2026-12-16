import test,{after} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {testDatabase} from './helpers/postgres-db.mjs';
import {createApi} from '../server/api.mjs';
import {DatabaseSync} from '../client/database-sync.mjs';
const db=await testDatabase();after(()=>db.close());
const api=createApi({database:{query:(...a)=>db.query(...a)},userId:'sync-user'});
let online=true,loseAck=false,holdPut=null;
async function fetcher(url,options={}){
  if(!online)throw Error('Banco offline');
  if(options.method==='PUT'&&url.startsWith('/api/workspace')&&holdPut){const wait=holdPut;holdPut=null;await wait();}
  const response=await api(new Request(new URL(url,'http://127.0.0.1:4173'),options));
  if(loseAck&&options.method==='PUT'&&url.startsWith('/api/workspace')){loseAck=false;throw Error('Resposta perdida');}return response;
}
function memory(project=null){const data={project:structuredClone(project),meta:null,templates:new Map(),archive:null};return {data,loadProject:async()=>structuredClone(data.project),saveProject:async p=>{data.project=structuredClone(p);},savePending:async(p,m)=>{data.project=structuredClone(p);data.meta=structuredClone(m);},getMeta:async()=>structuredClone(data.meta),setMeta:async m=>{data.meta=structuredClone(m);},archive:async p=>{data.archive=structuredClone(p);},saveTemplate:async t=>{data.templates.set(t.id,structuredClone(t));data.templates.set('hash:'+t.hash,structuredClone({...t,id:'hash:'+t.hash}));},loadTemplate:async id=>structuredClone(data.templates.get(id)||null),listTemplates:async()=>[...data.templates.values()].map(({bytes,...t})=>structuredClone(t))};}
const p={schema:1,id:'omega-medicoes',dataPolicy:2,settings:{contract:'test',measurement:'26',start:'2026-10-16',end:'2026-11-15',contractValue:'100',previousAmount:'5',historyVerified:true},items:[{id:'1.1',description:'Teste',unit:'UN',price:'10',contractQty:'100',pricingSource:{kind:'manual'}}],previousQuantities:{'1.1':'.5'},historySource:'manual',ss:[{id:'SS1',name:'SS teste',aliases:['SS1'],included:true,revision:1,approved:false,quantities:{'1.1':'2'},origins:{'1.1':{kind:'manual',entryMode:'quantity',enteredValue:'2'}},sourcePrices:{}}],audit:[],imports:[],closures:[],reviews:{},templateRefs:{},referenceIssues:[],layout:[],addonMap:{}};
const local=memory(p),sync=new DatabaseSync(local,fetcher);
const edit=(cache,q)=>{const next=structuredClone(cache.data.project);next.ss[0].quantities['1.1']=q;return next;};
const remote=async()=> (await (await fetcher('/api/workspace')).json()).project;

test('the initial local project and original models migrate together without example values or duplicated quantities',async()=>{
  const bytes=new Uint8Array(await fs.readFile(new URL('../test-fixtures/BMM GERAL 26.xlsx',import.meta.url))),hash=createHash('sha256').update(bytes).digest('hex');await local.saveTemplate({id:'general',kind:'general',hash,fileName:'BMM GERAL 26.xlsx',profile:{capacity:8},bytes});local.data.project.templateRefs.general=hash;
  await sync.initialize();assert.equal(sync.status.mode,'connected');assert.equal((await remote()).ss[0].quantities['1.1'],'2');assert.deepEqual(local.data.archive.ss,p.ss);assert.equal((await db.query('SELECT count(*)::int AS n FROM bmm.template_files')).rows[0].n,1);
  const fresh=memory(),other=new DatabaseSync(fresh,fetcher);await other.initialize();assert.deepEqual(fresh.data.project,await remote());const file=await other.loadTemplate('hash:'+hash);assert.deepEqual(file.bytes,bytes);
});

test('offline saves survive a restart and replay the in-flight write before the latest pending quantities',async()=>{
  online=false;await sync.save(edit(local,'3'));await sync.save(edit(local,'4'));assert.equal(sync.status.mode,'offline');assert.equal(local.data.project.ss[0].quantities['1.1'],'4');assert.ok(local.data.meta.inFlight);assert.ok(local.data.meta.pending);
  online=true;const restarted=new DatabaseSync(local,fetcher);await restarted.initialize();assert.equal(restarted.status.mode,'connected');assert.equal((await remote()).ss[0].quantities['1.1'],'4');assert.equal(local.data.meta.pending,null);assert.equal(local.data.meta.inFlight,null);
});

test('a lost acknowledgement retries the exact write ID instead of duplicating the version',async()=>{
  const current=new DatabaseSync(local,fetcher);await current.initialize();loseAck=true;await current.save(edit(local,'5'));const before=(await db.query('SELECT count(*)::int AS n FROM bmm.save_receipts')).rows[0].n;assert.equal(current.status.mode,'offline');assert.equal((await remote()).ss[0].quantities['1.1'],'5');await current.retry();assert.equal(current.status.mode,'connected');assert.equal((await db.query('SELECT count(*)::int AS n FROM bmm.save_receipts')).rows[0].n,before);
});

test('two browsers cannot silently overwrite each other, and loading the database preserves the losing local version',async()=>{
  const a=memory(),b=memory(),first=new DatabaseSync(a,fetcher),second=new DatabaseSync(b,fetcher);await first.initialize();await second.initialize();await first.save(edit(a,'6'));await second.save(edit(b,'7'));assert.equal(second.status.mode,'conflict');assert.equal(b.data.project.ss[0].quantities['1.1'],'7');assert.equal((await remote()).ss[0].quantities['1.1'],'6');const restarted=new DatabaseSync(b,fetcher);await restarted.initialize();assert.equal(restarted.status.mode,'conflict');assert.equal(b.data.project.ss[0].quantities['1.1'],'7');await restarted.reload();assert.equal(b.data.archive.ss[0].quantities['1.1'],'7');assert.equal(b.data.project.ss[0].quantities['1.1'],'6');
});

test('rapid consecutive edits retain the latest durable local quantity while a database write is in flight',async()=>{
  const cache=memory(),client=new DatabaseSync(cache,fetcher);await client.initialize();let release,started;const ready=new Promise(r=>started=r);holdPut=async()=>{started();await new Promise(r=>release=r);};
  const first=client.save(edit(cache,'8'));await ready;const second=client.save(edit(cache,'9')),third=client.save(edit(cache,'10'));await new Promise(r=>setTimeout(r,5));assert.equal(cache.data.project.ss[0].quantities['1.1'],'10');release();await Promise.all([first,second,third]);assert.equal((await remote()).ss[0].quantities['1.1'],'10');assert.equal(client.status.mode,'connected');
});

test('a static deployment without the local API keeps its existing browser data and never claims a PostgreSQL save',async()=>{
  const cache=memory(p),client=new DatabaseSync(cache,async()=>new Response('not found',{status:404}));await client.initialize();await client.save(edit(cache,'11'));assert.equal(client.status.mode,'local');assert.equal(cache.data.project.ss[0].quantities['1.1'],'11');assert.equal(cache.data.meta,null);
});

test('a restored backup waiting for a missing model can be corrected before any SQL write was sent',async()=>{
  const cache=memory(),client=new DatabaseSync(cache,fetcher);await client.initialize();const bad=edit(cache,'12');bad.templateRefs.general='b'.repeat(64);await client.save(bad);assert.equal(client.status.mode,'offline');assert.ok(!cache.data.meta.inFlight.sent);const corrected=edit(cache,'13');corrected.templateRefs={};await client.save(corrected);assert.equal(client.status.mode,'connected');assert.equal((await remote()).ss[0].quantities['1.1'],'13');
});

test('staging keeps each edit durable locally and sends only the latest pending document when flushed',async()=>{
  const cache=memory(),client=new DatabaseSync(cache,fetcher);await client.initialize();const previous=(await remote()).ss[0].quantities['1.1'],before=(await db.query('SELECT count(*)::int AS n FROM bmm.save_receipts')).rows[0].n;
  await client.stage(edit(cache,'24'));await client.stage(edit(cache,'25'));assert.equal(cache.data.project.ss[0].quantities['1.1'],'25');assert.equal(cache.data.meta.pending.project.ss[0].quantities['1.1'],'25');assert.equal((await remote()).ss[0].quantities['1.1'],previous);
  await client.flush();assert.equal((await remote()).ss[0].quantities['1.1'],'25');assert.equal((await db.query('SELECT count(*)::int AS n FROM bmm.save_receipts')).rows[0].n,before+1);
});

test('the server-selected workspace opens the imported backup instead of an empty default workspace',async()=>{
  const selected=createApi({database:{query:(...a)=>db.query(...a)},userId:'selected-owner',workspaceId:'omega-bm26'}),snapshot=structuredClone(p);snapshot.id='omega-bm26';
  const first=await selected(new Request('http://127.0.0.1:4173/api/workspace',{method:'PUT',headers:{'X-BMM-Request':'1'},body:JSON.stringify({project:snapshot,expectedRevision:'0',writeId:crypto.randomUUID()})}));assert.equal(first.status,200);
  const cache=memory(),client=new DatabaseSync(cache,(url,options)=>selected(new Request(new URL(url,'http://127.0.0.1:4173'),options)));await client.initialize();assert.equal(client.status.workspaceId,'omega-bm26');assert.equal(cache.data.project.id,'omega-bm26');await client.save(edit(cache,'26'));assert.equal(client.status.mode,'connected');assert.equal((await db.query("SELECT quantity::text FROM bmm.item_measurements WHERE owner_id='selected-owner' AND workspace_id='omega-bm26'")).rows[0].quantity,'26');
});
