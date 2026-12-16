import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {clone,D,busRateioIsCurrent} from '../client/core.mjs';
import {importWorkbook} from '../client/xlsx.mjs';
import {bindAppropriationSs} from '../scripts/bind-appropriation-ss.mjs';
import {applyAppropriationCalculation} from '../client/appropriation.mjs';
import {appropriationIsCurrent} from '../client/appropriation-signature.mjs';
const seed=JSON.parse(await fs.readFile(new URL('./fixtures/legacy-reference.json',import.meta.url),'utf8')),parent=seed.items.find(i=>i.id.startsWith('2.2.1.1')&&seed.addonMap[i.id]?.['50']);
const cell=v=>({v:String(v),t:'n',formula:false}),serial=(Date.parse('2026-11-03T00:00:00Z')-Date.UTC(1899,11,30))/86400000;
function input(labels){const sheet={};labels.forEach((label,index)=>{const row=index+2;for(const [col,value] of Object.entries({C:'ANONYMOUS-'+row,E:parent.description,AE:parent.description,AD:parent.id,AF:'MOD',L:label,F:serial,H:'07:00',I:'17:00',J:'01:00'}))sheet[col+row]=cell(value);});return {sheets:{'APROPRIAÇÃO':sheet,CALENDARIO:{F7:cell('20'),B9:cell(serial),F9:cell('9')}},busPivotDefaults:{eligibleRawSs:labels}};}
function fresh(){const p=clone(seed);p.ss=[];p.imports=[];delete p.busRateio;return p;}

test('SF prefixes create a separate SF 86 and never assign a laboratory suffix to SS006/26',()=>{
 const book=input(['SF 86 - LABORATÓRIO006/26','SS006/26','SF086']),p=importWorkbook(fresh(),book,'input.xlsx','first');assert.equal(p.ss.length,2);assert.deepEqual(p.appropriation.records.map(r=>r.ssId),['SF 86','SS006/26','SF 86']);assert.ok(D(p.ss.find(s=>s.id==='SF 86').quantities[parent.id]).eq('.1'));assert.ok(D(p.ss.find(s=>s.id==='SS006/26').quantities[parent.id]).eq('.05'));
 const next=importWorkbook(p,book,'revision.xlsx','second');assert.equal(next.ss.length,2);assert.ok(D(next.ss.find(s=>s.id==='SF 86').quantities[parent.id]).eq('.1'));
});
test('a demobilized SF row remains excluded before the SF identification is resolved',()=>{
 const p=importWorkbook(fresh(),input(['SF 86 - LABORATÓRIO006/26','SF 86 - DEMOB']),'input.xlsx','demob');assert.equal(p.appropriation.records.length,1);assert.equal(p.appropriation.records[0].ssId,'SF 86');assert.equal(p.appropriation.ignored[0].count,1);
});
test('binding an ignored source recovers only the requested rows, includes its original weight and preserves other SS and fixed inputs',()=>{
 const label='LABORATORIO PENDENTE',book=input(['SS006/26',label,label]),p=importWorkbook(fresh(),book,'input.xlsx','source-hash');p.ss.push({id:'SF 86',name:'Laboratório',aliases:['SF 86'],included:true,approved:false,revision:1,quantities:{'2.1.1.1.1.20':'.25'},origins:{'2.1.1.1.1.20':{kind:'manual'}},sourcePrices:{}});const before=JSON.stringify(p),old=p.ss.find(s=>s.id==='SS006/26'),result=bindAppropriationSs(p,book,{sourceLabel:label,targetId:'SF 86',sourceHash:'source-hash'}),next=result.project;
 assert.equal(JSON.stringify(p),before);assert.equal(result.assignedRows.length,2);assert.equal(result.includedInBusWeights,true);assert.deepEqual(next.appropriation.records.filter(r=>r.sourceSs===label).map(r=>r.ssId),['SF 86','SF 86']);assert.equal(next.appropriation.ignored.some(r=>r.label===label),false);assert.equal(next.ss.find(s=>s.id==='SF 86').quantities['2.1.1.1.1.20'],'.25');assert.equal(next.ss.find(s=>s.id==='SS006/26').quantities[parent.id],old.quantities[parent.id]);assert.deepEqual(next.ss.find(s=>s.id==='SS006/26').origins[parent.id],old.origins[parent.id]);assert.ok(busRateioIsCurrent(next));
 assert.throws(()=>bindAppropriationSs(p,book,{sourceLabel:label,targetId:'SF 86',sourceHash:'different'}),/mesma versão/);
 const repeated=bindAppropriationSs(next,book,{sourceLabel:label,targetId:'SF 86',sourceHash:'source-hash'});assert.equal(repeated.changed,false);assert.deepEqual(repeated.project,next);
});

