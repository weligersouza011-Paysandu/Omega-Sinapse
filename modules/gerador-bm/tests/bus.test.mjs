import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {buildBusBasis,receiveBusBasis,calculateBusRateio,applyBusRateio,attachBusReference} from '../client/bus.mjs';
import {clone,D,sum,issues,busRateioIsCurrent,validateProject,consolidated} from '../client/core.mjs';
import {readWorkbook,importWorkbook,parseSheet} from '../client/xlsx.mjs';
import {exportFromTemplate} from '../client/template-export.mjs';
import {unzipSync,zipSync,strFromU8} from '../client/vendor/fflate.mjs';
const seed=JSON.parse(await fs.readFile(new URL('./fixtures/legacy-reference.json',import.meta.url),'utf8'));
const raw=await fs.readFile(new URL('../test-fixtures/APROPRIAÇÃO BMM 26 RV 4.xlsx',import.meta.url)),bus='2.1.1.1.1.12';

test('the real appropriation keeps the 3.45 shared pool and adds four worked nonworking days directly without changing pivot-8 counts',()=>{
  const book=readWorkbook(raw),p=clone(seed);delete p.busRateio;receiveBusBasis(p,buildBusBasis(book.sheets['APROPRIAÇÃO'],{file:'APROPRIAÇÃO.xlsx',hash:'real'},book.busPivotDefaults,book.sheets.CALENDARIO));
  const r=calculateBusRateio(p);assert.deepEqual(r.errors,[]);assert.equal(r.quantity.toString(),'5.05');assert.equal(r.pool.toString(),'3.45');assert.equal(r.direct.toString(),'1.6');assert.equal(r.proportional.extraQuantity.toString(),'0.2');assert.equal(r.proportional.extraDays,4);assert.equal(r.count.toString(),'1353');assert.equal(r.currentQuantity.toDP(8).toString(),'5.55');
  assert.deepEqual(Object.fromEntries(r.rows.filter(s=>s.eligible).map(s=>[s.id,s.count])),{'SS043/25':673,'SS041/25':131,'SS0016/26':105,'SS042/24':14,'SS128/26':430});
  assert.equal(r.rows.find(s=>s.id==='SS113/24').direct.toString(),'1.35');assert.equal(r.rows.find(s=>s.id==='SS043/25').direct.toString(),'0.15');
  assert.ok(sum(r.rows.map(s=>s.quantity)).eq(r.quantity));assert.ok(sum(r.rows.map(s=>s.allocated)).eq('3.45'));assert.equal(r.proportional.nonWorkingDays,4);
  assert.ok(p.busRateio.basis.functions.every(r=>Object.keys(r).sort().join(',')==='count,date,function,ss,type'));
});

test('counting uses function records even with zero proportional; applying replaces amounts and is idempotent',()=>{
  const p=clone(seed),ss=p.ss.find(s=>s.id==='SS041/25');ss.approved=true;
  const preview=calculateBusRateio(p);assert.ok(issues(p).some(i=>i.id==='bus-rateio'));applyBusRateio(p);
  assert.equal(ss.approved,false);assert.equal(ss.revision,2);assert.ok(busRateioIsCurrent(p));assert.equal(ss.origins[bus].kind,'bus-rateio');
  assert.ok(D(p.ss.find(s=>s.id==='SS043/25').quantities[bus]).eq(D('3.45').mul(673).div(1353).plus('.05')));
  assert.equal(p.ss.find(s=>s.id==='SS113/24').quantities[bus],'1.35');assert.ok(sum(p.ss.map(s=>s.quantities[bus])).eq('4.85'));
  assert.ok(consolidated(p).total.minus(consolidated(seed).total).eq(preview.difference));
  const before=JSON.stringify(p);assert.equal(applyBusRateio(p).changed,0);assert.equal(JSON.stringify(p),before);
});

test('date, function and SS filters recalculate the actual denominator and detect stale application',()=>{
  const p=clone(seed);applyBusRateio(p);p.busRateio.config.dateMode='period';const period=calculateBusRateio(p);assert.ok(period.count.lt('1353'));assert.ok(!busRateioIsCurrent(p));assert.ok(issues(p).some(i=>i.id==='bus-rateio'));
  p.busRateio.config.eligibleSs=['SS043/25'];p.busRateio.config.functions=['Carpinteiro'];const one=calculateBusRateio(p);assert.deepEqual(one.errors,[]);assert.ok(one.count.gt(0));assert.equal(one.rows.find(s=>s.id==='SS043/25').share.toString(),'1');
  p.busRateio.config.eligibleSs=[];assert.match(calculateBusRateio(p).errors.join(' '),/pelo menos um apontamento/);assert.throws(()=>applyBusRateio(p),/apontamento/);
});

