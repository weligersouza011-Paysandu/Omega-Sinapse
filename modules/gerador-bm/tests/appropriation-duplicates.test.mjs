import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {clone,D,busRateioIsCurrent,approveSs,closeMeasurement} from '../client/core.mjs';
import {importWorkbook} from '../client/xlsx.mjs';
import {applyAppropriationDuplicatePolicy} from '../client/appropriation-duplicates-upgrade.mjs';
import {appropriationInputSignature,appropriationIsCurrent} from '../client/appropriation-signature.mjs';
import {applyBusRateio,calculateBusRateio} from '../client/bus.mjs';
import {setManualValue} from '../client/manual.mjs';

const seed=JSON.parse(await fs.readFile(new URL('./fixtures/legacy-reference.json',import.meta.url),'utf8'));
const parent=seed.items.find(i=>i.id.startsWith('2.2.1.1')&&['20','30','50','100'].every(k=>seed.addonMap[i.id]?.[k]));
const bus=seed.items.find(i=>i.id==='2.1.1.1.1.12');
const serial=(Date.parse('2026-11-03T00:00:00Z')-Date.UTC(1899,11,30))/86400000;
const cell=(v,formula=false)=>({v:String(v),t:'n',formula});
const fresh=()=>{const p=clone(seed);p.ss=[];p.closures=[];p.imports=[];p.referenceIssues=[];delete p.busRateio;return p;};
function book(){return {sheets:{'APROPRIAÇÃO':{},CALENDARIO:{F7:cell('20'),B9:cell(serial),F9:cell('9')}},busPivotDefaults:null};}
function row(book,n,extras={}){
 const sheet=book.sheets['APROPRIAÇÃO'];
 const data={C:'PRIVATE-REGISTRATION',D:'PRIVATE PERSON',E:parent.description,AE:parent.description,AD:parent.id,AF:'MOD',F:serial,L:'SS1/26',H:'07:00',I:'17:00',J:'01:00',U:cell('.05'),...extras};
 for(const [col,value] of Object.entries(data))sheet[col+n]=typeof value==='object'?value:cell(value);
}
const imported=b=>importWorkbook(fresh(),b,'source.xlsx','duplicate-source');

test('identical lines count once in daily quantities, all four additional columns, worked hours and bus weights',()=>{
 const b=book(),values={P:2,Q:3,R:1,S:4};row(b,2,values);row(b,3,values);const p=imported(b),ss=p.ss[0],map=p.addonMap[parent.id];
 assert.equal(ss.quantities[parent.id],'.05'.replace(/^\./,'0.'));
 for(const [kind,value] of [['20','2'],['30','3'],['50','1'],['100','4']])assert.equal(ss.quantities[map[kind]],value);
 assert.equal(p.appropriation.summary.rows,2);assert.equal(p.appropriation.summary.uniqueRows,1);assert.equal(p.appropriation.summary.duplicateRows,1);assert.equal(p.appropriation.summary.worked,'9');
 assert.ok(p.appropriation.diagnostics.some(d=>d.row===3&&d.duplicateOf===2));assert.equal(calculateBusRateio(p).count.toString(),'1');
 assert.deepEqual(p.busRateio.basis.duplicates,[{row:3,duplicateOf:2}]);assert.equal(p.appropriation.records.length,2);
 const saved=JSON.stringify(p.appropriation);assert.ok(!saved.includes('PRIVATE-REGISTRATION')&&!saved.includes('PRIVATE PERSON'));
});

test('07h-17h and 17h-19h remain separate and keep one normal daily quantity plus declared overtime',()=>{
 const b=book();row(b,2,{U:cell('.05',true),R:0});row(b,3,{H:'17:00',I:'19:00',J:'00:00',U:cell('.05',true),R:2});const p=imported(b);
 assert.equal(p.ss[0].quantities[parent.id],'0.05');assert.equal(p.ss[0].quantities[p.addonMap[parent.id]['50']],'2');
 assert.equal(p.appropriation.summary.duplicateRows,0);assert.equal(p.appropriation.summary.worked,'11');assert.equal(calculateBusRateio(p).count.toString(),'2');
});

test('different people, SS or additional quantities never disappear just because the clock times match',()=>{
 const people=book();row(people,2);row(people,3,{C:'ANOTHER-PRIVATE-ID',D:'ANOTHER PRIVATE PERSON'});const p=imported(people);assert.equal(p.appropriation.summary.duplicateRows,0);assert.equal(p.ss[0].quantities[parent.id],'0.1');
 const places=book();row(places,2,{U:cell('.05',true)});row(places,3,{L:'SS2/26',U:cell('.05',true)});const q=imported(places);assert.equal(q.appropriation.summary.duplicateRows,0);assert.equal(q.ss.length,2);
 const values=book();row(values,2,{R:1,U:cell('.05',true)});row(values,3,{R:2,U:cell('.05',true)});const r=imported(values);assert.equal(r.appropriation.summary.duplicateRows,0);assert.equal(r.ss[0].quantities[r.addonMap[parent.id]['50']],'3');
});