test('998 Portao da Horta imports into 998 and stays there on subsequent source revisions',()=>{
 const book=input(['998','998 - PORTÃO DA HORTA','SS006/26']),p=importWorkbook(fresh(),book,'input.xlsx','horta-first');
 assert.equal(p.ss.length,2);assert.deepEqual(p.appropriation.records.map(r=>r.ssId),['998','998','SS006/26']);
 assert.ok(D(p.ss.find(s=>s.id==='998').quantities[parent.id]).eq('.1'));assert.ok(p.ss.find(s=>s.id==='998').aliases.includes('998 - PORTÃO DA HORTA'));
 const revision=importWorkbook(p,book,'revision.xlsx','horta-second');assert.equal(revision.ss.length,2);assert.ok(D(revision.ss.find(s=>s.id==='998').quantities[parent.id]).eq('.1'));
});

test('the confirmed Portao da Horta mapping is limited to 998 and never includes demobilized rows',()=>{
 const p=importWorkbook(fresh(),input(['998 - PORTÃO DA HORTA','999 - PORTÃO DA HORTA','998 - PORTÃO DA HORTA - DEMOB']),'input.xlsx','horta-scope');
 assert.equal(p.ss.length,1);assert.equal(p.ss[0].id,'998');assert.equal(p.appropriation.records.length,1);assert.equal(p.appropriation.ignored.length,2);
});

function pendingWithCorrection(){
 const label='ORIGEM PENDENTE',book=input(['SS006/26',label]);book.busPivotDefaults.eligibleRawSs=['SS006/26'];book.sheets['APROPRIAÇÃO'].I2=cell('07:00');
 const initial=fresh();initial.ss.push({id:'998',name:'998',aliases:['998'],included:true,approved:false,revision:1,quantities:{'2.1.1.1.1.20':'.25'},origins:{'2.1.1.1.1.20':{kind:'manual'}},sourcePrices:{}});
 const p=importWorkbook(initial,book,'input.xlsx','correction-source'),record=p.appropriation.records.find(r=>r.row===2),before=clone(record.fields.I),after=cell('17:00');
 record.fields.I=clone(after);record.correction={reason:'Saída confirmada pelo usuário',fields:{I:{before,after}}};applyAppropriationCalculation(p);p.ss.find(s=>s.id==='SS006/26').approved=true;
 return {p,book,label};
}

test('binding another source retains confirmed clock corrections and refreshes an unchanged bus signature without rewriting approvals',()=>{
 const {p,book,label}=pendingWithCorrection(),original=clone(p),other=p.ss.find(s=>s.id==='SS006/26'),result=bindAppropriationSs(p,book,{sourceLabel:label,targetId:'998',sourceHash:'correction-source'}),next=result.project;
 assert.deepEqual(p,original);assert.equal(next.appropriation.records.find(r=>r.row===2).fields.I.v,'17:00');
 assert.deepEqual(next.appropriation.records.find(r=>r.row===2).correction,p.appropriation.records.find(r=>r.row===2).correction);
 assert.deepEqual(next.ss.find(s=>s.id===other.id),other);assert.equal(next.ss.find(s=>s.id==='998').quantities['2.1.1.1.1.20'],'.25');
 assert.equal(result.busSignatureRefreshed,true);assert.equal(next.busRateio.applied.at,p.busRateio.applied.at);
 assert.deepEqual(next.busRateio.basis,p.busRateio.basis);assert.deepEqual(next.busRateio.config,p.busRateio.config);assert.deepEqual(next.busRateio.applied.allocations,p.busRateio.applied.allocations);
 assert.ok(busRateioIsCurrent(next));assert.ok(appropriationIsCurrent(next));assert.equal(next.appropriation.diagnostics.filter(d=>d.severity==='blocking').length,0);
});

test('an unrelated source edit cannot silently replace a previously confirmed correction during binding',()=>{
 const {p,book,label}=pendingWithCorrection(),before=clone(p);book.sheets['APROPRIAÇÃO'].I2=cell('18:00');
 assert.throws(()=>bindAppropriationSs(p,book,{sourceLabel:label,targetId:'998',sourceHash:'correction-source'}),/correção da linha 2 diverge/);assert.deepEqual(p,before);
});
