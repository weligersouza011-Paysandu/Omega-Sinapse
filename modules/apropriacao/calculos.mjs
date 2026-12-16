import {isMetricsPoint,jornadaMetrics} from './metrics.mjs';
import {D,sum,normalize,isDate,serialDate,timeSeconds,timeText,nightSeconds,workDuration,additionalHours,allocateDecimal,additionalItemIndex,findAdditionalItem,additionalCodes} from '../gerador-bm/client/measurement-common.mjs';
import {pendenciasDoFluxo} from './fluxo-diario.mjs';
export {D,normalize,isDate,serialDate,timeSeconds,timeText} from '../gerador-bm/client/measurement-common.mjs';
export const isEquipment=(resource,item)=>normalize(resource?.tipo||item?.tipo).includes('EQUIP')||String(item?.codigo||'').startsWith('2.1');
export const isServiceOrder=value=>/^(?:SS\s*\d+\/\d{2,4}|(?:SS\s*)?SF\s*\d+|\d+(?:\s*-.*)?)$/i.test(String(value||'').trim());
export const isExcluded=value=>/^(DESMOB|MANUTEN|JUSTIFICADO|FALTA$|FERIAS$|INSS$|ABONO$|FOLGA|DECLARACAO$|AUSENTE$|DEMITIDO$)/.test(normalize(value));

export function defaultCalendar(start,end){
  const days=[];if(!isDate(start)||!isDate(end)||start>end||Date.parse(end)-Date.parse(start)>92*86400000)return days;
  for(let date=start;date<=end;date=new Date(Date.parse(date+'T00:00:00Z')+86400000).toISOString().slice(0,10)){
    const day=new Date(date+'T12:00:00Z').getUTCDay();days.push({data:date,descricao:['DOM','SEG','TER','QUA','QUI','SEX','SÁB'][day],horasNormais:day===0||day===6?'0':day===5?'8':'9',feriado:false});
  }
  return days;
}

export function emptyDocument({numero='1',inicio='',fim='',itens=[],recursos=[],ss=[]}={}){
  const calendario=defaultCalendar(inicio,fim);
  return {schema:1,configuracao:{numero:String(numero),inicio,fim,diasBase:String(calendario.filter(d=>D(d.horasNormais).gt(0)).length||''),horasDia:'9',horasSexta:'8',noturnoInicio:'22:00',noturnoFim:'05:00',empresa:'Ômega Serviços e Montagens Industriais'},itens,recursos,ss,calendario,pontos:[],lancamentos:[],tarifasAdicionais:{},origem:null};
}