test('rows without any person identity are retained instead of merging unknown workers',()=>{
 const b=book();row(b,2,{C:'',D:''});row(b,3,{C:'',D:''});const p=imported(b);assert.equal(p.appropriation.summary.duplicateRows,0);assert.equal(p.ss[0].quantities[parent.id],'0.1');
});

test('identical bus rows are retained as one source record and one daily proportional',()=>{
 const b=book();row(b,2);const vehicle={C:'BUS-TAG',D:'',E:bus.description,AE:bus.description,AD:bus.id,AF:'EQUIPAMENTOS',L:'RATEIO ONIBUS',U:cell('.05')};row(b,3,vehicle);row(b,4,vehicle);
 const p=imported(b),r=calculateBusRateio(p);assert.equal(r.quantity.toString(),'0.05');assert.equal(p.busRateio.basis.buses[0].records,1);assert.equal(p.busRateio.basis.buses[0].valid,1);assert.deepEqual(p.busRateio.basis.duplicates,[{row:4,duplicateOf:3}]);
});

function legacy(){
 const b=book();row(b,2,{R:1});row(b,3,{R:1});row(b,4,{C:'SECOND',D:'SECOND PERSON',L:'SS2/26'});
 row(b,5,{C:'BUS-TAG',D:'',E:bus.description,AE:bus.description,AD:bus.id,AF:'EQUIPAMENTOS',L:'RATEIO ONIBUS',U:cell('.05')});
 const p=imported(b),ss=p.ss.find(s=>s.id==='SS1/26');
 delete p.appropriation.duplicatePolicy;delete p.busRateio.basis.duplicatePolicy;delete p.busRateio.basis.duplicates;
 for(const r of p.appropriation.records){delete r.dedupGroup;delete r.sourceFunction;}
 p.appropriation.inputSignature=appropriationInputSignature(p.appropriation);
 ss.quantities[parent.id]='0.1';ss.quantities[p.addonMap[parent.id]['50']]='2';p.busRateio.basis.functions.find(f=>f.ss==='SS1/26').count=2;applyBusRateio(p);
 setManualValue(p,{ssId:ss.id,itemId:'1.1.2.2.1',mode:'quantity',value:'2'});
 setManualValue(p,{ssId:ss.id,itemId:p.addonMap[parent.id]['20'],mode:'quantity',value:'5'});
 return p;
}

test('an open legacy measurement upgrades once, preserves manual inputs and reallocates the unchanged bus gross with unique weights',()=>{
 const p=legacy(),before=clone(p),previous=calculateBusRateio(p),updated=applyAppropriationDuplicatePolicy(p),next=updated.project,ss=next.ss.find(s=>s.id==='SS1/26');
 assert.ok(updated.changed);assert.deepEqual(p,before);assert.equal(updated.duplicates.length,1);assert.equal(ss.quantities[parent.id],'0.05');assert.equal(ss.quantities[next.addonMap[parent.id]['50']],'1');
 assert.equal(ss.quantities['1.1.2.2.1'],'2');assert.equal(ss.quantities[next.addonMap[parent.id]['20']],'5');
 const busAfter=calculateBusRateio(next);assert.ok(busAfter.amount.eq(previous.amount));assert.equal(previous.count.toString(),'3');assert.equal(busAfter.count.toString(),'2');
 assert.ok(busRateioIsCurrent(next));assert.ok(appropriationIsCurrent(next));assert.deepEqual(next.settings,p.settings);assert.deepEqual(next.previousQuantities,p.previousQuantities);
 assert.equal(applyAppropriationDuplicatePolicy(next).changed,false);
});

test('recorded closures and pending rule edits are never rewritten by duplicate migration',()=>{
 const p=legacy();p.settings.historyVerified=true;p.referenceIssues=[];p.ss.forEach(s=>approveSs(p,s.id));closeMeasurement(p);const before=clone(p);
 assert.equal(applyAppropriationDuplicatePolicy(p).changed,false);assert.deepEqual(p,before);
 const pending=legacy();pending.appropriation.rules.baseDays='21';assert.equal(applyAppropriationDuplicatePolicy(pending).changed,false);
});
