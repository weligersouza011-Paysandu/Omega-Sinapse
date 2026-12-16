import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {clone,D,consolidated,approveSs,closeMeasurement,activeClosure,nextMeasurement,validateProject,busRateioIsCurrent} from '../client/core.mjs';
import {readWorkbook,importWorkbook} from '../client/xlsx.mjs';
import {applyAppropriationCalculation} from '../client/appropriation.mjs';
import {appropriationIsCurrent} from '../client/appropriation-signature.mjs';
import {createHistoricalAdjustment,addHistoricalAdjustment} from '../client/measurement-adjustments.mjs';
import {setManualValue,resumeAutomaticValue} from '../client/manual.mjs';
import {createMeasurementProject} from '../client/measurements.mjs';
import {exportFromTemplate} from '../client/template-export.mjs';

const seed=JSON.parse(await fs.readFile(new URL('./fixtures/legacy-reference.json',import.meta.url),'utf8'));
const parent=seed.items.find(i=>i.id.startsWith('2.2.1.1')&&seed.addonMap[i.id]?.['50']);
const cell=v=>({v:String(v),t:'n',formula:false});
const serial=date=>(Date.parse(date+'T00:00:00Z')-Date.UTC(1899,11,30))/86400000;
function book(date='2026-11-03'){
 const sheet={};
 for(const [n,ss] of [[2,'998'],[3,'SS2/26']])for(const [col,value] of Object.entries({C:'PERSON-'+n,E:parent.description,AE:parent.description,AD:parent.id,AF:'MOD',F:serial(date),L:ss,H:'07:00',I:'17:00',J:'01:00',R:'2'}))sheet[col+n]=cell(value);
 return {sheets:{'APROPRIAÇÃO':sheet,CALENDARIO:{F7:cell('20'),B9:cell(serial(date)),F9:cell('9')}},busPivotDefaults:null};
}
function project(){const p=clone(seed);p.id='historical-test-25';p.settings.measurement='25';p.ss=[];p.closures=[];p.imports=[];p.referenceIssues=[];delete p.busRateio;return importWorkbook(p,book(),'source.xlsx','original-source');}
function adjustment(p){return createHistoricalAdjustment(p,{id:'historical-25-998',ssId:'998',reason:'Parcela histórica aprovada',source:{file:'BMM GERAL 26.xlsx',hash:'a'.repeat(64),sheet:'SSs ATIVAS NO PERIODO'},entries:[{itemId:parent.id,quantity:'-.01',sourceCell:'G1'},{itemId:p.addonMap[parent.id]['50'],quantity:'-.5',sourceCell:'G2'}]});}
function adjusted(){const p=project();addHistoricalAdjustment(p,adjustment(p));applyAppropriationCalculation(p);return p;}

test('a scoped historical reduction applies once after automatic calculation and preserves manual values and other SS quantities',()=>{
 const p=project(),ss=p.ss.find(s=>s.id==='998'),other=clone(p.ss.find(s=>s.id==='SS2/26'));
 setManualValue(p,{ssId:'998',itemId:'1.1.2.2.1',mode:'quantity',value:'2'});const original=clone(ss.origins['1.1.2.2.1']),bus=clone(p.busRateio);
 const a=adjustment(p);assert.equal(addHistoricalAdjustment(p,a),true);assert.ok(!appropriationIsCurrent(p));applyAppropriationCalculation(p);
 assert.equal(ss.quantities[parent.id],'0.04');assert.equal(ss.quantities[p.addonMap[parent.id]['50']],'1.5');assert.equal(ss.quantities['1.1.2.2.1'],'2');assert.deepEqual(ss.origins['1.1.2.2.1'],original);
 assert.equal(ss.origins[parent.id].kind,'measurement-adjustment');assert.equal(p.appropriation.baseTotals['998'][parent.id],'0.05');
 assert.deepEqual(p.ss.find(s=>s.id==='SS2/26').quantities,other.quantities);assert.deepEqual(p.busRateio,bus);assert.ok(busRateioIsCurrent(p));assert.ok(appropriationIsCurrent(p));
 const total=consolidated(p).total;assert.equal(addHistoricalAdjustment(p,adjustment(p)),false);applyAppropriationCalculation(p);assert.ok(consolidated(p).total.eq(total));
});

test('reimporting the same monthly appropriation retains the reduction without accumulating it',()=>{
 const p=adjusted(),total=consolidated(p).total,next=importWorkbook(p,book(),'revision.xlsx','same-month-revision');
 assert.equal(next.measurementAdjustments.length,1);assert.equal(next.ss.find(s=>s.id==='998').quantities[parent.id],'0.04');assert.ok(consolidated(next).total.eq(total));assert.ok(appropriationIsCurrent(next));
 const updated=book();updated.sheets['APROPRIAÇÃO'].L4=cell('998');for(const col of ['E','AE','AD','AF','F','H','I','J','R'])updated.sheets['APROPRIAÇÃO'][col+'4']=clone(updated.sheets['APROPRIAÇÃO'][col+'2']);updated.sheets['APROPRIAÇÃO'].C4=cell('ANOTHER');
 const more=importWorkbook(next,updated,'revision2.xlsx','new-work-same-month');assert.equal(more.ss.find(s=>s.id==='998').quantities[parent.id],'0.09');
});