export function validateDocument(doc){
  if(doc?.schema!==1||!doc.configuracao||!Array.isArray(doc.lancamentos)||!Array.isArray(doc.recursos)||!Array.isArray(doc.itens)||!Array.isArray(doc.calendario)||!Array.isArray(doc.pontos))throw Error('Apropriação não reconhecida.');
  if(doc.lancamentos.length>50000||doc.pontos.length>100000||doc.recursos.length>15000||doc.itens.length>15000||doc.calendario.length>366)throw Error('A apropriação excede os limites de registros.');
  const c=doc.configuracao;
  if(!/^[1-9]\d{0,5}$/.test(String(c.numero))||!isDate(c.inicio)||!isDate(c.fim)||c.inicio>c.fim||Date.parse(c.fim)-Date.parse(c.inicio)>92*86400000)throw Error('Informe o número e um período válido de até 93 dias.');
  for(const field of ['diasBase','horasDia','horasSexta'])if(!D(c[field]).isFinite()||D(c[field]).isNegative()||D(c[field]).gt(field==='diasBase'?366:24))throw Error('Confira os dias-base e as jornadas de trabalho.');
  if(timeSeconds(c.noturnoInicio)===null||timeSeconds(c.noturnoFim)===null)throw Error('Confira o intervalo do adicional noturno.');
  for(const day of doc.calendario)if(!isDate(day.data)||!D(day.horasNormais).isFinite()||D(day.horasNormais).isNegative()||D(day.horasNormais).gt(24))throw Error('Há um dia ou jornada inválida no calendário.');
  for(const prices of Object.values(doc.tarifasAdicionais||{}))for(const value of Object.values(prices))if(!D(value).isFinite()||D(value).isNegative()||D(value).gt('1e12'))throw Error('Há uma tarifa de adicional inválida.');
  for(const point of doc.pontos)if(!point.matricula||!isDate(point.data))throw Error('Confira as matrículas e datas do ponto.');
  for(const collection of [doc.lancamentos,doc.recursos,doc.pontos])if(new Set(collection.map(r=>r.id)).size!==collection.length||collection.some(r=>typeof r.id!=='string'||!r.id||r.id.length>150))throw Error('Há identificações de registros ausentes ou repetidas.');
  if(new Set(doc.recursos.map(r=>r.matricula||r.id)).size!==doc.recursos.length)throw Error('Há matrículas ou TAGs repetidas no efetivo.');
  if(new Set(doc.calendario.map(d=>d.data)).size!==doc.calendario.length)throw Error('Há datas repetidas no calendário.');
  if(new Set(doc.itens.map(i=>i.codigo)).size!==doc.itens.length)throw Error('Há códigos repetidos na QQP da apropriação.');
  for(const item of doc.itens)if(!item.codigo||String(item.codigo).length>120||!D(item.preco).isFinite()||D(item.preco).isNegative()||D(item.preco).gt('1e12')||!D(item.quantidade).isFinite())throw Error('Item da QQP com código, quantidade ou preço inválido.');
  for(const row of doc.lancamentos){
    if(typeof row.matricula!=='string'||row.matricula.length>120||typeof row.ss!=='string'||row.ss.length>160||!isDate(row.data))throw Error('Confira a matrícula, a data e a SS dos lançamentos.');
    for(const value of [row.proporcional,...Object.values(row.adicionais||{})])if(value!==null&&value!==undefined&&value!==''&&(!D(value).isFinite()||D(value).isNegative()||D(value).gt('1e9')))throw Error('Há uma quantidade ou adicional inválido.');
    if(row.horasTrabalhadas!==undefined&&row.horasTrabalhadas!==null&&row.horasTrabalhadas!==''&&(!D(row.horasTrabalhadas).isFinite()||D(row.horasTrabalhadas).isNegative()||D(row.horasTrabalhadas).gt(24)))throw Error('Há uma jornada manual inválida.');
    if(row.rateioDiario&&(!D(row.rateioDiario.percentual).isFinite()||D(row.rateioDiario.percentual).lte(0)||D(row.rateioDiario.percentual).gt(100)))throw Error('Percentual do rateio diário inválido.');
  }
  const shares=new Map();for(const row of doc.lancamentos.filter(r=>r.rateioDiario)){const key=JSON.stringify([row.matricula,row.data,row.rateioDiario.grupo]);shares.set(key,(shares.get(key)||D(0)).plus(row.rateioDiario.percentual));}for(const value of shares.values())if(value.minus(100).abs().gt('.000001'))throw Error('A divisão diária precisa somar 100%.');
  return doc;
}

export function addonCatalog(doc,index=additionalItemIndex(doc.itens)){
  const result=Object.fromEntries(Object.entries(doc.tarifasAdicionais||{}).map(([code,prices])=>[code,{...prices}]));
  for(const item of doc.itens)for(const kind of ['20','30','50','100']){
    const extra=findAdditionalItem(index,item,kind);
    if(extra){result[item.codigo]??={};if(result[item.codigo][kind]===undefined)result[item.codigo][kind]=extra.preco;}
  }return result;
}

/** Resolve only actual contractual codes; never manufacture an additional item. */
export function measurementCatalog(doc){
  const items=doc.itens.map(item=>({...item})),index=additionalItemIndex(items),rates=addonCatalog(doc,index),prices=new Map();
  for(const base of items)for(const kind of ['20','30','50','100']){
    if(rates[base.codigo]?.[kind]===undefined)continue;
    const extra=findAdditionalItem(index,base,kind);
    if(!extra)continue;
    const code=extra.codigo,price=rates[base.codigo][kind];
    if(prices.has(code)&&!D(prices.get(code)).eq(price))throw Error(`O adicional ${code} tem tarifas diferentes para a mesma função. Confira a QQP e as tarifas.`);
    prices.set(code,price);
  }
  for(const item of items)if(prices.has(item.codigo))item.preco=prices.get(item.codigo);
  return items;
}

