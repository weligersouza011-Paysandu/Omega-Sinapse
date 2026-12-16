import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {D,sum,clone,issues,nextMeasurement,closeMeasurement,consolidated} from '../client/core.mjs';
import {blankProject} from '../client/project-data.mjs';
import {readWorkbook,importWorkbook} from '../client/xlsx.mjs';
import {previewPreviousHistory,applyPreviousHistory} from '../client/history-import.mjs';
import {exportFromTemplate} from '../client/template-export.mjs';
const seed=JSON.parse(await fs.readFile(new URL('./fixtures/legacy-reference.json',import.meta.url),'utf8'));
const general=await fs.readFile(new URL('../test-fixtures/BMM GERAL 26.xlsx',import.meta.url)),workbook=readWorkbook(general);
const appropriation=readWorkbook(await fs.readFile(new URL('../test-fixtures/APROPRIAÇÃO BMM 26 RV 4.xlsx',import.meta.url)));
const base=blankProject(seed);base.settings.contract='4800001236';base.settings.measurement='26';
const operational=importWorkbook(base,appropriation,'APROPRIAÇÃO BMM 26 RV 4.xlsx','appropriation-history-test');
const preview=p=>previewPreviousHistory(p,workbook,'BMM GERAL 26.xlsx','approved-history-test');

test('the approved general detail supplies 926 quantities and the correct prior, ignoring the erroneous header and monthly columns',()=>{
  const before=JSON.stringify(operational),draft=preview(operational),s=workbook.sheets[draft.sheet];
  assert.equal(JSON.stringify(operational),before);assert.equal(draft.rows.length,926);assert.equal(draft.total.slice(0,9),'146327737');assert.ok(D(draft.total).toDP(2).eq('146327737.21'));assert.ok(D(draft.headerAmount).toDP(2).eq('143213847.14'));assert.equal(draft.headerDiffers,true);
  for(const r of draft.rows){assert.ok(D(r.quantity).eq(s['T'+r.row]?.v||'0'));assert.ok(D(r.price).eq(s['R'+r.row].v));}
  const changed=clone(workbook);for(const r of draft.rows){changed.sheets[draft.sheet]['U'+r.row]={v:'999999',t:'n'};changed.sheets[draft.sheet]['V'+r.row]={v:'999999',t:'n'};}changed.sheets[draft.sheet].U4={v:'12',t:'n'};
  assert.equal(previewPreviousHistory(operational,changed,'changed.xlsx','changed').total,draft.total);
});

test('applying replaces history once and preserves prices, contract quantities and every monthly launch',()=>{
  const p=clone(operational);p.previousQuantities={'1.1.2.2.1':'999999'};p.ss[0].approved=true;p.ss[0].approvedAt='old';
  const draft=preview(p),next=applyPreviousHistory(p,draft),again=applyPreviousHistory(next,preview(next));
  assert.deepEqual(next.previousQuantities,again.previousQuantities);assert.equal(next.settings.previousAmount,again.settings.previousAmount);assert.equal(next.settings.historyVerified,true);assert.equal(next.historySource,'approved-general');assert.equal(next.historyImport.quantityColumn,'T');assert.equal(next.historyImport.hash,'approved-history-test');assert.equal(next.historyImport.sourceMeasurement,'25');assert.equal(next.settings.measurement,'26');
  assert.deepEqual(next.items,p.items);assert.deepEqual(next.ss.map(s=>s.quantities),p.ss.map(s=>s.quantities));assert.deepEqual(next.ss.map(s=>s.origins),p.ss.map(s=>s.origins));assert.deepEqual(next.busRateio,p.busRateio);assert.deepEqual(next.appropriation,p.appropriation);assert.equal(next.ss[0].approved,false);assert.equal(next.ss[0].revision,p.ss[0].revision+1);assert.equal(next.ss[0].approvedAt,undefined);assert.ok(!issues(next).some(i=>['history','history-sum'].includes(i.id)));
});

