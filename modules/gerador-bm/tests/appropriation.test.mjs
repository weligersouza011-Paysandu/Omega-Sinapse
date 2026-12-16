import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {D,clone,busRateioIsCurrent,issues,validateProject,ssTotal,approveSs,closeMeasurement} from '../client/core.mjs';
import {importWorkbook,readWorkbook,parseSheet} from '../client/xlsx.mjs';
import {calculateAppropriation,applyAppropriationCalculation,isAutomaticItem} from '../client/appropriation.mjs';
import {setManualValue,resumeAutomaticValue,manualRows} from '../client/manual.mjs';
import {exportFromTemplate} from '../client/template-export.mjs';
import {unzipSync,strFromU8} from '../client/vendor/fflate.mjs';
import {applyAppropriationAddonPriority} from '../client/appropriation-addons-upgrade.mjs';
import {appropriationInputSignature,appropriationIsCurrent} from '../client/appropriation-signature.mjs';
const seed=JSON.parse(await fs.readFile(new URL('./fixtures/legacy-reference.json',import.meta.url),'utf8'));
const parent=seed.items.find(i=>i.id.startsWith('2.2.1.1')&&['20','30','50','100'].every(k=>seed.addonMap[i.id]?.[k]));
const cell=(v,formula=false)=>({v:String(v),t:'n',formula});
const serial=d=>(Date.parse(d+'T00:00:00Z')-Date.UTC(1899,11,30))/86400000;
function row(sheet,n,{ss='SS999/26',date='2026-11-03',start='07:00',end='18:00',interval='01:00',employee='PRIVATE-ID',...extras}={}){
  const fields={C:employee,D:'PRIVATE PERSON NAME',E:parent.description,F:serial(date),H:start,I:end,J:interval,L:ss,AD:parent.id,AF:'MOD',...extras};
  for(const [col,v] of Object.entries(fields))sheet[col+n]=typeof v==='object'?v:cell(v);
}
function book(){return {sheets:{'APROPRIAÇÃO':{},CALENDARIO:{F7:cell('20'),B9:cell(serial('2026-11-03')),F9:cell('9'),B10:cell(serial('2026-11-07')),F10:cell('0'),B11:cell(serial('2026-11-08')),F11:cell('0')}},busPivotDefaults:null};}
function fresh(){const p=clone(seed);p.ss=[];delete p.busRateio;p.imports=[];p.referenceIssues=[];return p;}

test('one appropriation computes proportions without saved U/T formula results and preserves R overtime',()=>{
  const b=book();row(b.sheets['APROPRIAÇÃO'],2,{U:cell('999',true),R:cell('1',true),T:cell('999',true)});
  const p=importWorkbook(fresh(),b,'only-appropriation.xlsx','clock-inputs');const ss=p.ss[0];assert.equal(ss.id,'SS999/26');assert.equal(ss.quantities[parent.id],'0.05');assert.equal(ss.quantities[p.addonMap[parent.id]['50']],'1');assert.ok(busRateioIsCurrent(p));assert.equal(p.appropriation.diagnostics.filter(d=>d.severity==='blocking').length,0);
  const saved=JSON.stringify(p.appropriation);assert.ok(!saved.includes('PRIVATE PERSON NAME')&&!saved.includes('PRIVATE-ID'));assert.ok(validateProject(clone(p)));
  assert.throws(()=>importWorkbook(p,b,'same.xlsx','clock-inputs'),/já foi importado/);
});

test('night and weekend journeys keep the additional quantities declared in the source',()=>{
  const b=book();row(b.sheets['APROPRIAÇÃO'],2,{date:'2026-11-07',start:'18:00',end:'04:00',P:cell('6'),Q:cell('4'),R:cell('9')});row(b.sheets['APROPRIAÇÃO'],3,{date:'2026-11-08',end:'16:00',employee:'another',S:cell('8')});
  const p=importWorkbook(fresh(),b,'shifts.xlsx','shifts'),q=p.ss[0].quantities,map=p.addonMap[parent.id];assert.equal(q[map['20']],'6');assert.equal(q[map['30']],'4');assert.equal(q[map['50']],'9');assert.equal(q[map['100']],'8');assert.equal(q[parent.id],undefined);
});

