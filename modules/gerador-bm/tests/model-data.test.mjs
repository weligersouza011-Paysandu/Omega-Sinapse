import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {D,clone,consolidated,busRateioIsCurrent,validateProject} from '../client/core.mjs';
import {blankProject,migrateModelData} from '../client/project-data.mjs';
import {readWorkbook,importWorkbook,parseSheet} from '../client/xlsx.mjs';
import {exportFromTemplate,inspectTemplate} from '../client/template-export.mjs';
import {setManualValue,repriceManualAmounts} from '../client/manual.mjs';
import {unzipSync,zipSync,strFromU8,strToU8} from '../client/vendor/fflate.mjs';
const legacy=JSON.parse(await fs.readFile(new URL('./fixtures/legacy-reference.json',import.meta.url),'utf8'));
const initial=JSON.parse(await fs.readFile(new URL('../client/reference.json',import.meta.url),'utf8'));
const general=await fs.readFile(new URL('../test-fixtures/BMM GERAL 26.xlsx',import.meta.url)),individual=await fs.readFile(new URL('../test-fixtures/BMM 26 998.xlsx',import.meta.url));
let operational;

test('the shipped first-use project contains layout catalogue data and no example prices, movements or history',()=>{
  assert.deepEqual(initial,blankProject(legacy));assert.equal(initial.dataPolicy,2);assert.equal(initial.ss.length,0);assert.deepEqual(initial.previousQuantities,{});assert.equal(initial.settings.previousAmount,'0');assert.equal(initial.settings.contractValue,'0');assert.ok(initial.items.every(i=>i.price==='0'&&i.contractQty==='0'));assert.equal(initial.busRateio,undefined);assert.equal(consolidated(initial).total.toString(),'0');
});

test('the upgrade removes template origins, preserves manual values and keeps the tag choices for a new source',()=>{
  const p=clone(legacy);setManualValue(p,{ssId:'998',itemId:'1.1.2.2.1',value:'1.234,56',mode:'amount',note:'Valor informado pelo usuário'});p.busRateio.config.vehicleChoices={'JI-448':{mode:'direct',ssId:'SS113/24'}};
  const original=JSON.stringify(p),{project:clean,changed}=migrateModelData(p);assert.ok(changed);assert.equal(JSON.stringify(p),original);assert.equal(clean.settings.previousAmount,'0');assert.deepEqual(clean.previousQuantities,{});assert.equal(clean.busRateio,undefined);assert.equal(clean.busPreferences.vehicleChoices['JI-448'].ssId,'SS113/24');
  const kept=clean.ss.find(s=>s.id==='998');assert.equal(kept.origins['1.1.2.2.1'].enteredValue,'1234.56');assert.equal(kept.origins['1.1.2.2.1'].kind,'manual');assert.equal(kept.quantities['2.1.1.1.1.20'],undefined);assert.ok(clean.ss.every(ss=>Object.values(ss.origins).every(o=>o.kind==='manual')));assert.equal(migrateModelData(clean).changed,false);assert.ok(validateProject(clean));
});

test('an appropriation alone prices and calculates a blank project without inheriting any fixed measurement',async()=>{
  const source=await fs.readFile(new URL('../test-fixtures/APROPRIAÇÃO BMM 26 RV 4.xlsx',import.meta.url)),p=blankProject(legacy);p.settings.measurement='26';
  operational=importWorkbook(p,readWorkbook(source),'APROPRIAÇÃO BMM 26 RV 4.xlsx','blank-flow');
  assert.equal(operational.settings.start,'2026-10-16');assert.equal(operational.settings.end,'2026-11-15');assert.equal(operational.appropriation.diagnostics.filter(d=>d.severity==='blocking').length,0);assert.ok(busRateioIsCurrent(operational));assert.equal(operational.previousQuantities['1.1.2.2.1'],undefined);
  assert.ok(operational.ss.every(ss=>!D(ss.quantities['2.1.1.1.1.20']).gt(0)&&!D(ss.quantities['1.1.2.2.1']).gt(0)));assert.ok(operational.items.find(i=>i.id==='2.1.1.1.1.12').pricingSource.kind==='appropriation');assert.ok(D(operational.settings.contractValue).gt(0));
  const expected=D(operational.appropriation.summary.amount).plus(D('5.05').mul(operational.items.find(i=>i.id==='2.1.1.1.1.12').price));assert.ok(consolidated(operational).total.minus(expected).abs().lt('.000001'));
});

test('the source can be resubmitted once after upgrading to refresh QQP without repeating manual money entries',async()=>{
  const source=readWorkbook(await fs.readFile(new URL('../test-fixtures/APROPRIAÇÃO BMM 26 RV 4.xlsx',import.meta.url)));let old=importWorkbook(clone(legacy),source,'APROPRIAÇÃO BMM 26 RV 4.xlsx','same-source');setManualValue(old,{ssId:'998',itemId:'1.1.2.2.1',value:'500',mode:'amount'});
  const clean=migrateModelData(old).project;const p=importWorkbook(clean,source,'APROPRIAÇÃO BMM 26 RV 4.xlsx','same-source');assert.equal(p.modelDataCleanup.needsSourceRefresh,false);assert.equal(p.imports.filter(i=>i.hash==='same-source').length,1);assert.ok(D(p.ss.find(s=>s.id==='998').quantities['1.1.2.2.1']).mul(p.items.find(i=>i.id==='1.1.2.2.1').price).minus(500).abs().lt('.000001'));assert.throws(()=>importWorkbook(p,source,'same.xlsx','same-source'),/já foi importado/);
});