export function calculateDocument(doc){
  const items=new Map(doc.itens.map(i=>[i.codigo,i])),resources=new Map(doc.recursos.map(r=>[String(r.matricula||r.id),r])),days=new Map(doc.calendario.map(d=>[d.data,d])),rates=addonCatalog(doc),groups=new Map(),duplicates=new Map(),diagnostics=[];
  const codes=additionalCodes(doc.itens);
  const base=D(doc.configuracao.diasBase),baseValid=base.isFinite()&&base.gt(0)&&base.lte(366);
  const pointMap=new Map();for(const point of doc.pontos){const key=JSON.stringify([point.matricula,point.data]);if(!pointMap.has(key))pointMap.set(key,point);}
  if(!baseValid)diagnostics.push({tipo:'erro',destino:'calendario',mensagem:'Informe os dias-base do período.'});
  const lines=doc.lancamentos.map((row,index)=>{
    const resource=resources.get(row.matricula),item=items.get(row.codigoItem||resource?.codigoItem),equipment=isEquipment(resource,item);
    const day=new Date(row.data+'T12:00:00Z').getUTCDay(),calendar=days.get(row.data);let criterion=row.criterio||((calendar?.feriado||normalize(calendar?.descricao)==='FER')?'FER':day===0?'DOM':day===6?'SAB':'DN');
    let normal=criterion==='DN'?D(calendar?.horasNormais??(day===5?doc.configuracao.horasSexta:doc.configuracao.horasDia)):D(0);
    const point=pointMap.get(JSON.stringify([row.matricula,row.data])),metrics=row.usarPonto&&!equipment&&isMetricsPoint(point)?jornadaMetrics(point,doc):null;
    if(metrics){criterion=metrics.jornada.criterio;normal=D(metrics.jornada.horasNormais);}
    const entrada=row.usarPonto&&point?point.entrada1:row.entrada,saida=row.usarPonto&&point?(point.saida2||point.saida1):row.saida;
    const intervalo=metrics?'01:00':row.intervalo;
    const start=timeSeconds(entrada),exit=timeSeconds(saida),lunch=timeSeconds(intervalo||'00:00');
    let {hours:worked,end}=workDuration(start,exit,lunch);
    if(!metrics&&row.horasTrabalhadas!==undefined&&row.horasTrabalhadas!==null&&row.horasTrabalhadas!=='')worked=D(row.horasTrabalhadas);
    const explicit=row.proporcional!==undefined&&row.proporcional!==null&&row.proporcional!=='';
    let proportional=explicit?D(row.proporcional):criterion==='DN'&&!isExcluded(row.ss)&&(equipment||worked?.gt(0))&&baseValid?D(1).div(base):D(0);
    const from=timeSeconds(doc.configuracao.noturnoInicio),to=timeSeconds(doc.configuracao.noturnoFim);
    const addons=additionalHours({kind:criterion,worked,normal,equipment:equipment||!worked,nightEnabled:!!row.noturno,periculosidade:!!row.periculosidade,night:start!==null&&end!==null&&from!==null&&to!==null?D(nightSeconds(start,end,from,to)).div(3600):0});
    for(const kind of ['20','30','50','100'])if(row.adicionais?.[kind]!==undefined&&row.adicionais[kind]!==null&&row.adicionais[kind]!=='')addons[kind]=D(row.adicionais[kind]);
    if(metrics){addons['20']=D(metrics.noturno);addons['50']=D(metrics.extra50);addons['100']=D(metrics.extra100);}
    if(isExcluded(row.ss)&&!explicit){proportional=D(0);for(const kind of ['20','30','50','100'])if(row.adicionais?.[kind]===undefined||row.adicionais[kind]===null||row.adicionais[kind]==='')addons[kind]=D(0);}
    const issues=[];
    if(row.pontoMetrics&&row.usarPonto&&!point&&!row.controle)issues.push({tipo:'erro',destino:'ponto',mensagem:'O ponto desta pessoa foi removido do Metrics. Confira a fonte antes de aprovar.'});
    if(metrics&&!row.controle&&(worked===null||!metrics.jornada.calendario))issues.push({tipo:'erro',destino:metrics.jornada.calendario?'ponto':'calendario',mensagem:'Ponto do Metrics: confira Entrada 1, Saída 2 e o calendário da data.'});
    if(!resource&&!row.controle)issues.push({tipo:'erro',destino:'efetivo',mensagem:'Matrícula/TAG não cadastrada no efetivo.'});
    if(!item&&!row.controle)issues.push({tipo:'erro',destino:row.codigoItem?'lancamentos':'efetivo',mensagem:'Item da QQP não definido.'});
    if(row.origemDiaria&&item&&!row.controle&&!normalize(item.unidade).includes('MES'))issues.push({tipo:'erro',destino:'qqp',codigoItem:item.codigo,mensagem:'O item base do cadastro precisa ser mensal. Confira a unidade na QQP.'});
    if(!row.ss)issues.push({tipo:'erro',destino:'detalhe',mensagem:'Informe a SS ou justificativa.'});
    if(row.data<doc.configuracao.inicio||row.data>doc.configuracao.fim)issues.push({tipo:'erro',destino:'calendario',mensagem:'Data fora do período da apropriação.'});
    if(!equipment&&!row.controle&&!isExcluded(row.ss)&&worked===null)issues.push({tipo:explicit?'aviso':'erro',destino:row.usarPonto?'ponto':'lancamentos',mensagem:explicit?'Horário ausente; proporcional explícito preservado.':'Informe os horários ou um proporcional explícito.'});
    if([entrada,saida,row.intervalo].some(v=>v&&timeSeconds(v)===null))issues.push({tipo:'erro',destino:row.usarPonto&&point&&timeSeconds(row.intervalo||'00:00')!==null?'ponto':'lancamentos',mensagem:'Horário inválido.'});
    if(!equipment&&!row.controle&&!isExcluded(row.ss)&&!calendar)issues.push({tipo:'erro',destino:'calendario',mensagem:'Data sem calendário cadastrado.'});
    const prices=Object.fromEntries(['20','30','50','100'].map(kind=>[kind,D(rates[item?.codigo]?.[kind])]));
    for(const kind of ['20','30','50','100'])if(addons[kind].gt(0)&&rates[item?.codigo]?.[kind]===undefined)issues.push({tipo:'erro',destino:item?'qqp':'efetivo',codigoItem:item?.codigo,mensagem:`Adicional ${kind}% sem tarifa cadastrada.`});
    if(row.rateioDiario){const share=D(row.rateioDiario.percentual).div(100);proportional=proportional.mul(share);if(worked)worked=worked.mul(share);for(const k of ['20','30','50','100'])addons[k]=addons[k].mul(share);}
    if(row.controle||row.aprovado===false){proportional=D(0);for(const k of ['20','30','50','100'])addons[k]=D(0);if(row.aprovado===false)issues.push({tipo:'erro',destino:'detalhe',mensagem:'Lançamento aguardando aprovação na apropriação do dia.'});}
    const identity=JSON.stringify([row.matricula,row.data,row.ss,row.codigoItem||'',row.entrada,row.saida,row.intervalo,row.proporcional,row.adicionais]);
    if(duplicates.has(identity))issues.push({tipo:'aviso',mensagem:`Lançamento igual à linha ${duplicates.get(identity)}.`});else duplicates.set(identity,index+2);
    const line={id:row.id,linha:index+2,linhaOrigem:row.origem?.linha||null,matricula:row.matricula,nome:resource?.nome||row.matricula,funcao:item?.descricao||resource?.funcao||'',codigoItem:item?.codigo||row.codigoItem||resource?.codigoItem||'',tipo:equipment?'EQUIPAMENTOS':resource?.tipo||item?.tipo||'MOD',data:row.data,ss:row.ss,entrada,saida,intervalo,criterio:criterion,horas:worked,horasNormais:normal,proporcional:proportional,adicionais:addons,codigosAdicionais:codes[item?.codigo]||{},precos:prices,preco:D(item?.preco),explicit:explicit||!!row.rateioDiario,issues};
    const groupKey=JSON.stringify([row.matricula,row.data]);if(!groups.has(groupKey))groups.set(groupKey,[]);groups.get(groupKey).push(line);
    return line;
  });
  // A new split person/day receives one daily fraction, allocated by worked hours.
  for(const group of groups.values()){
    const auto=group.filter(l=>!l.explicit&&l.proporcional.gt(0));
    if(auto.length>1&&baseValid){const shares=allocateDecimal(D(1).div(base),auto.map(l=>l.horas||0));auto.forEach((l,index)=>{l.proporcional=shares[index];});}
  }
  const ss=new Map(),resourcesSummary=new Map(),daySummary=new Map();
  for(const line of lines){
    line.valorNormal=line.proporcional.mul(line.preco);
    line.valoresAdicionais=Object.fromEntries(['20','30','50','100'].map(kind=>[kind,line.adicionais[kind].mul(line.precos[kind])]));
    line.total=line.valorNormal.plus(sum(Object.values(line.valoresAdicionais)));
    for(const issue of line.issues)diagnostics.push({...issue,id:line.id,linha:line.linha,matricula:line.matricula,data:line.data,ss:line.ss});
    for(const [map,key]of [[ss,line.ss],[resourcesSummary,line.matricula],[daySummary,line.data]]){
      if(!map.has(key))map.set(key,{chave:key,linhas:0,horas:D(0),proporcional:D(0),total:D(0)});
      const result=map.get(key);result.linhas++;result.horas=result.horas.plus(line.horas||0);result.proporcional=result.proporcional.plus(line.proporcional);result.total=result.total.plus(line.total);
    }
  }
  const summary={lancamentos:lines.length,recursos:new Set(lines.map(l=>l.matricula)).size,ss:[...ss.keys()].filter(isServiceOrder).length,horas:sum(lines.map(l=>l.horas||0)),proporcional:sum(lines.map(l=>l.proporcional)),valorNormal:sum(lines.map(l=>l.valorNormal)),total:sum(lines.map(l=>l.total)),adicionais:Object.fromEntries(['20','30','50','100'].map(kind=>[kind,sum(lines.map(l=>l.adicionais[kind]))])),valorMedivel:sum(lines.filter(l=>isServiceOrder(l.ss)&&!isExcluded(l.ss)).map(l=>l.total)),erros:diagnostics.filter(d=>d.tipo==='erro').length,avisos:diagnostics.filter(d=>d.tipo==='aviso').length};
  const originalById=new Map(doc.lancamentos.map(r=>[r.id,r]));
  diagnostics.push(...pendenciasDoFluxo(doc,{linhas:lines,diagnosticos:diagnostics}));summary.erros=diagnostics.filter(d=>d.tipo==='erro').length;
  const parity=lines.filter(l=>originalById.get(l.id)?.origem?.total!==undefined).map(l=>{const row=originalById.get(l.id);return {id:l.id,linhaOrigem:row.origem.linha,original:String(row.origem.total),calculado:l.total.toString(),diferenca:l.total.minus(row.origem.total).toString()};});
  const present=doc.pontos.map(point=>{const entries=groups.get(JSON.stringify([point.matricula,point.data]))||[],resource=resources.get(point.matricula),hasClock=!!point.entrada1;return {id:point.id,matricula:point.matricula,nome:resource?.nome||point.nome||point.matricula,data:point.data,justificativa:point.justificativa,apontamentos:entries.length,ss:[...new Set(entries.map(l=>l.ss))].join(', '),total:sum(entries.map(l=>l.total)),situacao:entries.length?'APROPRIADO':hasClock?'SEM APROPRIAR':'SEM PONTO'};});
  return JSON.parse(JSON.stringify({resumo:summary,linhas:lines.map(({explicit,issues,...line})=>line),diagnosticos:diagnostics,porSs:[...ss.values()],porRecurso:[...resourcesSummary.values()],porDia:[...daySummary.values()],presenca:present,comparacao:{linhas:parity.length,original:sum(parity.map(l=>l.original)),calculado:sum(parity.map(l=>l.calculado)),divergencias:parity.filter(l=>D(l.diferenca).abs().gt('.01'))}}));
}