test('anonymous person/day splits prevent duplicate daily proportion across SS',()=>{
  const b=book();row(b.sheets['APROPRIAÇÃO'],2,{end:'12:00',interval:'00:00'});row(b.sheets['APROPRIAÇÃO'],3,{ss:'SS9988/26',start:'13:00',end:'17:00',interval:'00:00'});
  const p=importWorkbook(fresh(),b,'split.xlsx','split'),total=p.ss.reduce((s,ss)=>s.plus(ss.quantities[parent.id]||0),D(0));assert.ok(total.eq('.05'));assert.equal(p.ss.length,2);
});

test('manual values are easy monetary inputs, retain QQP prices, survive revisions and can resume automatic calculation',()=>{
  const b=book();row(b.sheets['APROPRIAÇÃO'],2);let p=importWorkbook(fresh(),b,'first.xlsx','first'),ss=p.ss[0],fixed=seed.items.find(i=>i.id==='1.1.2.2.1'),price=fixed.price;
  setManualValue(p,{ssId:ss.id,itemId:fixed.id,value:'1.000,00',mode:'amount',note:'medição física'});assert.ok(D(ss.quantities[fixed.id]).mul(price).minus(1000).abs().lt('1e-30'));assert.equal(p.items.find(i=>i.id===fixed.id).price,price);
  setManualValue(p,{ssId:ss.id,itemId:parent.id,value:'2',mode:'quantity'});p=importWorkbook(p,b,'revision.xlsx','revision');assert.equal(p.ss[0].quantities[parent.id],'2');assert.ok(D(p.ss[0].quantities[fixed.id]).mul(price).minus(1000).abs().lt('1e-30'));assert.ok(manualRows(p).length>=2);
  resumeAutomaticValue(p,ss.id,parent.id);assert.equal(p.ss[0].quantities[parent.id],'0.05');
  const current=JSON.stringify(p);assert.throws(()=>setManualValue(p,{ssId:ss.id,itemId:'missing',value:'5'}),/Selecione/);assert.equal(JSON.stringify(p),current);
});

test('a new complete source clears absent automatic movements but retains fixed/manual items',()=>{
  const b=book();row(b.sheets['APROPRIAÇÃO'],2);let p=importWorkbook(fresh(),b,'v1.xlsx','v1');setManualValue(p,{ssId:p.ss[0].id,itemId:'1.1.2.2.1',value:'1',mode:'quantity'});
  const next=book();row(next.sheets['APROPRIAÇÃO'],2,{ss:'SS777/26'});p=importWorkbook(p,next,'v2.xlsx','v2');const absent=p.ss.find(s=>s.id==='SS999/26');assert.equal(absent.quantities[parent.id],'0');assert.equal(absent.quantities['1.1.2.2.1'],'1');assert.ok(absent.included);
});

test('bad input is reported and cannot be exported as a zero-valued completed calculation',async()=>{
  const b=book();row(b.sheets['APROPRIAÇÃO'],2,{start:'invalid',end:'invalid'});const p=importWorkbook(fresh(),b,'bad.xlsx','bad');assert.ok(p.appropriation.diagnostics.some(d=>d.severity==='blocking'));assert.ok(issues(p).some(i=>i.id==='appropriation-errors'));
  const template=await fs.readFile(new URL('../test-fixtures/BMM GERAL 26.xlsx',import.meta.url));assert.throws(()=>exportFromTemplate(p,template),/Cálculo da Apropriação/);
});

