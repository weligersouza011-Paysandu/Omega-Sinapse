import test,{after} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {PGlite} from '@electric-sql/pglite';
import {createSinapseApi,ownerForContract,rootForContract,closureItems} from '../server/sinapse.mjs';
import {applyContractContext} from '../client/contract-context.mjs';
import {closeMeasurement,setQuantity,approveSs} from '../client/core.mjs';
import {blankProject} from '../client/project-data.mjs';
import {setManualValue} from '../client/manual.mjs';

const db=new PGlite();after(()=>db.close());
await db.exec(`CREATE TABLE public.contratos(id integer PRIMARY KEY);
CREATE TABLE public.usuarios(id integer PRIMARY KEY);
CREATE TABLE public.boletins_medicao(id serial PRIMARY KEY,contrato_id integer REFERENCES public.contratos,numero_bmm text,valor_medido numeric(14,2),ciclo_inicio date,ciclo_fim date,status text,observacao text,usuario_id integer,updated_at timestamptz,UNIQUE(contrato_id,numero_bmm));
CREATE TABLE public.boletim_medicao_itens(id serial PRIMARY KEY,boletim_id integer REFERENCES public.boletins_medicao,obra_id integer,ss_codigo text,descricao text,valor numeric(14,2),UNIQUE(boletim_id,obra_id));
INSERT INTO public.contratos VALUES(1),(2);INSERT INTO public.usuarios VALUES(1),(2);`);
await db.exec(await fs.readFile(new URL('../../../prisma/migrations/20261207120000_gerador_bm/migration.sql',import.meta.url),'utf8'));
await db.query('INSERT INTO bmm.sinapse_contracts VALUES(1,$1),(2,$2)',[ownerForContract(1),ownerForContract(2)]);
const database={query:(...args)=>db.query(...args),transaction:action=>db.transaction(tx=>action({query:(...args)=>tx.query(...args)}))};
const user={id:1,perfil:'ADMIN'},context={contrato:{id:1,id_vale:'CT-TESTE',obras:[{id:99,ss:'SS 1',descricao:'Obra vinculada'}],aditivos:[],consolidado:{teto_atual:1000}},tac:0,qqpRevisao:3,proximaMedicao:'26',itens:[{id:'1',description:'Item',unit:'un',price:'0.015',contractQty:'100'}]};
const api=createSinapseApi({database,context,user});
const request=(path,method='GET',body)=>new Request('http://sinapse.internal/api'+path,{method,headers:{'Content-Type':'application/json','X-BMM-Request':'1'},...(body===undefined?{}:{body:JSON.stringify(body)})});
function project(){
  const p=applyContractContext(blankProject({schema:1,items:[],ss:[],layout:[],addonMap:{}}),context,{initial:true});
  p.id=rootForContract(1);p.settings.start='2026-10-16';p.settings.end='2026-11-15';p.settings.historyVerified=true;
  p.ss.push({id:'SF 86',name:'SF própria',aliases:['SF 86'],included:true,revision:1,approved:false,quantities:{},origins:{},sourcePrices:{}});
  for(const s of p.ss){setQuantity(p,s.id,'1','1');approveSs(p,s.id);}
  closeMeasurement(p);return p;
}
const save=(p,revision)=>api(request('/workspace?workspace='+p.id,'PUT',{project:p,expectedRevision:revision,writeId:randomUUID()}));
let revision='0',saved;

test('contexto separa TACs, preserva lançamentos e não importa valores dos modelos',()=>{
  const p=project();assert.equal(p.items[0].pricingSource.kind,'sinapse');assert.equal(p.sinapse.tac,0);assert.equal(p.settings.previousAmount,'0');
  assert.throws(()=>applyContractContext(p,context),/fechada/);
  setQuantity(p,'SS 1','1','2');approveSs(p,'SS 1');
  const next=applyContractContext(p,{...context,itens:[{...context.itens[0],price:'2'}]});
  assert.equal(next.ss[0].quantities['1'],'2');assert.equal(next.ss[0].approved,false);assert.equal(next.ss[0].revision,3);assert.equal(p.items[0].price,'0.015');
  assert.throws(()=>applyContractContext(p,{...context,contrato:{...context.contrato,id_vale:'OUTRO'}}),/outro contrato/);
});

