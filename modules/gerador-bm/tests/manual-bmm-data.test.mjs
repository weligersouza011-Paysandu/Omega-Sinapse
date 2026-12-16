import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {readWorkbook} from '../client/xlsx.mjs';
import {D,clone,validateProject} from '../client/core.mjs';
import {manualPlan,applyManualPlan,automaticLedger,isFixedManualItem} from '../scripts/manual-bmm-data.mjs';
const book=readWorkbook(await fs.readFile(new URL('../test-fixtures/BMM GERAL 26.xlsx',import.meta.url))),seed=JSON.parse(await fs.readFile(new URL('./fixtures/legacy-reference.json',import.meta.url),'utf8'));
seed.dataPolicy=2;for(const item of seed.items)item.pricingSource={kind:'manual'};
validateProject(seed);
const source={file:'BMM GERAL 26.xlsx',hash:'test-source'};

test('the real general matrix supplies only 63 fixed manual entries, allocated to their eight source SS',()=>{
  const before=JSON.stringify(seed),plan=manualPlan(seed,book,source);assert.equal(JSON.stringify(seed),before);assert.equal(plan.entries.length,63);assert.deepEqual(plan.bySs.map(s=>[s.ssId,s.count]),[['998',20],['SS113/24',5],['SS043/25',8],['SS037/25',21],['SS041/25',1],['SS0016/26',2],['SS042/24',1],['SS128/26',5]]);assert.ok(D(plan.total).toDP(2).eq('487216.07'));assert.ok(plan.entries.every(e=>isFixedManualItem(seed.items.find(i=>i.id===e.itemId))));assert.ok(!plan.entries.some(e=>e.itemId==='2.1.1.1.1.12'));assert.equal(plan.entries.find(e=>e.ssId==='998'&&e.itemId==='1.1.2.2.1').quantity,'1');
});

test('applying replaces quantities, clears an old manual item absent in the source and preserves all automatic and prior data',()=>{
  const p=clone(seed),ss=p.ss.find(s=>s.id==='998'),inactive=p.ss.find(s=>s.id==='SS037/25');ss.quantities['1.1.3.1.1.39']='1';inactive.included=false;inactive.autoExcluded=true;
  const plan=manualPlan(p,book,source),result=applyManualPlan(p,plan),next=result.project;assert.equal(next.ss.find(s=>s.id==='998').quantities['1.1.3.1.1.39'],'0');assert.equal(next.ss.find(s=>s.id==='998').quantities['1.1.3.1.1.3'],'1');assert.equal(next.ss.find(s=>s.id==='SS037/25').included,true);
  assert.deepEqual(automaticLedger(next),automaticLedger(p));for(const key of ['settings','items','previousQuantities','appropriation','busRateio','closures','templateRefs'])assert.deepEqual(next[key],p[key]);
  for(const e of plan.entries){const actual=next.ss.find(s=>s.id===e.ssId);assert.ok(D(actual.quantities[e.itemId]).eq(e.quantity));assert.equal(actual.origins[e.itemId].kind,'manual');assert.equal(actual.origins[e.itemId].sourceHash,source.hash);assert.equal(actual.origins[e.itemId].cell,e.cell);}
  const repeated=applyManualPlan(next,manualPlan(next,book,source));assert.equal(repeated.changed,0);assert.deepEqual(repeated.project,next);
});

test('automatic source values cannot enter the manual plan; bad manual caches and tariff mismatches stop the import',()=>{
  const modified=clone(book);modified.sheets['SSs ATIVAS NO PERIODO'].D300={v:'999999',t:'n',formula:false};modified.sheets['NOVO BM 24'].U304={v:'999999',t:'n',formula:false};assert.deepEqual(manualPlan(seed,modified,source).entries,manualPlan(seed,book,source).entries);
  const missing=clone(book);missing.sheets['SSs ATIVAS NO PERIODO'].D119={v:'',t:'n',formula:true};assert.throws(()=>manualPlan(seed,missing,source),/inválido/);
  const price=clone(seed);price.items.find(i=>i.id==='1.1.2.2.1').price='1';assert.throws(()=>manualPlan(price,book,source),/QQP/);
});

test('equivalent SS numbers match existing records without changing their aliases or automatic data',()=>{
  const p=clone(seed),ss=p.ss.find(s=>s.id==='SS0016/26');ss.id='SS016/26';ss.aliases=['SS016/26'];const plan=manualPlan(p,book,source),next=applyManualPlan(p,plan).project;assert.equal(plan.entries.filter(e=>e.ssId==='SS016/26').length,2);assert.deepEqual(automaticLedger(next),automaticLedger(p));assert.equal(next.ss.filter(s=>/^SS0*16\//.test(s.id)).length,1);assert.deepEqual(next.ss.find(s=>s.id==='SS016/26').aliases,['SS016/26']);
});
test('explicit creation of a missing source SS imports only its fixed rows and is idempotent',()=>{
  const b=clone(book);b.sheets['SSs ATIVAS NO PERIODO'].E3.v='SF 86';assert.throws(()=>manualPlan(seed,b,source),/SS não cadastrada/);const plan=manualPlan(seed,b,source,{createMissingSs:true});assert.deepEqual(plan.newSs.map(s=>s.id),['SF 86']);const result=applyManualPlan(seed,plan),created=result.project.ss.find(s=>s.id==='SF 86');assert.equal(Object.keys(created.quantities).length,5);assert.ok(Object.keys(created.quantities).every(id=>isFixedManualItem(seed.items.find(i=>i.id===id))));assert.deepEqual(automaticLedger(result.project).filter(s=>s.id!=='SF 86'),automaticLedger(seed));assert.equal(applyManualPlan(result.project,manualPlan(result.project,b,source,{createMissingSs:true})).changed,0);
});
