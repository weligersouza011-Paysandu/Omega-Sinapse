import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {D,clone,ssTotal} from '../client/core.mjs';
import {setManualValue} from '../client/manual.mjs';
import {createDemobilizationDraft,applyDemobilizations,isDemobilizationItem,newDemobilizationRow} from '../client/demobilization.mjs';
const seed=JSON.parse(await fs.readFile(new URL('./fixtures/legacy-reference.json',import.meta.url),'utf8')),items=seed.items.filter(isDemobilizationItem),people=items.find(i=>i.id.startsWith('1.1.3.1.')),equipment=items.find(i=>i.id.startsWith('1.1.3.2.'));
function fresh(){const p=clone(seed);for(const ss of p.ss)for(const id of Object.keys(ss.quantities))if(items.some(i=>i.id===id)){delete ss.quantities[id];delete ss.origins[id];}return p;}

test('multiple demobilizations use only quantities and calculate totals from the unchanged QQP prices',()=>{
  const p=fresh(),before=ssTotal(p,p.ss[0]),draft=createDemobilizationDraft(p,'998');draft.rows=[{...newDemobilizationRow(),itemId:people.id,quantity:'2'},{...newDemobilizationRow(),itemId:equipment.id,quantity:'1,5'}];
  const result=applyDemobilizations(p,draft),ss=result.project.ss.find(s=>s.id==='998');assert.equal(result.saved,2);assert.equal(result.removed,0);assert.equal(ss.quantities[people.id],'2');assert.equal(ss.quantities[equipment.id],'1.5');assert.equal(ss.origins[people.id].entryMode,'quantity');assert.equal(result.project.items.find(i=>i.id===people.id).price,people.price);
  assert.ok(ssTotal(result.project,ss).minus(before).minus(D(people.price).mul(2).plus(D(equipment.price).mul('1.5'))).abs().lt('.000001'));assert.equal(p.ss[0].quantities[people.id],undefined);
});

test('removing a saved line zeros that item on save without affecting another SS or unrelated manual entries',()=>{
  const p=fresh();setManualValue(p,{ssId:'998',itemId:people.id,value:'2'});setManualValue(p,{ssId:'998',itemId:equipment.id,value:'3'});setManualValue(p,{ssId:'SS113/24',itemId:people.id,value:'7'});const fixed=p.ss[0].quantities['1.1.2.2.1'],draft=createDemobilizationDraft(p,'998');draft.rows=draft.rows.filter(r=>r.itemId!==people.id);draft.rows[0].quantity='4';
  const {project:next,removed}=applyDemobilizations(p,draft),ss=next.ss.find(s=>s.id==='998');assert.equal(removed,1);assert.equal(ss.quantities[people.id],'0');assert.equal(ss.quantities[equipment.id],'4');assert.equal(ss.quantities['1.1.2.2.1'],fixed);assert.equal(next.ss.find(s=>s.id==='SS113/24').quantities[people.id],'7');
  const again=applyDemobilizations(next,createDemobilizationDraft(next,'998'));assert.equal(again.project.audit.length,next.audit.length);
});

test('an invalid or duplicate selection cannot partially overwrite quantities or erase removed items',()=>{
  const p=fresh();setManualValue(p,{ssId:'998',itemId:people.id,value:'5'});const before=JSON.stringify(p);
  for(const rows of [[{itemId:equipment.id,quantity:'1'},{itemId:equipment.id,quantity:'2'}],[{itemId:'1.1.2.2.1',quantity:'1'}],[{itemId:equipment.id,quantity:''}],[{itemId:equipment.id,quantity:'inválido'}]])assert.throws(()=>applyDemobilizations(p,{...createDemobilizationDraft(p,'998'),rows}));
  assert.equal(JSON.stringify(p),before);const empty=createDemobilizationDraft(p,'998');empty.rows=[newDemobilizationRow()];assert.equal(applyDemobilizations(p,empty).project.ss[0].quantities[people.id],'0');
});
