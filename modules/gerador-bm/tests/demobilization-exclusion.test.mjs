import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {D,clone,consolidated,busRateioIsCurrent,busInputSignature,approveSs,closeMeasurement} from '../client/core.mjs';
import {isDemobilizationStatus} from '../client/appropriation-status.mjs';
import {readWorkbook,importWorkbook} from '../client/xlsx.mjs';
import {calculateAppropriation} from '../client/appropriation.mjs';
import {calculateBusRateio,applyBusRateio} from '../client/bus.mjs';
import {applyDemobilizationExclusions} from '../client/exclusion-upgrade.mjs';
const seed=JSON.parse(await fs.readFile(new URL('./fixtures/legacy-reference.json',import.meta.url),'utf8')),busId='2.1.1.1.1.12',parent=seed.items.find(i=>i.id.startsWith('2.2.1.1')&&seed.addonMap[i.id]?.['50']);
const cell=v=>({v:String(v),t:'n',formula:false}),serial=d=>(Date.parse(d+'T00:00:00Z')-Date.UTC(1899,11,30))/86400000;
function workbook(){const p=clone(seed);p.ss=[];p.imports=[];delete p.busRateio;const sheet={},cal={F7:cell('2'),B9:cell(serial('2026-11-03')),F9:cell('9'),B10:cell(serial('2026-11-04')),F10:cell('9')};return {p,book:{sheets:{'APROPRIAÇÃO':sheet,CALENDARIO:cal}},sheet};}
function add(sheet,row,{ss='SS1/26',id=parent.id,type='MOD',tag='A',date='2026-11-03'}={}){const i=seed.items.find(i=>i.id===id);for(const [col,value] of Object.entries({C:tag,E:i?.description||'invalid',AE:i?.description||'invalid',AD:id,AF:type,L:ss,F:serial(date),H:'07:00',I:'18:00',J:'01:00'}))sheet[col+row]=cell(value);}
function imported(){const x=workbook();add(x.sheet,2);add(x.sheet,3,{ss:'SS2/26',tag:'B'});return importWorkbook(x.p,x.book,'test.xlsx','valid');}
function mixed(){const p=imported(),date='2026-11-03';p.ss[0].aliases.push('DEMOB');p.busRateio={basis:{version:2,source:{file:'test',hash:'test',records:5},calendar:{baseDays:'2',days:[{date,normal:true},{date:'2026-11-04',normal:true}]},functions:[{date,ss:'SS1/26',function:'A',type:'MOD',count:1},{date,ss:'SS2/26',function:'B',type:'MOD',count:1},{date,ss:'DEMOB',function:'A',type:'MOD',count:99}],buses:[{date,ss:'RATEIO ONIBUS',tag:'BUS-1',itemId:busId,type:'EQUIPAMENTOS',quantity:'.5',valid:1,missing:0,records:1},{date:'2026-11-04',ss:'Desmobilizado',tag:'BUS-1',itemId:busId,type:'EQUIPAMENTOS',quantity:'.5',valid:1,missing:0,records:1},{date:'',ss:'DEMOB',tag:'',itemId:'invalid',type:'EQUIPAMENTOS',quantity:'999',valid:1,missing:0,records:1}]},config:{dateMode:'all',eligibleSs:['SS1/26','SS2/26'],weightTypes:['MOD','MOI'],functions:[],poolLabels:['RATEIO ONIBUS'],baseDays:'2',vehicleChoices:{}},applied:null};return p;}

