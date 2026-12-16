import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {clone,D,busInputSignature,busRateioIsCurrent,validateProject} from '../client/core.mjs';
import {calculateBusRateio,applyBusRateio,attachBusReference,receiveBusBasis} from '../client/bus.mjs';
import {setBusVehicleChoices} from '../client/bus-proportional.mjs';
import {readWorkbook,importWorkbook,parseSheet} from '../client/xlsx.mjs';
import {exportFromTemplate} from '../client/template-export.mjs';
import {unzipSync,strFromU8} from '../client/vendor/fflate.mjs';
const seed=JSON.parse(await fs.readFile(new URL('./fixtures/legacy-reference.json',import.meta.url),'utf8')),bus='2.1.1.1.1.12';

test('proportional is computed from six tags, their measured working days and the 20-day calendar base',()=>{
  const r=calculateBusRateio(seed);assert.deepEqual(r.errors,[]);assert.equal(r.proportional.baseDays.toString(),'20');assert.equal(r.proportional.days,97);assert.equal(r.proportional.nonWorkingDays,4);
  assert.deepEqual(r.proportional.vehicles.map(v=>[v.tag,v.days,v.quantity.toString(),v.mode]),[['JI-90',2,'0.1','pool'],['JI-448',20,'1','pool'],['JI-470',20,'1','source'],['JI-511',18,'0.9','source'],['JI-542',17,'0.85','pool'],['JI-569',20,'1','pool']]);
  const corrupted=clone(seed);for(const row of corrupted.busRateio.basis.buses){row.quantity='999';row.valid=0;row.missing=0;}
  const computed=calculateBusRateio(corrupted);assert.deepEqual(computed.errors,[]);assert.equal(computed.quantity.toString(),'4.85');assert.equal(computed.pool.toString(),'3.45');assert.equal(computed.direct.toString(),'1.4');
});

test('selecting a mixed tag for rateio moves all of that tag into the pool and keeps the total unchanged',()=>{
  const p=clone(seed);setBusVehicleChoices(p,{'JI-511':{mode:'pool',ssId:''}},'20');const r=calculateBusRateio(p);
  assert.deepEqual(r.errors,[]);assert.equal(r.pool.toString(),'4.25');assert.equal(r.direct.toString(),'0.6');assert.equal(r.quantity.toString(),'4.85');assert.equal(r.rows.find(s=>s.id==='SS113/24').direct.toString(),'0.55');
  applyBusRateio(p);assert.ok(busRateioIsCurrent(p));assert.equal(p.ss.find(s=>s.id==='SS113/24').quantities[bus],'0.55');
});

test('a shared tag can be measured wholly in a chosen SS, persists in backup and can be restored to source routing',()=>{
  const p=clone(seed);setBusVehicleChoices(p,{'JI-448':{mode:'direct',ssId:'SS113/24'}},'20');let r=calculateBusRateio(p);
  assert.deepEqual(r.errors,[]);assert.equal(r.pool.toString(),'2.45');assert.equal(r.direct.toString(),'2.4');assert.equal(r.rows.find(s=>s.id==='SS113/24').direct.toString(),'2.35');
  applyBusRateio(p);const restored=validateProject(JSON.parse(JSON.stringify(p)));assert.ok(busRateioIsCurrent(restored));assert.equal(restored.busRateio.config.vehicleChoices['JI-448'].ssId,'SS113/24');
  setBusVehicleChoices(p,{},'20');assert.equal(busRateioIsCurrent(p),false);r=calculateBusRateio(p);assert.equal(r.pool.toString(),'3.45');assert.equal(r.direct.toString(),'1.4');
  const before=JSON.stringify(p);assert.throws(()=>setBusVehicleChoices(p,{'JI-448':{mode:'direct',ssId:''}},'20'),/Escolha a SS/);assert.equal(JSON.stringify(p),before);
});

test('changing the day base changes the proportional; filtering dates keeps the monthly base',()=>{
  const p=clone(seed);setBusVehicleChoices(p,{},'22');let r=calculateBusRateio(p);assert.ok(r.quantity.minus(D(97).div(22)).abs().lt('0.00000000000000000000000000000000001'));
  p.busRateio.config.dateMode='custom';p.busRateio.config.start='2026-10-16';p.busRateio.config.end='2026-10-16';r=calculateBusRateio(p);assert.equal(r.proportional.days,6);assert.equal(r.proportional.baseDays.toString(),'22');
  const missing=clone(seed);missing.busRateio.basis.calendar.days=missing.busRateio.basis.calendar.days.filter(d=>d.date!=='2026-10-16');assert.throws(()=>applyBusRateio(missing),/calendário não informa/);
  assert.throws(()=>setBusVehicleChoices(p,{},'0'),/dias-base/);
});