test('a bus destination pending resolution cannot be exported as if the single-file import were complete',async()=>{
  const b=book();row(b.sheets['APROPRIAÇÃO'],2);
  const id=seed.busRateio.basis.buses[0].itemId,item=seed.items.find(i=>i.id===id);
  row(b.sheets['APROPRIAÇÃO'],3,{ss:'DESTINO PENDENTE',employee:'BUS-TEST',AD:id,AF:'EQUIPAMENTOS',AE:item.description,E:item.description});
  const p=importWorkbook(fresh(),b,'pending-bus.xlsx','pending-bus');assert.equal(p.appropriation.diagnostics.filter(d=>d.severity==='blocking').length,0);assert.ok(!busRateioIsCurrent(p));
  const template=await fs.readFile(new URL('../test-fixtures/BMM GERAL 26.xlsx',import.meta.url));assert.throws(()=>exportFromTemplate(p,template),/rateio de ônibus está desatualizado/);
});

test('actual single-file import recalculates, applies buses, preserves fixed measures and exports the contractual BMM',async()=>{
  const raw=await fs.readFile(new URL('../test-fixtures/APROPRIAÇÃO BMM 26 RV 4.xlsx',import.meta.url)),p=importWorkbook(clone(seed),readWorkbook(raw),'APROPRIAÇÃO BMM 26 RV 4.xlsx','all-from-one');
  assert.ok(busRateioIsCurrent(p));assert.equal(p.appropriation.summary.rows,3260);assert.equal(p.appropriation.summary.calculated,3228);assert.equal(p.appropriation.diagnostics.filter(d=>d.severity==='blocking').length,0);assert.equal(p.ss.find(s=>s.id==='998').quantities['2.1.1.1.1.20'],seed.ss.find(s=>s.id==='998').quantities['2.1.1.1.1.20']);
  const original=await fs.readFile(new URL('../test-fixtures/BMM 26 998.xlsx',import.meta.url)),r=exportFromTemplate(p,original,{ssId:'998'});assert.equal(readWorkbook(r.bytes).names.length,16);assert.ok(D(readWorkbook(r.bytes).sheets['BMM GERAL'].Y1009.v).minus(ssTotal(p,p.ss.find(s=>s.id==='998'))).abs().lt('.000001'));
  await fs.writeFile(new URL('../test-output/BMM_998_APENAS_APROPRIACAO.xlsx',import.meta.url),r.bytes);
});

test('manual materials stay in their original QQP item and the original proof difference is explicit',async()=>{
  const p=clone(seed),item=p.items.find(i=>i.id.startsWith('3.1.1.1.1'));setManualValue(p,{ssId:'998',itemId:item.id,value:'500',mode:'amount',note:'material comprovado'});
  const template=await fs.readFile(new URL('../test-fixtures/BMM 26 998.xlsx',import.meta.url)),r=exportFromTemplate(p,template,{ssId:'998'}),parts=unzipSync(r.bytes),proof=parseSheet(strFromU8(parts[r.manifest.changed.find(s=>s.sheet==='PROVA').path]));assert.ok(D(proof.D20.v).minus(500).abs().lt('.000001'));assert.equal(r.manifest.proofSupplement[0].itemId,item.id);
});

test('a subsequent monthly appropriation opens the next period only after closure and does not repeat manual values',()=>{
  const b=book();row(b.sheets['APROPRIAÇÃO'],2);let p=importWorkbook(fresh(),b,'month26.xlsx','month26');setManualValue(p,{ssId:p.ss[0].id,itemId:'1.1.2.2.1',value:'1000',mode:'amount'});p.settings.historyVerified=true;p.referenceIssues=[];p.ss.forEach(ss=>approveSs(p,ss.id));closeMeasurement(p);
  const next=book();next.sheets.CALENDARIO={F7:cell('21'),B9:cell(serial('2026-11-16')),F9:cell('9'),B10:cell(serial('2026-12-15')),F10:cell('9')};row(next.sheets['APROPRIAÇÃO'],2,{date:'2026-11-16'});
  const open=importWorkbook(p,next,'month27.xlsx','month27');assert.equal(open.settings.measurement,'27');assert.equal(open.settings.start,'2026-11-16');assert.equal(open.settings.end,'2026-12-15');assert.equal(open.ss[0].quantities['1.1.2.2.1'],undefined);assert.equal(open.closures.length,1);assert.equal(open.appropriation.rules.baseDays,'21');
  const unfinished=clone(p);unfinished.closures=[];assert.throws(()=>importWorkbook(unfinished,next,'month27.xlsx','pending'),/Feche a medição atual/);assert.equal(unfinished.settings.measurement,'26');
});