test('status spellings and abbreviations are ignored without confusing mobilization or normal SS codes',()=>{
 for(const value of ['desmobilização','DESMOBILIZADO','Desmobilizada','DEMOB','demob.','Desmob. parcial','SS006/26 - DESMOBILIZADOS','Demobilização','DESM','desmobilisado'])assert.equal(isDemobilizationStatus(value),true,value);
 for(const value of ['Mobilização','MOB','DEMONSTRAÇÃO','SS006/26','RATEIO ONIBUS','998 - MATURIDADE'])assert.equal(isDemobilizationStatus(value),false,value);
});
test('new imports omit excluded people and equipment even if an SS alias would match, and preserve contractual manual demobilizations',()=>{
 const x=workbook();x.p.ss=[{id:'SS1/26',name:'Obra',aliases:['SS1/26','DEMOB'],included:true,revision:1,approved:false,quantities:{'1.1.3.1.1.3':'2'},origins:{'1.1.3.1.1.3':{kind:'manual'}},sourcePrices:{}}];add(x.sheet,2);add(x.sheet,3,{ss:'DEMOB',date:'2026-11-04'});add(x.sheet,4,{ss:'Desmobilização',id:busId,type:'EQUIPAMENTOS',tag:'BUS-X',date:'2026-11-04'});x.sheet.H3=cell('invalid');
 const p=importWorkbook(x.p,x.book,'source.xlsx','source');assert.equal(p.appropriation.records.length,1);assert.equal(p.appropriation.summary.calculated,1);assert.equal(p.appropriation.diagnostics.filter(d=>d.severity==='blocking').length,0);assert.equal(p.ss[0].quantities[parent.id],'.5'.replace(/^\./,'0.'));assert.equal(p.ss[0].quantities['1.1.3.1.1.3'],'2');assert.equal(p.busRateio.basis.buses.length,0);assert.equal(p.busRateio.basis.functions.some(r=>isDemobilizationStatus(r.ss)),false);
});
test('existing records marked as demobilization cannot produce normal hours, overtime, source values or daily split weights',()=>{
 const p=imported(),r=clone(p.appropriation.records[0]);r.row=900;r.sourceSs='SS1/26 - DESMOBILIZADO';r.fields.U=cell('999');r.fields.R=cell('999');p.appropriation.records.push(r);const clean=imported(),a=calculateAppropriation(p),b=calculateAppropriation(clean);assert.deepEqual(a.totals,b.totals);assert.equal(a.summary.sourceAmount,b.summary.sourceAmount);assert.equal(a.summary.worked,b.summary.worked);assert.deepEqual(a.summary.hours,b.summary.hours);
});
test('excluded bus days and people never enter proportional or weights, including when a tag is forced to pool or direct',()=>{
 for(const mode of ['source','pool','direct']){const p=mixed();p.busRateio.config.vehicleChoices={'BUS-1':{mode,ssId:mode==='direct'?'SS1/26':''}};const r=calculateBusRateio(p);assert.deepEqual(r.errors,[]);assert.equal(r.quantity.toString(),'0.5');assert.equal(r.count.toString(),'2');assert.equal(r.proportional.vehicles.length,1);assert.equal(r.proportional.vehicles[0].days,1);assert.equal(r.proportional.records.length,1);if(mode!=='direct'){assert.equal(r.rows[0].allocated.toString(),'0.25');assert.equal(r.rows[1].allocated.toString(),'0.25');}}
});
test('an entirely demobilized source imports as zero and clears past automatic movement while retaining manual quantities',()=>{
 const p=imported();p.ss[0].quantities['1.1.3.1.1.3']='2';p.ss[0].origins['1.1.3.1.1.3']={kind:'manual'};const x=workbook();add(x.sheet,2,{ss:'DESMOBILIZADO'});add(x.sheet,3,{ss:'DEMOB',id:busId,type:'EQUIPAMENTOS'});const next=importWorkbook(p,x.book,'demob-only.xlsx','demob-only');assert.equal(next.appropriation.records.length,0);assert.equal(next.ss[0].quantities[parent.id],'0');assert.equal(next.ss[0].quantities['1.1.3.1.1.3'],'2');assert.equal(calculateBusRateio(next).quantity.toString(),'0');assert.ok(busRateioIsCurrent(next));
});
test('upgrading saved open data removes old statuses and applies a previously blocked bus calculation exactly once',()=>{
 const p=mixed(),before=JSON.stringify(p);p.ss[0].quantities['1.1.3.1.1.3']='2';p.ss[0].origins['1.1.3.1.1.3']={kind:'manual'};const result=applyDemobilizationExclusions(p);assert.equal(result.changed,true);assert.equal(result.stats.busRows,2);assert.equal(result.stats.functionRows,99);assert.equal(result.project.ss[0].quantities['1.1.3.1.1.3'],'2');assert.ok(busRateioIsCurrent(result.project));assert.equal(result.project.ss[0].quantities[busId],'0.25');assert.deepEqual(result.project.items,p.items);assert.deepEqual(result.project.previousQuantities,p.previousQuantities);assert.deepEqual(result.project.settings,p.settings);assert.equal(applyDemobilizationExclusions(result.project).changed,false);assert.equal(p.busRateio.applied,null);
});
test('unchanged bus values get their signature refreshed without touching SS revisions; closed revisions stay untouched',()=>{
 const p=mixed();applyBusRateio(p);p.busRateio.applied.signature=busInputSignature(p);const revisions=p.ss.map(s=>s.revision),result=applyDemobilizationExclusions(p);assert.equal(result.busSignatureRefreshed,true);assert.deepEqual(result.project.ss.map(s=>s.revision),revisions);assert.ok(busRateioIsCurrent(result.project));
 p.settings.historyVerified=true;p.referenceIssues=[];p.ss.forEach(s=>approveSs(p,s.id));closeMeasurement(p);const before=JSON.stringify(p),closed=applyDemobilizationExclusions(p);assert.equal(closed.closed,true);assert.equal(closed.changed,false);assert.equal(JSON.stringify(p),before);
});