test('exports use the approved item prior in both detail and header, for general and SS, with no formula/layout change',async()=>{
  const p=applyPreviousHistory(operational,preview(operational));
  // The contractual form has eight SS slots, so select eight for this export.
  p.ss.forEach((s,n)=>s.included=n<8);
  const out=exportFromTemplate(p,general),s=readWorkbook(out.bytes).sheets['NOVO BM 24'];
  assert.ok(D(s.U4.v).toDP(2).eq('146327737.21'));assert.ok(D(s.X1008.v).toDP(2).eq('146327737.21'));assert.ok(D(s.U4.v).eq(s.X1008.v));assert.ok(D(s.U5.v).eq(D(s.U4.v).plus(s.U3.v)));
  const individual=await fs.readFile(new URL('../test-fixtures/BMM 26 998.xlsx',import.meta.url)),ss=readWorkbook(exportFromTemplate(p,individual,{ssId:'998'}).bytes).sheets['BMM GERAL'];assert.ok(D(ss.Z1009.v).toDP(2).eq('146327737.21'));
});

test('a missing QQP, wrong contract, different tariff, duplicate, incomplete catalogue and invalid caches cannot import a misleading prior',()=>{
  const noPrices=clone(base);assert.throws(()=>preview(noPrices),/QQP/);
  const wrong=clone(operational);wrong.settings.contract='other';assert.throws(()=>preview(wrong),/Contrato/);
  const draft=preview(operational),row=draft.rows.find(r=>!D(r.quantity).isZero());
  const price=clone(operational);price.items.find(i=>i.id===row.id).price='1';assert.throws(()=>preview(price),/QQP/);
  const missing=clone(workbook);delete missing.sheets[draft.sheet]['A'+row.row];assert.throws(()=>previewPreviousHistory(operational,missing,'missing.xlsx','missing'),/incompleto/);
  const duplicate=clone(workbook),s=duplicate.sheets[draft.sheet];for(const col of ['A','K','R','T','X'])s[col+'1100']=clone(s[col+row.row]);assert.throws(()=>previewPreviousHistory(operational,duplicate,'duplicate.xlsx','duplicate'),/duplicado/);
  const cache=clone(workbook);cache.sheets[draft.sheet]['T'+row.row]={v:'',t:'n',formula:true};assert.throws(()=>previewPreviousHistory(operational,cache,'cache.xlsx','cache'),/Recalcule/);
  const amount=clone(workbook);amount.sheets[draft.sheet]['X'+row.row]={v:'0',t:'n'};assert.throws(()=>previewPreviousHistory(operational,amount,'amount.xlsx','amount'),/difere/);
  assert.throws(()=>previewPreviousHistory(operational,readWorkbook(new Uint8Array()),'invalid.xlsx','invalid'));
});

test('a preview becomes stale after a tariff, prior quantity, destination BM or contract changes',()=>{
  const draft=preview(operational);for(const mutate of [p=>p.items[0].price='9',p=>p.previousQuantities.x='1',p=>p.settings.measurement='27',p=>p.settings.contract='other']){const p=clone(operational);mutate(p);assert.throws(()=>applyPreviousHistory(p,draft),/mudou/);}
});

test('following months transfer the approved base plus the current month without reimporting the initial history',()=>{
  const p=applyPreviousHistory(operational,preview(operational)),before=consolidated(p);p.referenceIssues=[];p.reviews={};for(const ss of p.ss)ss.approved=true;closeMeasurement(p);nextMeasurement(p,{measurement:'27',start:'2026-11-16',end:'2026-12-15'});
  assert.equal(p.historySource,'rollforward');assert.ok(D(p.settings.previousAmount).eq(before.accumulated));assert.ok(sum(p.items.map(i=>D(p.previousQuantities[i.id]).mul(i.price))).minus(p.settings.previousAmount).abs().lt('.00000001'));assert.throws(()=>preview(p),/transferido/);
});

test('the import worker returns a history preview without importing monthly movements or altering the project',async()=>{
  let response;const saved=globalThis.self;globalThis.self={postMessage:message=>response=message};
  try{await import('../client/import-worker.mjs');const before=JSON.stringify(operational);self.onmessage({data:{project:operational,buffer:general,file:'BMM GERAL 26.xlsx',hash:'worker-history',operation:'history'}});assert.equal(response.error,undefined);assert.equal(response.project,undefined);assert.ok(D(response.preview.total).toDP(2).eq('146327737.21'));assert.equal(JSON.stringify(operational),before);}
  finally{if(saved===undefined)delete globalThis.self;else globalThis.self=saved;}
});
