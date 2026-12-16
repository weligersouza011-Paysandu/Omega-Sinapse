import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {clone,D,busInputSignature,busRateioIsCurrent,approveSs,closeMeasurement} from '../client/core.mjs';
import {isMaintenanceStatus,isExcludedAppropriationStatus,isExcludedAppropriationRecord} from '../client/appropriation-status.mjs';
import {importWorkbook} from '../client/xlsx.mjs';
import {calculateAppropriation} from '../client/appropriation.mjs';
import {calculateBusRateio,applyBusRateio} from '../client/bus.mjs';
import {applyAppropriationExclusions} from '../client/exclusion-upgrade.mjs';

const seed=JSON.parse(await fs.readFile(new URL('./fixtures/legacy-reference.json',import.meta.url),'utf8'));
const busId='2.1.1.1.1.12',manualId='1.1.2.2.1',parent=seed.items.find(i=>i.id.startsWith('2.2.1.1')&&seed.addonMap[i.id]?.['50']);
const cell=v=>({v:String(v),t:'n',formula:false}),serial=d=>(Date.parse(d+'T00:00:00Z')-Date.UTC(1899,11,30))/86400000;
function source(){const p=clone(seed);p.ss=[];p.imports=[];delete p.busRateio;return {p,book:{sheets:{'APROPRIAÇÃO':{},CALENDARIO:{F7:cell(2),B9:cell(serial('2026-11-03')),F9:cell(9),B10:cell(serial('2026-11-04')),F10:cell(9),B11:cell(serial('2026-11-07')),F11:cell(0)}}}};}
function add(x,row,{ss='SS1/26',id=parent.id,type='MOD',tag='A',date='2026-11-03'}={}){const item=seed.items.find(i=>i.id===id),s=x.book.sheets['APROPRIAÇÃO'];for(const [c,v] of Object.entries({C:tag,E:item.description,AE:item.description,AD:id,AF:type,L:ss,F:serial(date),H:'07:00',I:'17:00',J:'01:00'}))s[c+row]=cell(v);}
function imported(){const x=source();add(x,2);add(x,3,{ss:'SS2/26',tag:'B'});return importWorkbook(x.p,x.book,'test.xlsx','valid');}
function legacy(){const p=imported(),date='2026-11-03';p.ss[0].aliases.push('MANUTENÇÃO');p.ss[0].quantities[manualId]='2';p.ss[0].origins[manualId]={kind:'manual'};
 p.busRateio={basis:{version:2,source:{file:'test',hash:'test',records:4},calendar:{baseDays:'2',days:[{date,normal:true},{date:'2026-11-04',normal:true},{date:'2026-11-07',normal:false}]},functions:[{date,ss:'SS1/26',function:'A',type:'MOD',count:1},{date,ss:'SS2/26',function:'B',type:'MOD',count:1},{date,ss:'MANUTENÇÃO',function:'A',type:'MOD',count:99}],buses:[{date,ss:'RATEIO ONIBUS',tag:'BUS-1',itemId:busId,type:'EQUIPAMENTOS',quantity:'.5',valid:1,missing:0,records:1},{date:'2026-11-04',ss:'MANUTENÇÃO',tag:'BUS-1',itemId:busId,type:'EQUIPAMENTOS',quantity:'.5',valid:1,missing:0,records:1,worked:true},{date:'2026-11-07',ss:'Em manutenção',tag:'BUS-1',itemId:busId,type:'EQUIPAMENTOS',quantity:'999',manualQuantity:'999',valid:1,missing:0,records:1,worked:true}]},config:{dateMode:'all',eligibleSs:['SS1/26','SS2/26'],weightTypes:['MOD','MOI'],functions:[],poolLabels:['RATEIO ONIBUS'],baseDays:'2',vehicleChoices:{}},applied:null};return p;
}