/** Portable input for the existing BMM engine, without creating an intermediate XLSX. */
export function measurementWorkbook(doc,calculated=calculateDocument(doc)){
  const sheets={'APROPRIAÇÃO':{},'CALENDARIO':{},'EFETIVO 5':{},'QQP TAC3':{}};
  const cell=value=>({v:value??'',t:typeof value==='number'?'n':'str',formula:false});
  const put=(name,col,row,value)=>{sheets[name][col+row]=cell(value);};
  calculated.linhas.forEach((line,index)=>{
    const row=doc.lancamentos[index],r=index+2,resource=doc.recursos.find(i=>String(i.matricula||i.id)===row.matricula);
    if(row.controle||row.aprovado===false)return;
    for(const [col,value]of Object.entries({C:row.matricula,D:resource?.nome||'',E:line.funcao,F:serialDate(row.data),H:line.entrada,I:line.saida,J:line.intervalo,K:line.criterio,L:row.ss,P:line.adicionais['20'],Q:line.adicionais['30'],R:line.adicionais['50'],S:line.adicionais['100'],T:line.horas??'',U:line.proporcional,X:line.horasNormais,AD:line.codigoItem,AE:line.funcao,AF:line.tipo}))put('APROPRIAÇÃO',col,r,value);
  });
  put('CALENDARIO','F',7,doc.configuracao.diasBase);doc.calendario.forEach((day,index)=>{put('CALENDARIO','B',index+9,serialDate(day.data));put('CALENDARIO','F',index+9,day.horasNormais);});
  doc.recursos.forEach((resource,index)=>{put('EFETIVO 5','A',index+2,resource.matricula||resource.id);put('EFETIVO 5','E',index+2,resource.codigoItem);});
  measurementCatalog(doc).forEach((item,index)=>{for(const [col,value]of Object.entries({B:item.codigo,K:item.descricao,L:item.unidade,R:item.quantidade,S:item.preco}))put('QQP TAC3',col,index+11,value);});
  return {names:Object.keys(sheets),sheets,busPivotDefaults:null};
}
