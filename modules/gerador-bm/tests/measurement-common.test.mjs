import test from 'node:test';
import assert from 'node:assert/strict';
import * as common from '../client/measurement-common.mjs';
import * as bmm from '../client/core.mjs';
import * as native from '../../apropriacao/calculos.mjs';
import {nativeAppropriationDestination} from '../client/sinapse-appropriation.mjs';

test('apropriação e BMM usam a mesma precisão, soma e normalização',()=>{
  for(const name of ['D','sum','normalize'])assert.equal(bmm[name],common[name]);
  for(const name of ['D','normalize','timeSeconds','serialDate'])assert.equal(native[name],common[name]);
  const shares=common.allocateDecimal('1',['1','1','1']);
  assert.equal(common.sum(shares).toString(),'1');
  assert.equal(common.sum(common.allocateDecimal('100',['0','0','0'])).toString(),'100');
  assert.deepEqual(common.allocateDecimal('100',[]),[]);
});

test('horas extras usam as linhas próprias da QQP, sem misturar níveis I, II e III',()=>{
  const items=['I','II','III'].flatMap((level,i)=>[
    {codigo:`2.2.1.1.1.1.${i+5}`,descricao:`Montador de andaime ${level}`},
    {codigo:`2.2.1.2.1.1.${i+5}`,descricao:`Montador de   andaime ${level} - 50%`},
  ]);
  const codes=common.additionalCodes(items);
  for(let i=5;i<=7;i++)assert.equal(codes[`2.2.1.1.1.1.${i}`]['50'],`2.2.1.2.1.1.${i}`);
  items.push({codigo:'2.2.1.2.99',descricao:'Montador de andaime I - 50%'});
  assert.equal(common.findAdditionalItem(common.additionalItemIndex(items),items[0],'50'),null);
});

test('Auxiliar de Administrativo/Comprador usa os itens Hora 50% e Hora 100% da QQP',()=>{
  const descricao='Auxiliar de Administrativo/Comprador';
  const base={codigo:'1.1.4.1.1.1.2',descricao};
  const itens=[
    base,
    {codigo:'2.2.1.2.1.9.4',descricao:descricao+' - Hora 50%',preco:'46.52'},
    {codigo:'2.2.1.2.1.9.5',descricao:descricao+' - Hora 100%',preco:'62.03'},
  ];
  assert.deepEqual(common.additionalCodes(itens)[base.codigo],{'50':itens[1].codigo,'100':itens[2].codigo});
  assert.deepEqual(native.addonCatalog({itens})[base.codigo],{'50':'46.52','100':'62.03'});
  itens.push({codigo:'2.2.1.2.99',descricao:descricao+' - 50%'});
  assert.equal(common.findAdditionalItem(common.additionalItemIndex(itens),base,'50'),null);
});

test('horários atravessam a meia-noite e cada origem mantém sua política de leitura',()=>{
  const {D,timeSeconds,workDuration,nightSeconds,additionalHours}=common;
  assert.equal(timeSeconds('0.5'),null);assert.equal(timeSeconds('0.5',{excel:true}),43200);
  assert.equal(timeSeconds('25:00'),null);assert.equal(timeSeconds('07:70'),null);
  const duration=workDuration(22*3600,6*3600,3600);assert.equal(duration.hours.toString(),'7');
  assert.equal(nightSeconds(22*3600,duration.end,22*3600,5*3600),7*3600);
  assert.equal(additionalHours({kind:'DN',worked:11,normal:9})['50'].toString(),'2');
  assert.equal(additionalHours({kind:'DN',worked:2,normal:9,extraOnly:true})['50'].toString(),'2');
  assert.equal(additionalHours({kind:'DOM',worked:D(8),normal:0})['100'].toString(),'8');
});

test('o gerador só abre seções nativas válidas e uma competência determinada',()=>{
  assert.deepEqual(nativeAppropriationDestination({secao:'qqp',measurement:'027'}),{numero:'27',rota:'/medicao/apropriacao/qqp'});
  for(const input of [{secao:'../settings',measurement:'27'},{secao:'qqp',measurement:'0'},{secao:'qqp',measurement:'27/28'},{secao:'qqp'}])assert.equal(nativeAppropriationDestination(input),null);
});