test('registering or importing a BMM cannot inject its quantities or monetary history into a current project',()=>{
  const before=JSON.stringify(initial);assert.equal(inspectTemplate(general,'general').capacity,8);assert.throws(()=>importWorkbook(initial,readWorkbook(general),'BMM GERAL 26.xlsx','layout-only'),/somente um modelo de layout/);assert.throws(()=>importWorkbook(initial,readWorkbook(individual),'BMM 26 998.xlsx','layout-ss'),/somente um modelo de layout/);assert.equal(JSON.stringify(initial),before);
});

test('an appropriation without the required QQP cannot silently bill at zero using model tariffs as a fallback',()=>{
  const parent=legacy.items.find(i=>i.id.startsWith('2.2.1.1')),c=v=>({v:String(v),t:'n',formula:false}),serial=(Date.parse('2026-11-03T00:00:00Z')-Date.UTC(1899,11,30))/86400000;
  const book={sheets:{'APROPRIAÇÃO':{C2:c('worker'),E2:c(parent.description),F2:c(serial),H2:c('07:00'),I2:c('17:00'),J2:c('01:00'),L2:c('SS123/26'),AD2:c(parent.id),AF2:c('MOD')},CALENDARIO:{F7:c('20'),B9:c(serial),F9:c('9')}}};
  const p=importWorkbook(blankProject(legacy),book,'without-qqp.xlsx','without-qqp');assert.ok(p.appropriation.diagnostics.some(d=>d.severity==='blocking'&&d.detail.includes('preço')));assert.throws(()=>exportFromTemplate(p,general),/Cálculo da Apropriação/);
});

test('updating a tariff preserves an explicitly entered manual amount and changes only its equivalent quantity',()=>{
  const p=clone(operational),id='1.1.2.2.1';setManualValue(p,{ssId:'998',itemId:id,value:'1000',mode:'amount'});const item=p.items.find(i=>i.id===id);item.price=D(item.price).mul(2).toString();repriceManualAmounts(p);assert.ok(D(p.ss.find(s=>s.id==='998').quantities[id]).mul(item.price).minus(1000).abs().lt('.000001'));
});

test('changing all the example amounts and tariffs in a general model cannot change the generated measurement',()=>{
  const p=clone(operational),original=exportFromTemplate(p,general),parts=unzipSync(general),xml='xl/worksheets/sheet1.xml';
  parts[xml]=strToU8(strFromU8(parts[xml]).replace(/(<c\b[^>]*\br="(?:Q|R|T|U|V|W|X|Y|Z|AA)\d+"[^>]*>)([\s\S]*?)(<\/c>)/g,(all,a,body,b)=>/\bt="(?:s|str|inlineStr)"/.test(a)?all:a+body.replace(/<v>[^<]*<\/v>/,'<v>99999999</v>')+b));
  const changed=exportFromTemplate(p,zipSync(parts)),a=readWorkbook(original.bytes),b=readWorkbook(changed.bytes),main=a.names.find(n=>n.startsWith('NOVO BM'));
  for(const ref of ['U2','U3','U4','U5','U6','Q304','R304','T304','U304','Y304','X1008','Y1008'])assert.equal(a.sheets[main][ref].v,b.sheets[main][ref].v,ref);
  const codes=new Set(Object.entries(a.sheets[main]).filter(([ref])=>/^A\d+$/.test(ref)).map(([,cell])=>cell.v));for(const item of p.items)assert.ok(codes.has(item.id),'Código contratual preservado: '+item.id);
});

test('a zero-input project exports zero measurements and history while retaining the general form and its eight SS slots',()=>{
  const output=exportFromTemplate(initial,general),book=readWorkbook(output.bytes),s=book.sheets['NOVO BM 24'];assert.equal(s.U3.v,'0');assert.equal(s.U4.v,'0');assert.equal(s.Y1008.v,'0');assert.equal(s.X1008.v,'0');assert.equal(s.R304.v,'0');assert.equal(s.Q304.v,'0');assert.equal(s.U304.v,'0');assert.equal(inspectTemplate(output.bytes,'general').capacity,8);assert.equal(book.names.length,2);
});

test('individual outputs clear old source ledgers, physical measurements, unused text caches and period history',()=>{
  const p=blankProject(legacy);p.settings={...p.settings,measurement:'26',start:'2026-10-16',end:'2026-11-15'};p.ss=[{...clone(legacy.ss[0]),id:'SS-VAZIA',quantities:{},origins:{},sourcePrices:{}}];
  const output=exportFromTemplate(p,individual,{ssId:'SS-VAZIA'}),parts=unzipSync(output.bytes),sheet=name=>parseSheet(strFromU8(parts[output.manifest.changed.find(s=>s.sheet===name).path]));
  for(const name of ['Planilha1','Planilha3'])for(const [ref,c] of Object.entries(sheet(name)))if(+ref.match(/\d+$/)[0]>1)assert.equal(c.v,'',name+'!'+ref);
  const physical=sheet('ANDAIME-CANTEIRO-CANTEIRO');assert.ok(Object.entries(physical).filter(([ref])=>+ref.match(/\d+$/)[0]>=6).every(([,c])=>c.v===''||c.v==='0'||/^(TOTAL|SOMA|DIFEREN)/.test(c.v)));
  const main=readWorkbook(output.bytes).sheets['BMM GERAL'];assert.equal(main.Y1009.v,'0');assert.equal(main.Z1009.v,'0');assert.equal(main.R124.v,'0');assert.equal(sheet('PERÍODO').B1.v,'16/10/2026 a 15/11/2026');assert.equal(sheet('PERÍODO').B2.v,'');
  assert.ok(!strFromU8(parts['xl/sharedStrings.xml']).includes('SS001/21'));assert.equal(readWorkbook(output.bytes).names.length,16);
});