test('maintenance labels are excluded regardless of case or accent, using only the row status',()=>{
 for(const value of ['MANUTENÇÃO','manutenção','Manutencao','Em manutenção','SS1/26 - MANUTENÇÃO','MANUT.','manutenções'])assert.equal(isMaintenanceStatus(value),true,value);
 for(const value of ['SS1/26','RATEIO ONIBUS','MANUTENCAOX'])assert.equal(isMaintenanceStatus(value),false,value);
 assert.equal(isExcludedAppropriationStatus('DEMOB'),true);
 assert.equal(isExcludedAppropriationRecord({sourceSs:'SS1/26',ssId:'SS1/26',description:'Supervisor de manutenção/obras'}),false);
});
test('new imports omit maintenance people and equipment before SS aliases, field validation, addons and weights; manual contractual items remain',()=>{
 const x=source();x.p.ss=[{id:'SS1/26',name:'Obra',aliases:['SS1/26','MANUTENÇÃO'],included:true,revision:1,approved:false,quantities:{[manualId]:'2'},origins:{[manualId]:{kind:'manual'}},sourcePrices:{}}];add(x,2);add(x,3,{ss:'MANUTENÇÃO',tag:'B'});add(x,4,{ss:'Manutencao',id:busId,type:'EQUIPAMENTOS',tag:'BUS-1'});x.book.sheets['APROPRIAÇÃO'].H3=cell('invalid');x.book.sheets['APROPRIAÇÃO'].R3=cell(999);
 const p=importWorkbook(x.p,x.book,'maintenance.xlsx','maintenance');assert.equal(p.appropriation.records.length,1);assert.equal(p.appropriation.summary.calculated,1);assert.equal(p.appropriation.summary.hours['50'],'0');assert.deepEqual(p.appropriation.diagnostics.filter(d=>d.severity==='blocking'),[]);assert.equal(p.ss[0].quantities[manualId],'2');assert.equal(p.ss[0].quantities[parent.id],'0.5');assert.equal(p.busRateio.basis.buses.length,0);assert.equal(p.busRateio.basis.functions.length,1);
});
test('saved maintenance records never produce daily quantities, overtime, comparison values or daily split weights',()=>{
 const p=imported(),r=clone(p.appropriation.records[0]);r.row=900;r.sourceSs='SS1/26 - manutenção';r.fields.U=cell(999);r.fields.R=cell(999);p.appropriation.records.push(r);const clean=calculateAppropriation(imported()),result=calculateAppropriation(p);assert.deepEqual(result.totals,clean.totals);for(const k of ['amount','sourceAmount','worked','proportional'])assert.equal(result.summary[k],clean.summary[k]);assert.deepEqual(result.summary.hours,clean.summary.hours);
});
test('maintenance bus days never count even with a forced pool/direct tag, or explicit weekend quantities; weights omit maintenance aliases',()=>{
 for(const mode of ['source','pool','direct']){const p=legacy();p.busRateio.config.vehicleChoices={'BUS-1':{mode,ssId:mode==='direct'?'SS1/26':''}};const result=calculateBusRateio(p);assert.deepEqual(result.errors,[]);assert.equal(result.quantity.toString(),'0.5');assert.equal(result.count.toString(),'2');assert.equal(result.proportional.records.length,1);assert.equal(result.proportional.vehicles[0].extraDays,0);if(mode!=='direct')assert.equal(result.rows[0].allocated.toString(),'0.25');}
});
test('a maintenance-only reimport zeroes old automatic quantities and buses but preserves manual maintenance items',()=>{
 const p=legacy();applyBusRateio(p);const x=source();add(x,2,{ss:'MANUTENÇÃO'});add(x,3,{ss:'Manutenção',id:busId,type:'EQUIPAMENTOS'});const next=importWorkbook(p,x.book,'only-maintenance.xlsx','only-maintenance');assert.equal(next.appropriation.records.length,0);assert.equal(next.ss[0].quantities[parent.id],'0');assert.equal(next.ss[0].quantities[manualId],'2');assert.equal(calculateBusRateio(next).quantity.toString(),'0');assert.ok(busRateioIsCurrent(next));
});
test('saved open data removes maintenance and recalculates applied buses once, preserving manual quantities and vehicle selection',()=>{
 const p=legacy();p.busRateio.config.vehicleChoices={'BUS-1':{mode:'pool',ssId:''}};
 // An allocation saved by the old engine includes the maintenance day.
 for(const ss of p.ss)ss.quantities[busId]='0.5';p.busRateio.applied={signature:busInputSignature(p),allocations:Object.fromEntries(p.ss.map(s=>[s.id,{[busId]:'0.5'}]))};
 const before=JSON.stringify(p),result=applyAppropriationExclusions(p);assert.equal(result.changed,true);assert.equal(result.busApplied,true);assert.equal(result.stats.busRows,2);assert.equal(result.stats.functionRows,99);assert.equal(result.project.ss[0].quantities[busId],'0.25');assert.equal(result.project.ss[0].quantities[manualId],'2');assert.deepEqual(result.project.busRateio.config,p.busRateio.config);for(const key of ['settings','items','previousQuantities','templateRefs','measurementAdjustments'])assert.deepEqual(result.project[key],p[key]);assert.ok(busRateioIsCurrent(result.project));assert.equal(applyAppropriationExclusions(result.project).changed,false);assert.equal(JSON.stringify(p),before);
});
test('unchanged applied values refresh signatures without changing SS revisions, and closed measurements remain untouched',()=>{
 const p=legacy();applyBusRateio(p);const revisions=p.ss.map(s=>s.revision),result=applyAppropriationExclusions(p);assert.equal(result.busSignatureRefreshed,true);assert.deepEqual(result.project.ss.map(s=>s.revision),revisions);assert.ok(busRateioIsCurrent(result.project));
 p.settings.historyVerified=true;p.referenceIssues=[];p.ss.forEach(s=>approveSs(p,s.id));closeMeasurement(p);const before=JSON.stringify(p);assert.equal(applyAppropriationExclusions(p).closed,true);assert.equal(JSON.stringify(p),before);
});