test('a source revision updates the calendar base while preserving a customized base and tag selection',()=>{
  const next=clone(seed.busRateio.basis);next.calendar.baseDays='22';next.source.hash='revised-calendar';const p=clone(seed);receiveBusBasis(p,next);assert.equal(p.busRateio.config.baseDays,'22');
  const manual=clone(seed);setBusVehicleChoices(manual,{'JI-448':{mode:'direct',ssId:'SS113/24'}},'25');receiveBusBasis(manual,next);assert.equal(manual.busRateio.config.baseDays,'25');assert.equal(manual.busRateio.config.vehicleChoices['JI-448'].ssId,'SS113/24');
});

test('duplicate tag/day records are not billed twice and conflicting source destinations require a choice',()=>{
  const p=clone(seed),record=p.busRateio.basis.buses.find(r=>r.tag==='JI-448'&&r.date==='2026-10-16');p.busRateio.basis.buses.push(clone(record));let r=calculateBusRateio(p);assert.equal(r.quantity.toString(),'4.85');assert.ok(r.warnings.some(s=>s.includes('contado uma única vez')));
  p.busRateio.basis.buses.push({...clone(record),ss:'SS113/24'});r=calculateBusRateio(p);assert.ok(r.errors.some(s=>s.includes('mais de um destino')));assert.throws(()=>applyBusRateio(p),/mais de um destino/);
  setBusVehicleChoices(p,{'JI-448':{mode:'pool',ssId:''}},'20');r=calculateBusRateio(p);assert.deepEqual(r.errors,[]);assert.equal(r.quantity.toString(),'4.85');
});

function legacy(){const p=clone(seed);p.busRateio.basis.version=1;delete p.busRateio.basis.calendar;for(const r of p.busRateio.basis.buses)delete r.tag;delete p.busRateio.config.baseDays;delete p.busRateio.config.vehicleChoices;return p;}

test('matching legacy browser data acquires tags while retaining its filters, quantities and applied history',()=>{
  const p=legacy();p.busRateio.config.eligibleSs=['SS043/25'];p.busRateio.applied={at:'2026-11-18T00:00:00Z',signature:busInputSignature(p),allocations:{}};const quantities=clone(p.ss.map(s=>s.quantities)),history=clone(p.busRateio.applied);
  assert.equal(attachBusReference(p,seed),true);assert.equal(p.busRateio.basis.version,2);assert.deepEqual(p.busRateio.config.eligibleSs,['SS043/25']);assert.deepEqual(p.ss.map(s=>s.quantities),quantities);assert.deepEqual(p.busRateio.applied,history);assert.equal(busRateioIsCurrent(p),false);
  const different=legacy();different.busRateio.basis.source.hash='another-file';assert.equal(attachBusReference(different,seed),false);assert.throws(()=>applyBusRateio(different),/Reimporte/);
});

test('reimporting a legacy file upgrades tags and calculates the source while preserving fixed quantities',async()=>{
  const raw=await fs.readFile(new URL('../test-fixtures/APROPRIAÇÃO BMM 26 RV 4.xlsx',import.meta.url)),p=legacy();p.imports.push({hash:'existing',file:'APROPRIAÇÃO.xlsx',summary:'existing'});
  const fixed=p.ss[0].quantities['2.1.1.1.1.20'],updated=importWorkbook(p,readWorkbook(raw),'APROPRIAÇÃO.xlsx','existing');assert.equal(updated.busRateio.basis.version,2);assert.equal(updated.ss[0].quantities['2.1.1.1.1.20'],fixed);assert.ok(updated.appropriation);assert.equal(calculateBusRateio(updated).quantity.toString(),'5.05');assert.equal(calculateBusRateio(updated).proportional.extraQuantity.toString(),'0.2');
});

test('tag selections reach both the main general BMM and the original rateio memory',async()=>{
  const p=clone(seed);setBusVehicleChoices(p,{'JI-448':{mode:'direct',ssId:'SS113/24'}},'20');applyBusRateio(p);
  const general=await fs.readFile(new URL('../test-fixtures/BMM GERAL 26.xlsx',import.meta.url)),g=exportFromTemplate(p,general),book=readWorkbook(g.bytes);assert.ok(D(book.sheets['NOVO BM 24'].U304.v).eq('4.85'));
  const source=await fs.readFile(new URL('../test-fixtures/BMM 26 998.xlsx',import.meta.url)),i=exportFromTemplate(p,source,{ssId:'998'}),parts=unzipSync(i.bytes),memory=parseSheet(strFromU8(parts[i.manifest.changed.find(s=>s.sheet==='RATEIO DE ONIBUS').path]));
  assert.equal(memory.J14.v,'2.35');assert.equal(memory.J36.v,'4.85');assert.equal(readWorkbook(i.bytes).names.length,16);
});