test('tariff mismatches and price changes cannot silently produce values from an outdated contract calculation',()=>{
  const b=book();row(b.sheets['APROPRIAÇÃO'],2);b.sheets['QQP TAC3']={B11:cell(parent.id),S11:cell('1')};const p=importWorkbook(fresh(),b,'tariff.xlsx','tariff');assert.ok(p.appropriation.diagnostics.some(d=>d.detail.includes('diverge do cadastro')));
  const good=book();row(good.sheets['APROPRIAÇÃO'],2);const q=importWorkbook(fresh(),good,'good.xlsx','good');q.items.find(i=>i.id===parent.id).price='1';assert.ok(issues(q).some(i=>i.id==='appropriation-stale'));
});

test('P/Q/R/S quantities prevail over clock calculations, whether typed or formula results, even with journey overrides disabled',()=>{
  const b=book();row(b.sheets['APROPRIAÇÃO'],2,{P:cell('1.25',true),Q:cell('2.5'),R:cell('3.75',true),S:cell('0.5')});
  const p=importWorkbook(fresh(),b,'additional-quantities.xlsx','pqrs'),map=p.addonMap[parent.id];
  p.appropriation.rules.honorManualInputs=false;applyAppropriationCalculation(p);
  const q=p.ss[0].quantities;
  assert.equal(q[map['20']],'1.25');assert.equal(q[map['30']],'2.5');assert.equal(q[map['50']],'3.75');assert.equal(q[map['100']],'0.5');
  assert.ok(appropriationIsCurrent(p));assert.equal(p.appropriation.diagnostics.filter(d=>d.severity==='blocking').length,0);
});

test('zero and cached empty-string formula results suppress additional charges that the clock alone would produce',()=>{
  const b=book();row(b.sheets['APROPRIAÇÃO'],2,{date:'2026-11-07',start:'18:00',end:'04:00',P:cell('0',true),Q:cell('0'),R:{v:'',t:'str',formula:true},S:cell('0')});
  const p=importWorkbook(fresh(),b,'zero-additional.xlsx','pqrs-zero');
  assert.ok(D(p.appropriation.summary.worked).eq(9));
  for(const kind of ['20','30','50','100'])assert.ok(D(p.appropriation.summary.hours[kind]).isZero());
  assert.equal(p.appropriation.diagnostics.filter(d=>d.severity==='blocking').length,0);
});

test('empty P/Q/R/S never create additional charges from overtime, night work or weekends',()=>{
  const b=book();row(b.sheets['APROPRIAÇÃO'],2,{end:'20:00',P:cell(' '),R:cell('')});
  row(b.sheets['APROPRIAÇÃO'],3,{date:'2026-11-07',start:'18:00',end:'04:00',employee:'night'});
  row(b.sheets['APROPRIAÇÃO'],4,{date:'2026-11-08',end:'16:00',employee:'sunday'});
  const p=importWorkbook(fresh(),b,'empty-additional.xlsx','pqrs-empty');
  assert.ok(D(p.appropriation.summary.worked).eq(29));assert.equal(p.ss[0].quantities[parent.id],'0.05');
  for(const kind of ['20','30','50','100']){assert.ok(D(p.appropriation.summary.hours[kind]).isZero());assert.ok(D(p.ss[0].quantities[p.addonMap[parent.id][kind]]).isZero());}
  assert.equal(p.appropriation.diagnostics.filter(d=>d.severity==='blocking').length,0);
});

test('missing formula results, errors and malformed additional quantities are blocking instead of replaced by clock charges',()=>{
  for(const [column,input] of [['P',cell('',true)],['Q',{v:'#VALUE!',t:'e',formula:true}],['R',cell('invalid')],['S',cell('-1')]]){
    const b=book();row(b.sheets['APROPRIAÇÃO'],2,{[column]:input});
    const p=importWorkbook(fresh(),b,'invalid-additional.xlsx','invalid-'+column);
    assert.ok(p.appropriation.diagnostics.some(d=>d.row===2&&d.severity==='blocking'),column);
    assert.ok(issues(p).some(i=>i.id==='appropriation-errors'));
  }
});

