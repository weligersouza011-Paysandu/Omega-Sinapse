import test from 'node:test';
import {applyBusRateio} from '../client/bus.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {D,clone,consolidated,ssTotal,setQuantity,approveSs,closeMeasurement,activeClosure,parseDecimal,nextMeasurement} from '../client/core.mjs';
import {readWorkbook,importWorkbook} from '../client/xlsx.mjs';
import {exportFromTemplate} from '../client/template-export.mjs';
const root=path.resolve(import.meta.dirname,'../test-fixtures');
const seed=JSON.parse(await fs.readFile(new URL('./fixtures/legacy-reference.json',import.meta.url),'utf8'));
test('reference reproduces SS998, the eight SS, and the rounding bridge',()=>{
  const c=consolidated(seed);assert.equal(c.total.toFixed(2),'2943332.26');assert.equal(ssTotal(seed,seed.ss.find(s=>s.id==='998')).toFixed(2),'1027234.76');assert.equal(c.active.length,195);assert.equal(c.roundedSs.toFixed(2),'2943332.24');assert.equal(c.roundingDifference.toFixed(2),'0.02');
});
test('decimal input, zero overrides and aggregate item movements',()=>{
  assert.equal(parseDecimal('1.234,56'),'1234.56');assert.throws(()=>parseDecimal('abc'));
  const p=clone(seed),ss=p.ss.find(s=>s.id==='998'),id='1.1.2.2.1',old=consolidated(p).total,price=p.items.find(i=>i.id===id).price;
  setQuantity(p,ss.id,id,'0');assert.equal(ss.quantities[id],'0');assert.ok(consolidated(p).total.eq(old.minus(price)));assert.equal(seed.ss.find(s=>s.id==='998').quantities[id],'1');
});
test('closure requires reviews and preserves the exact SS revisions',()=>{
  const p=clone(seed);assert.throws(()=>closeMeasurement(p),/pendências/);applyBusRateio(p);p.settings.historyVerified=true;for(const issue of p.referenceIssues)p.reviews[issue.id]=true;for(const s of p.ss)approveSs(p,s.id);
  const closed=closeMeasurement(p);assert.equal(closed.composition.length,8);assert.ok(activeClosure(p));assert.throws(()=>closeMeasurement(p),/já está fechada/);
  const before=closed.total;setQuantity(p,'998','1.1.2.2.1','0');assert.equal(p.ss.find(s=>s.id==='998').revision,2);assert.equal(activeClosure(p),undefined);assert.equal(p.closures[0].total,before);assert.equal(ssTotal(p.closures[0].snapshot,p.closures[0].snapshot.ss.find(s=>s.id==='998')).toFixed(2),'1027234.76');
});
test('a new measurement carries contract history once and clears movements',()=>{
  const p=clone(seed);applyBusRateio(p);p.settings.historyVerified=true;p.referenceIssues=[];p.ss.forEach(s=>approveSs(p,s.id));closeMeasurement(p);const old=consolidated(p);nextMeasurement(p,{measurement:'27',start:'2026-11-16',end:'2026-12-15'});assert.ok(consolidated(p).total.isZero());assert.ok(D(p.settings.previousAmount).eq(old.accumulated));assert.equal(p.closures.length,1);assert.equal(p.busRateio,undefined);
});
test('imports the original individual file without doubling the SS',async()=>{
  const bytes=await fs.readFile(path.join(root,'BMM 26 998.xlsx')),hash=createHash('sha256').update(bytes).digest('hex');
  const p=importWorkbook(seed,readWorkbook(bytes),'BMM 26 998.xlsx',hash);assert.equal(p.ss.length,8);assert.equal(ssTotal(p,p.ss.find(s=>s.id==='998')).toFixed(2),'1027234.76');assert.throws(()=>importWorkbook(p,readWorkbook(bytes),'again.xlsx',hash),/já foi importado/);
});
test('imports the original consolidated matrix with all eight SS',async()=>{
  const bytes=await fs.readFile(path.join(root,'BMM GERAL 26.xlsx'));const p=importWorkbook(seed,readWorkbook(bytes),'BMM GERAL 26.xlsx','general');assert.equal(p.ss.length,8);assert.equal(consolidated(p).total.toFixed(2),'2943332.26');assert.ok(p.referenceIssues.some(i=>i.id.startsWith('metadata:')));
});
test('groups the actual appropriation with known additional mappings and preserves specific quantities',async()=>{
  const bytes=await fs.readFile(path.join(root,'APROPRIAÇÃO BMM 26 RV 4.xlsx'));const p=importWorkbook(seed,readWorkbook(bytes),'APROPRIAÇÃO BMM 26 RV 4.xlsx','appropriation');const s=p.ss.find(s=>s.id==='998');assert.equal(s.quantities['2.1.1.1.1.20'],seed.ss.find(s=>s.id==='998').quantities['2.1.1.1.1.20']);assert.equal(ssTotal(p,s).toFixed(2),'1027234.76');assert.ok(p.referenceIssues.some(i=>i.id.startsWith('retro:')));
});
test('generated XLSX keeps the original templates and round-trips monthly amounts',async()=>{
  const output=path.join(root,'bmm-app','test-output');await fs.mkdir(output,{recursive:true});
  const individual=exportFromTemplate(seed,new Uint8Array(await fs.readFile(path.join(root,'BMM 26 998.xlsx'))),{ssId:'998'}).bytes,general=exportFromTemplate(seed,new Uint8Array(await fs.readFile(path.join(root,'BMM GERAL 26.xlsx')))).bytes;
  await fs.writeFile(path.join(output,'BMM_998_RASCUNHO.xlsx'),individual);await fs.writeFile(path.join(output,'BMM_GERAL_RASCUNHO.xlsx'),general);
  const indBook=readWorkbook(individual);assert.equal(indBook.sheets['BMM GERAL'].Y1009.v.slice(0,10),'1027234.76');
  const p=importWorkbook(seed,indBook,'roundtrip-ss.xlsx','roundtrip-ss');assert.equal(ssTotal(p,p.ss.find(s=>s.id==='998')).toFixed(2),'1027234.76');
  const genBook=readWorkbook(general);assert.equal(genBook.names.length,2);const reimported=importWorkbook(seed,genBook,'roundtrip-general.xlsx','roundtrip-general');assert.equal(consolidated(reimported).total.toFixed(2),'2943332.26');
});