test('new appropriation revisions refresh and apply the bus calculation without duplicating quantities',()=>{
  const p=clone(seed);applyBusRateio(p);const before=p.ss.map(s=>s.quantities[bus]);const updated=importWorkbook(p,readWorkbook(raw),'apropriacao-revisada.xlsx','new-bus-version');
  assert.deepEqual(updated.ss.map(s=>s.quantities[bus]),before.map((q,index)=>['SS043/25','SS128/26'].includes(p.ss[index].id)?D(q).plus('.1').toString():q));assert.equal(updated.busRateio.basis.source.hash,'new-bus-version');assert.equal(busRateioIsCurrent(updated),true);
  assert.throws(()=>importWorkbook(updated,readWorkbook(raw),'duplicate.xlsx','new-bus-version'),/já foi importado/);applyBusRateio(updated);assert.ok(busRateioIsCurrent(updated));
});

test('rateio works without any pivot table or pivot cache in the appropriation',()=>{
  const parts=unzipSync(raw);for(const p of Object.keys(parts))if(/^xl\/pivot/.test(p))delete parts[p];
  const book=readWorkbook(zipSync(parts));assert.equal(book.busPivotDefaults,null);const p=clone(seed);receiveBusBasis(p,buildBusBasis(book.sheets['APROPRIAÇÃO'],{file:'sem-dinamicas.xlsx',hash:'no-pivots'},null,book.sheets.CALENDARIO));
  const r=calculateBusRateio(p);assert.equal(r.quantity.toString(),'5.05');assert.equal(r.proportional.extraQuantity.toString(),'0.2');assert.equal(r.count.toString(),'1353');assert.deepEqual(r.errors,[]);
});

test('applied bus rateio updates the contractual memory and main amounts without reintroducing dynamic sheets',async()=>{
  const p=clone(seed);applyBusRateio(p);const original=await fs.readFile(new URL('../test-fixtures/BMM 26 998.xlsx',import.meta.url)),result=exportFromTemplate(p,original,{ssId:'998'}),parts=unzipSync(result.bytes),entry=result.manifest.changed.find(s=>s.sheet==='RATEIO DE ONIBUS');
  const memory=parseSheet(strFromU8(parts[entry.path]));assert.equal(memory.J36.v,'4.85');assert.ok(D(memory.T36.v).eq(D('4.85').mul(p.items.find(i=>i.id===bus).price)));assert.equal(memory.Y2.v,'26');assert.equal(memory.D14.v,'SS113/24');assert.deepEqual(result.manifest.removedSheets,['TAB-DIN-HH','DINÂMICA']);
  await fs.writeFile(new URL('../test-output/BMM_998_RATEIO_APLICADO.xlsx',import.meta.url),result.bytes);
  p.busRateio.config.eligibleSs=[];assert.throws(()=>exportFromTemplate(p,original,{ssId:'998'}),/rateio de ônibus está desatualizado/);
});

test('backups retain rateio; legacy projects acquire only the matching reference and unknown direct SS cannot be lost',()=>{
  const p=clone(seed);applyBusRateio(p);assert.ok(busRateioIsCurrent(validateProject(JSON.parse(JSON.stringify(p)))));
  const legacy=clone(seed);delete legacy.busRateio;assert.equal(attachBusReference(legacy,seed),true);assert.equal(legacy.ss[2].quantities[bus],seed.ss[2].quantities[bus]);
  const next=clone(seed);delete next.busRateio;next.settings.measurement='27';assert.equal(attachBusReference(next,seed),false);
  const other=clone(seed);other.busRateio.basis.buses.push({date:'2026-11-03',tag:'JI-NOVA',ss:'SS-NAO-CADASTRADA',itemId:bus,type:'EQUIPAMENTOS',quantity:'1',valid:1,missing:0,records:1});assert.throws(()=>applyBusRateio(other),/sem SS cadastrada/);
  const invalid=clone(seed);invalid.busRateio.basis.functions[0].count=-1;assert.throws(()=>validateProject(invalid),/Contagem/);
});