test('changing workspace, contract, measurement or period prevents the historical reduction from applying',()=>{
 for(const change of [p=>p.id='other-workspace',p=>p.settings.contract='other-contract',p=>p.settings.measurement='26',p=>p.settings.start='2026-10-17',p=>p.settings.end='2026-11-16']){
   const p=adjusted();change(p);assert.ok(!appropriationIsCurrent(p));applyAppropriationCalculation(p);assert.equal(p.ss.find(s=>s.id==='998').quantities[parent.id],'0.05');assert.ok(appropriationIsCurrent(p));
 }
});

test('creating another measurement never copies the adjustment and advancing a closure carries only the net approved history once',async()=>{
 const p=adjusted(),independent=await createMeasurementProject(p,{measurement:'26',start:'2026-11-16',end:'2026-12-15'});assert.equal(independent.measurementAdjustments,undefined);
 p.settings.historyVerified=true;p.referenceIssues=[];p.ss.forEach(s=>approveSs(p,s.id));const closure=closeMeasurement(p),snapshot=clone(closure.snapshot),total=consolidated(p),previous=D(p.previousQuantities[parent.id]);
 nextMeasurement(p,{measurement:'26',start:'2026-11-16',end:'2026-12-15'});
 assert.equal(p.measurementAdjustments,undefined);assert.ok(D(p.previousQuantities[parent.id]).eq(previous.plus(total.quantities[parent.id])));assert.deepEqual(closure.snapshot,snapshot);assert.equal(closure.snapshot.measurementAdjustments[0].scope.measurement,'25');
 const next=importWorkbook(p,book('2026-11-16'),'next-month.xlsx','next-month');assert.equal(next.ss.find(s=>s.id==='998').quantities[parent.id],'0.05');assert.equal(next.measurementAdjustments,undefined);
});

test('editing ledger data invalidates an existing closure and unchanged backups retain their adjustment signature',()=>{
 const p=adjusted();p.settings.historyVerified=true;p.referenceIssues=[];p.ss.forEach(s=>approveSs(p,s.id));closeMeasurement(p);assert.ok(activeClosure(p));
 const copy=validateProject(clone(p));assert.ok(appropriationIsCurrent(copy));assert.ok(activeClosure(copy));copy.measurementAdjustments[0].entries[0].quantity='-.02';assert.ok(!activeClosure(copy));assert.ok(!appropriationIsCurrent(copy));
});

test('a manual override stays explicit and resuming automatic calculation restores the historically adjusted quantity',()=>{
 const p=adjusted(),ss=p.ss.find(s=>s.id==='998');setManualValue(p,{ssId:'998',itemId:parent.id,mode:'quantity',value:'0.3'});applyAppropriationCalculation(p);assert.equal(ss.quantities[parent.id],'0.3');
 resumeAutomaticValue(p,'998',parent.id);assert.equal(ss.quantities[parent.id],'0.04');assert.equal(ss.origins[parent.id].kind,'measurement-adjustment');
});

test('invalid historical entries and reductions larger than the calculation cannot create partial negative charges',()=>{
 const p=project(),before=clone(p.ss),a=adjustment(p);a.entries[0].quantity='-1';addHistoricalAdjustment(p,a);assert.throws(()=>applyAppropriationCalculation(p),/supera a quantidade/);assert.deepEqual(p.ss,before);
 const q=project();assert.throws(()=>createHistoricalAdjustment(q,{id:'bad',ssId:'998',reason:'test',source:{},entries:[{itemId:'2.1.1.1.1.20',quantity:'-.1'}]}),/inválido/);
 const wrong=adjustment(q);wrong.scope.measurement='26';assert.throws(()=>addHistoricalAdjustment(q,wrong),/outra medição/);
});

test('the contractual individual export uses the adjusted quantities without changing its sheet structure',async()=>{
 const p=adjusted(),template=await fs.readFile(new URL('../test-fixtures/BMM 26 998.xlsx',import.meta.url)),output=exportFromTemplate(p,template,{ssId:'998'}),book=readWorkbook(output.bytes);
 assert.ok(!book.names.some(n=>['TAB-DIN-HH','DINÂMICA'].includes(n)));assert.equal(book.names.length,16);
 assert.ok(D(book.sheets['BMM GERAL'].Y1009.v).minus(output.manifest.amount).abs().lt('.000001'));
});