test('open legacy measurements upgrade additional quantities once while preserving manual entries and bus choices',()=>{
  const b=book();row(b.sheets['APROPRIAÇÃO'],2,{R:cell('1.25',true)});
  const p=importWorkbook(fresh(),b,'legacy-additional.xlsx','legacy-pqrs'),ss=p.ss[0],addon=p.addonMap[parent.id]['50'];
  setManualValue(p,{ssId:ss.id,itemId:'1.1.2.2.1',value:'2',mode:'quantity'});
  setManualValue(p,{ssId:ss.id,itemId:p.addonMap[parent.id]['20'],value:'4',mode:'quantity'});
  delete p.appropriation.addonPolicy;p.appropriation.inputSignature=appropriationInputSignature(p.appropriation);
  ss.quantities[addon]='99';p.appropriation.totals[ss.id][addon]='99';ss.approved=true;
  const before=clone(p),result=applyAppropriationAddonPriority(p),next=result.project,updated=next.ss.find(s=>s.id===ss.id);
  assert.ok(result.changed);assert.deepEqual(p,before);assert.equal(updated.quantities[addon],'1.25');
  assert.equal(updated.quantities['1.1.2.2.1'],'2');assert.deepEqual(updated.origins['1.1.2.2.1'],ss.origins['1.1.2.2.1']);
  assert.equal(updated.quantities[p.addonMap[parent.id]['20']],'4');assert.ok(!updated.approved);assert.equal(updated.revision,ss.revision+1);
  assert.deepEqual(next.busRateio,p.busRateio);assert.deepEqual(next.previousQuantities,p.previousQuantities);assert.deepEqual(next.settings,p.settings);
  assert.ok(appropriationIsCurrent(next));assert.equal(applyAppropriationAddonPriority(next).changed,false);
});

test('additional priority upgrades preserve closed measurement snapshots and leave pending rule edits for explicit recalculation',()=>{
  const b=book();row(b.sheets['APROPRIAÇÃO'],2,{R:cell('1',true)});
  const p=importWorkbook(fresh(),b,'closed-additional.xlsx','closed-pqrs');
  delete p.appropriation.addonPolicy;p.appropriation.inputSignature=appropriationInputSignature(p.appropriation);
  p.settings.historyVerified=true;p.referenceIssues=[];p.ss.forEach(ss=>approveSs(p,ss.id));closeMeasurement(p);
  const before=clone(p);assert.equal(applyAppropriationAddonPriority(p).changed,false);assert.deepEqual(p,before);
  const pending=clone(p);pending.closures=[];pending.appropriation.rules.fridayHours='7';
  assert.equal(applyAppropriationAddonPriority(pending).changed,false);assert.ok(!appropriationIsCurrent(pending));
});

test('upgrading an open source-pqrs-v1 measurement removes clock-derived charges for empty columns and preserves manual overrides',()=>{
  const b=book();row(b.sheets['APROPRIAÇÃO'],2,{R:cell('')});
  const p=importWorkbook(fresh(),b,'empty-v1.xlsx','empty-v1'),ss=p.ss[0],map=p.addonMap[parent.id];
  setManualValue(p,{ssId:ss.id,itemId:map['20'],value:'4',mode:'quantity'});
  p.appropriation.addonPolicy='source-pqrs-v1';p.appropriation.inputSignature=appropriationInputSignature(p.appropriation);
  ss.quantities[map['50']]='1';p.appropriation.totals[ss.id][map['50']]='1';
  const updated=applyAppropriationAddonPriority(p);assert.ok(updated.changed);
  assert.equal(updated.project.ss[0].quantities[map['50']],'0');assert.equal(updated.project.ss[0].quantities[map['20']],'4');
  assert.deepEqual(updated.project.busRateio,p.busRateio);assert.ok(appropriationIsCurrent(updated.project));
  assert.equal(applyAppropriationAddonPriority(updated.project).changed,false);
});