test('autorização e isolamento por contrato também valem para a API interna',async()=>{
  const denied=createSinapseApi({database,context,user:{id:2,perfil:'PLANEJADOR'}});
  assert.equal((await denied(request('/workspace'))).status,403);
  const p=project();p.settings.contract='OUTRO';assert.equal((await save(p,'0')).status,422);
  saved=project();const result=await save(saved,'0');assert.equal(result.status,200);revision=(await result.json()).revision;
  const other=createSinapseApi({database,context:{...context,contrato:{...context.contrato,id:2}},user});
  assert.equal((await (await other(request('/workspace?workspace='+saved.id))).json()).project,null);
  assert.equal((await save(saved,'0')).status,409);
  assert.deepEqual((await (await api(request('/workspace?workspace='+saved.id))).json()).project,saved);
});

test('troca de TAC não mistura preços nem histórico e atualização preserva o valor manual em reais',()=>{
  const p=project();setQuantity(p,'SS 1','1','2');
  assert.throws(()=>applyContractContext(p,{...context,tac:10}),/outro TAC/);
  const blank=applyContractContext(blankProject({schema:1,items:[],ss:[],layout:[],addonMap:{}}),context,{initial:true});
  const changed=applyContractContext(blank,{...context,tac:10,itens:[{id:'2',description:'Item TAC',unit:'un',price:'7',contractQty:'10'}]});
  assert.equal(changed.items.find(i=>i.id==='1').price,'0');assert.equal(changed.items.find(i=>i.id==='1').pricingSource,undefined);
  setManualValue(blank,{ssId:'SS 1',itemId:'1',value:'15',mode:'amount'});
  const repriced=applyContractContext(blank,{...context,itens:[{...context.itens[0],price:'3'}]});
  assert.equal(repriced.ss[0].quantities['1'],'5');assert.equal(repriced.ss[0].origins['1'].enteredValue,'15');
});

test('publicação reconcilia centavos, vincula SS e preserva identidade de SF',async()=>{
  const calculated=closureItems(saved,context.contrato.obras);assert.equal(calculated.total,'0.03');assert.equal(calculated.rows.reduce((n,r)=>n+Number(r.valor),0),0.03);
  assert.equal(calculated.rows[0].obra_id,99);assert.equal(calculated.rows[1].ss_codigo,'SF 86');
  const payload={workspaceId:saved.id,expectedRevision:revision,closureId:saved.closures[0].id};
  const result=await api(request('/publicar','POST',payload));assert.equal(result.status,200);const sent=await result.json();assert.equal(sent.status,'EM_ANALISE');assert.equal(sent.total,'0.03');
  const replay=await (await api(request('/publicar','POST',payload))).json();assert.equal(replay.jaEnviado,true);assert.equal(replay.boletimId,sent.boletimId);
  assert.equal((await db.query('SELECT count(*)::int AS n FROM public.boletins_medicao')).rows[0].n,1);
  const totals=await db.query('SELECT sum(valor)::text AS total FROM public.boletim_medicao_itens');assert.equal(totals.rows[0].total,'0.03');
});

test('fechamento alterado, revisão antiga e boletins existentes não são sobrescritos',async()=>{
  const p=structuredClone(saved);setQuantity(p,'SS 1','1','3');const result=await save(p,revision);assert.equal(result.status,200);const nextRevision=(await result.json()).revision;
  assert.equal((await api(request('/publicar','POST',{workspaceId:p.id,expectedRevision:revision,closureId:p.closures[0].id}))).status,409);
  assert.equal((await api(request('/publicar','POST',{workspaceId:p.id,expectedRevision:nextRevision,closureId:p.closures[0].id}))).status,422);
  approveSs(p,'SS 1');closeMeasurement(p);const again=await save(p,nextRevision);const current=(await again.json()).revision;
  assert.equal((await api(request('/publicar','POST',{workspaceId:p.id,expectedRevision:current,closureId:p.closures[0].id}))).status,409);
  assert.equal((await db.query('SELECT valor_medido::text AS total FROM public.boletins_medicao')).rows[0].total,'0.03');
});

test('exclusão do contrato remove apenas seus ambientes e modelos',async()=>{
  await db.query('DELETE FROM public.boletim_medicao_itens');await db.query('DELETE FROM public.boletins_medicao');await db.query('DELETE FROM public.contratos WHERE id=1');
  assert.equal((await db.query('SELECT count(*)::int AS n FROM bmm.workspaces')).rows[0].n,0);
  assert.equal((await db.query('SELECT count(*)::int AS n FROM bmm.sinapse_contracts')).rows[0].n,1);
});
