import test,{after} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {createHash,randomUUID} from 'node:crypto';
import {testDatabase} from './helpers/postgres-db.mjs';
import {createApi} from '../server/api.mjs';
import {blankProject} from '../client/project-data.mjs';
import {readWorkbook,importWorkbook} from '../client/xlsx.mjs';
import {busRateioIsCurrent,activeClosure,closeMeasurement,signature} from '../client/core.mjs';
import {appropriationIsCurrent} from '../client/appropriation-signature.mjs';
const db=await testDatabase();
after(()=>db.close());
const database={query:(...args)=>db.query(...args)},api=createApi({database,userId:'owner-a'}),other=createApi({database,userId:'owner-b'});
export const project=()=>({schema:1,id:'omega-medicoes',dataPolicy:2,settings:{contract:'contract',measurement:'1',start:'2026-10-16',end:'2026-11-15',contractValue:'100',previousAmount:'0',historyVerified:true},items:[{id:'1.1',description:'Teste',unit:'UN',price:'1.12345678901234567890123456789',contractQty:'100',pricingSource:{kind:'manual'}}],previousQuantities:{'1.1':'0.125'},ss:[{id:'SS1',name:'SS teste',aliases:['SS1'],included:true,approved:false,revision:1,quantities:{'1.1':'0.333333333333333333333333333333'},origins:{'1.1':{kind:'manual'}},sourcePrices:{}}],audit:[],imports:[],closures:[],reviews:{},templateRefs:{},layout:[],addonMap:{},referenceIssues:[]});
const request=(path,method='GET',data,headers={})=>new Request('http://127.0.0.1:4173'+path,{method,headers:{'X-BMM-Request':'1','Content-Type':'application/json',...headers},...(data!==undefined?{body:JSON.stringify(data)}:{})});
const save=(p,revision,writeId=randomUUID())=>api(request('/api/workspace','PUT',{project:p,expectedRevision:revision,writeId}));
let current='0';

test('PostgreSQL API isolates owners and refuses anonymous or cross-origin writes',async()=>{
  assert.equal((await createApi({database,userId:null})(request('/api/workspace'))).status,401);
  assert.equal((await api(request('/api/workspace','PUT',{}, {Origin:'https://unrelated.example'}))).status,403);
  const r=await save(project(),'0');assert.equal(r.status,200);current=(await r.json()).revision;assert.equal(current,'1');
  assert.equal((await (await other(request('/api/workspace'))).json()).project,null);
  const data=await (await api(request('/api/workspace'))).json();assert.equal(data.project.ss[0].origins['1.1'].kind,'manual');assert.equal(data.project.items[0].price,project().items[0].price);
});

test('normalized numeric projections preserve full precision and manual origins',async()=>{
  const q=await db.query('SELECT quantity::text, unit_price::text, amount::text, origin_kind FROM bmm.current_item_values');assert.equal(q.rows[0].quantity,project().ss[0].quantities['1.1']);assert.equal(q.rows[0].unit_price,project().items[0].price);assert.equal(q.rows[0].origin_kind,'manual');
  assert.equal((await db.query('SELECT quantity::text FROM bmm.prior_quantities')).rows[0].quantity,'0.125');
});

test('optimistic revisions reject a second writer; retrying a lost acknowledgement does not duplicate a save',async()=>{
  const writeId=randomUUID(),p=project();p.settings.measurement='2';const r=await save(p,current,writeId);assert.equal(r.status,200);const revision=(await r.json()).revision;
  const replay=await save(p,current,writeId);assert.equal(replay.status,200);assert.equal((await replay.json()).revision,revision);
  assert.equal((await save(project(),current)).status,409);current=revision;
  assert.equal((await db.query('SELECT count(*)::int AS n FROM bmm.save_receipts')).rows[0].n,2);
});

test('invalid references roll back both document and relational projections',async()=>{
  const before=(await (await api(request('/api/workspace'))).json()).project,p=structuredClone(before);p.ss[0].quantities.missing='1';assert.equal((await save(p,current)).status,400);assert.deepEqual((await (await api(request('/api/workspace'))).json()).project,before);
  p.templateRefs.general='a'.repeat(64);delete p.ss[0].quantities.missing;assert.equal((await save(p,current)).status,422);assert.deepEqual((await (await api(request('/api/workspace'))).json()).project,before);
});

test('original XLSX bytes and historical model versions are recovered from PostgreSQL and are owner-scoped',async()=>{
  const bytes=await fs.readFile(new URL('../test-fixtures/BMM GERAL 26.xlsx',import.meta.url)),sha=createHash('sha256').update(bytes).digest('hex'),metadata=encodeURIComponent(JSON.stringify({fileName:'BMM GERAL 26.xlsx',kind:'general',profile:{capacity:8}}));
  const upload=()=>new Request('http://127.0.0.1:4173/api/templates/'+sha,{method:'PUT',headers:{'X-BMM-Request':'1','X-BMM-Template':metadata},body:bytes});assert.equal((await api(upload())).status,200);assert.equal((await api(upload())).status,200);
  const p=(await (await api(request('/api/workspace'))).json()).project;p.templateRefs.general=sha;const result=await save(p,current);assert.equal(result.status,200);current=(await result.json()).revision;
  const download=await api(request('/api/templates/general'));assert.equal(download.status,200);assert.deepEqual(Buffer.from(await download.arrayBuffer()),bytes);assert.equal((await other(request('/api/templates/hash:'+sha))).status,404);
  const listing=await (await api(request('/api/templates'))).json();assert.ok(listing.templates.some(r=>r.id==='general'));assert.ok(listing.templates.some(r=>r.id==='hash:'+sha));
});

test('closed revisions cannot be rewritten even by a later whole-project save',async()=>{
  const p=(await (await api(request('/api/workspace'))).json()).project;p.closures=[{id:randomUUID(),measurement:'2',revision:0,total:'2',at:new Date().toISOString(),snapshot:{approved:true}}];const r=await save(p,current);assert.equal(r.status,200);current=(await r.json()).revision;
  p.closures[0].total='999';assert.equal((await save(p,current)).status,422);assert.equal((await db.query('SELECT total::text FROM bmm.measurement_closures')).rows[0].total,'2');
});

test('a real calculated and closed measurement survives PostgreSQL without invalidating appropriation, buses or closure signatures',async()=>{
  const source=JSON.parse(await fs.readFile(new URL('./fixtures/legacy-reference.json',import.meta.url),'utf8')),base=blankProject(source);base.settings.measurement='26';base.settings.contract='4800001236';
  const p=importWorkbook(base,readWorkbook(await fs.readFile(new URL('../test-fixtures/APROPRIAÇÃO BMM 26 RV 4.xlsx',import.meta.url))),'APROPRIAÇÃO BMM 26 RV 4.xlsx','signature-roundtrip');p.settings.historyVerified=true;p.referenceIssues=[];for(const ss of p.ss)ss.approved=true;closeMeasurement(p);
  assert.ok(appropriationIsCurrent(p));assert.ok(busRateioIsCurrent(p));assert.ok(activeClosure(p));const before=signature(p),result=await save(p,current);assert.equal(result.status,200);current=(await result.json()).revision;
  const restored=(await (await api(request('/api/workspace'))).json()).project;assert.equal(signature(restored),before);assert.ok(appropriationIsCurrent(restored));assert.ok(busRateioIsCurrent(restored));assert.equal(activeClosure(restored).id,p.closures[0].id);
});
