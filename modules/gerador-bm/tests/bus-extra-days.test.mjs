import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {clone,D,busInputSignature,busRateioIsCurrent} from '../client/core.mjs';
import {busWorkEvidence} from '../client/bus-work.mjs';
import {calculateBusRateio,buildBusBasis} from '../client/bus.mjs';
import {applyNonWorkingBusDays} from '../client/bus-extra-days-upgrade.mjs';
const seed=JSON.parse(await fs.readFile(new URL('./fixtures/legacy-reference.json',import.meta.url),'utf8')),id='2.1.1.1.1.12';
function project(){
 const p=clone(seed);p.closures=[];delete p.appropriation;p.items.find(i=>i.id===id).price='100';p.ss=['SS1','SS2'].map(id=>({id,name:id,aliases:[id],included:true,approved:false,revision:1,quantities:{},origins:{},sourcePrices:{}}));
 const row=(date,ss)=>({date,ss,tag:'BUS',itemId:id,type:'EQUIPAMENTOS',quantity:'0',valid:1,missing:0,records:1,worked:true});
 p.busRateio={basis:{version:2,source:{file:'test',hash:'test',records:4},calendar:{baseDays:'10',days:[{date:'2026-10-09',normal:true},{date:'2026-10-10',normal:false},{date:'2026-10-11',normal:false},{date:'2026-10-12',normal:false}]},functions:['SS1','SS2'].map(ss=>({date:'2026-10-09',ss,function:'Role',type:'MOD',count:1})),buses:[row('2026-10-09','RATEIO ONIBUS'),row('2026-10-10','SS1'),row('2026-10-11','SS2'),row('2026-10-12','SS1')]},config:{dateMode:'all',eligibleSs:['SS1','SS2'],weightTypes:['MOD','MOI'],functions:[],poolLabels:['RATEIO ONIBUS'],baseDays:'10',vehicleChoices:{BUS:{mode:'pool',ssId:''}}},applied:null};return p;
}
const cell=(v,formula=false)=>({v:String(v),formula,t:'n'});
test('worked Saturdays, Sundays and holidays are entirely direct to each source SS, without altering the shared pool or weights',()=>{
 const p=project(),r=calculateBusRateio(p);assert.deepEqual(r.errors,[]);assert.equal(r.pool.toString(),'0.1');assert.equal(r.direct.toString(),'0.3');assert.equal(r.quantity.toString(),'0.4');assert.equal(r.count.toString(),'2');assert.equal(r.rows[0].direct.toString(),'0.2');assert.equal(r.rows[1].direct.toString(),'0.1');assert.equal(r.rows[0].allocated.toString(),'0.05');assert.equal(r.proportional.extraDays,3);assert.ok(r.proportional.records.filter(d=>d.directExtra).every(d=>d.ss!=='RATEIO ONIBUS'));
});
test('a whole-tag direct selection never redirects an extra day away from its actual source SS',()=>{
 const p=project();p.busRateio.config.vehicleChoices.BUS={mode:'direct',ssId:'SS2'};const r=calculateBusRateio(p);assert.deepEqual(r.errors,[]);assert.equal(r.pool.toString(),'0');assert.equal(r.rows[0].direct.toString(),'0.2');assert.equal(r.rows[1].direct.toString(),'0.2');
});
test('forced extra-day direct billing takes priority even if an SS code is also configured as a shared label',()=>{
 const p=project();p.busRateio.config.poolLabels=['SS1','RATEIO ONIBUS'];const r=calculateBusRateio(p);assert.deepEqual(r.errors,[]);assert.equal(r.pool.toString(),'0.1');assert.equal(r.direct.toString(),'0.3');assert.equal(r.proportional.vehicles[0].pool.toString(),'0.1');assert.equal(r.rows[0].direct.toString(),'0.2');
});
test('unworked days and explicit zero quantities stay zero; duplicate rows never duplicate an extra daily charge',()=>{
 const p=project();p.busRateio.basis.buses[1].worked=false;p.busRateio.basis.buses[2].manualQuantity='0';p.busRateio.basis.buses.push({...clone(p.busRateio.basis.buses[3]),manualQuantity:'0.04'});p.busRateio.basis.buses[3].manualQuantity='0.04';const r=calculateBusRateio(p);assert.deepEqual(r.errors,[]);assert.equal(r.quantity.toString(),'0.14');assert.equal(r.direct.toString(),'0.04');assert.equal(r.proportional.extraDays,1);assert.ok(r.warnings.some(s=>s.includes('única vez')));
});
test('ambiguous or missing extra-day SS blocks allocation instead of distributing the charge by weights',()=>{
 const p=project();p.busRateio.basis.buses[1].ss='RATEIO ONIBUS';assert.ok(calculateBusRateio(p).errors.some(e=>e.includes('única SS de origem')));const other=project();other.busRateio.basis.buses.push({...clone(other.busRateio.basis.buses[1]),ss:'SS2'});assert.ok(calculateBusRateio(other).errors.some(e=>e.includes('única SS de origem')));
});
test('weekends remain direct even if the calendar contains ordinary hours; demobilized extra rows remain excluded',()=>{
 const p=project();p.busRateio.basis.calendar.days[1].normal=true;p.busRateio.basis.buses[2].ss='DESMOBILIZADO';const r=calculateBusRateio(p);assert.deepEqual(r.errors,[]);assert.equal(r.pool.toString(),'0.1');assert.equal(r.direct.toString(),'0.2');assert.equal(r.quantity.toString(),'0.3');
});
test('actual work is derived from input hours or explicit quantities, never a saved worked-hours formula alone',()=>{
 assert.deepEqual(busWorkEvidence({H:cell('07:00'),I:cell('16:00'),J:cell('01:00'),T:cell('0',true),U:cell('0',true)}),{worked:true,manualQuantity:null});assert.equal(busWorkEvidence({T:cell('8',true),U:cell('999',true)}).worked,null);assert.equal(busWorkEvidence({U:cell('.1')}).worked,true);assert.equal(busWorkEvidence({H:cell('07:00'),I:cell('16:00'),J:cell('01:00'),T:cell('0')}).worked,false);
 const p=project();p.busRateio.basis.buses[1].worked=undefined;p.busRateio.basis.buses[1].quantity='999';p.busRateio.basis.buses[1].valid=0;const r=calculateBusRateio(p);assert.equal(r.direct.toString(),'0.2');
 assert.equal(busWorkEvidence({H:cell('07:00'),I:cell('16:00')}).worked,true);const invalid=project();invalid.busRateio.basis.buses[1].manualQuantity='-.1';assert.ok(calculateBusRateio(invalid).errors.some(e=>e.includes('manual negativo')));
});
test('new bus bases save evidence for nonworking days without employee identifiers or cached formula results',()=>{
 const serial=(Date.parse('2026-10-10T00:00:00Z')-Date.UTC(1899,11,30))/86400000,s={C2:cell('BUS'),E2:cell('Ônibus'),AE2:cell('Ônibus'),AD2:cell(id),AF2:cell('EQUIPAMENTOS'),L2:cell('SS1'),F2:cell(serial),H2:cell('07:00'),I2:cell('16:00'),J2:cell('01:00'),T2:cell('0',true),U2:cell('0',true)};
 const b=buildBusBasis(s,{file:'test'},null,{F7:cell('10'),B9:cell(serial),F9:cell('0')});assert.equal(b.buses[0].worked,true);assert.equal(b.buses[0].manualQuantity,undefined);
});
test('already imported unique source inputs recover an extra day, without requiring a new upload',()=>{
 const p=project(),extra=p.busRateio.basis.buses[1];delete extra.worked;p.appropriation={records:[{date:extra.date,itemId:id,ssId:'SS1',fields:{H:cell('07:00'),I:cell('16:00'),J:cell('01:00'),U:cell('0',true),T:cell('8',true)}}]};const r=calculateBusRateio(p);assert.equal(r.quantity.toString(),'0.4');assert.equal(r.proportional.extraDays,3);
});
test('the upgrade applies extras to an open saved measurement once and preserves fixed inputs and its previous balance',()=>{
 const p=project();for(const ss of p.ss)ss.quantities[id]='0.05';p.ss[0].quantities['1.1.3.1.1.3']='2';p.ss[0].origins['1.1.3.1.1.3']={kind:'manual'};p.busRateio.applied={at:new Date().toISOString(),signature:busInputSignature(p),allocations:Object.fromEntries(p.ss.map(s=>[s.id,{[id]:'0.05'}]))};const old=JSON.stringify(p),r=applyNonWorkingBusDays(p);assert.equal(r.changed,true);assert.equal(r.days.length,3);assert.equal(JSON.stringify(p),old);assert.equal(r.project.ss[0].quantities['1.1.3.1.1.3'],'2');assert.deepEqual(r.project.previousQuantities,p.previousQuantities);assert.deepEqual(r.project.settings,p.settings);assert.ok(busRateioIsCurrent(r.project));assert.equal(r.project.ss[0].quantities[id],'0.25');assert.equal(applyNonWorkingBusDays(r.project).changed,false);
});
