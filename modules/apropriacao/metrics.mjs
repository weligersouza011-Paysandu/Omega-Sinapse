import {D,normalize,timeSeconds,workDuration,isDate} from '../gerador-bm/client/measurement-common.mjs';

export const isMetricsPoint=point=>point?.origemMetrics?.sistema==='omega-metrics';
const personName=value=>normalize(value).replace(/[_\s]+/g,' ');
const registration=value=>/^\d+$/.test(String(value||'').trim())?String(BigInt(String(value).trim())):String(value||'').trim();

/** Metrics stores Excel durations as fractions of a day. Round float storage
 * noise to seconds, without treating 02:30 as the decimal number 2. */
export function horasMetrics(value,unit='excel'){
  if(value===null||value===undefined||value==='')return '0';
  const text=String(value).trim(),clock=text.match(/^(\d+):(\d{2})(?::(\d{2}))?$/);
  let result;
  if(clock){if(+clock[2]>59||+(clock[3]||0)>59)throw Error('Duração inválida recebida do Metrics.');result=D(clock[1]).plus(D(clock[2]).div(60)).plus(D(clock[3]||0).div(3600));}
  else {if(!/^\d+(?:[.,]\d+)?$/.test(text))throw Error('Duração inválida recebida do Metrics.');result=D(text.replace(',','.'));if(unit==='excel')result=result.mul(86400).toDecimalPlaces(0).div(3600);}
  if(!result.isFinite()||result.lt(0)||result.gt(24))throw Error('Duração fora do limite diário recebida do Metrics.');
  return result.toString();
}

export function jornadaMetrics(point,doc){
  const calendar=doc.calendario.find(d=>d.data===point.data),weekday=new Date(point.data+'T12:00:00Z').getUTCDay();
  const criterio=calendar?.feriado||['FER','FERIADO'].includes(normalize(calendar?.descricao))?'FER':weekday===0?'DOM':weekday===6?'SAB':'DN';
  const normal=criterio==='DN'?D(calendar?.horasNormais??(weekday===5?doc.configuracao.horasSexta:doc.configuracao.horasDia)):D(0);
  const {hours}=workDuration(timeSeconds(point.entrada1),timeSeconds(point.saida2),3600);
  const worked=hours||D(0);
  const fifty=criterio==='DN'?(worked.gt(normal)?worked.minus(normal):D(0)):criterio==='SAB'?worked:D(0);
  return {...point,intervalo:'01:00',normais:criterio==='DN'?(worked.lt(normal)?worked:normal).toString():'0',extra50:fifty.toString(),extra100:['DOM','FER'].includes(criterio)?worked.toString():'0',jornada:{criterio,horas:hours?.toString()??null,horasNormais:normal.toString(),calendario:!!calendar}};
}

/** Explicit corrections to a point's registration take precedence on later
 * synchronizations. Name matching never chooses among homonyms. */
export function vinculosMetrics(doc){
  const resources=new Set(doc.recursos.map(r=>String(r.matricula||r.id))),links={...(doc.integracoes?.metrics?.vinculos||{})},candidates=new Map();
  for(const p of doc.pontos)if(isMetricsPoint(p)&&resources.has(p.matricula)){
    const key=p.origemMetrics.chaveFuncionario;if(!candidates.has(key))candidates.set(key,new Set());candidates.get(key).add(p.matricula);
  }
  for(const [key,values]of candidates)if(values.size===1)links[key]=[...values][0];
  return links;
}

export function pontosDoMetrics(rows,doc,{inicio,fim,unidade='excel'}={}){
  if(!Array.isArray(rows)||rows.length>30000)throw Error('Resposta do Metrics inválida ou acima de 30 mil registros.');
  const resources=doc.recursos,links=vinculosMetrics(doc),used=new Set(),registros=[];
  for(const raw of rows){
    const data=String(raw.data_registro||'').slice(0,10);if(!isDate(data)||data<inicio||data>fim)throw Error('O Metrics retornou uma data fora do período solicitado.');
    const key=String(raw.chave_funcionario||'').trim();if(!key)throw Error('O Metrics retornou um colaborador sem identificação.');
    const sourceMat=String(raw.matricula||(/^MAT_/i.test(key)?key.slice(4):'')).trim();
    const known=links[key]&&resources.find(r=>String(r.matricula||r.id)===links[key]);
    const exact=sourceMat?resources.filter(r=>registration(r.matricula||r.id)===registration(sourceMat)):[];
    const names=resources.filter(r=>personName(r.nome)===personName(raw.nome_funcionario));
    const resource=known||(exact.length===1?exact[0]:null)||(!sourceMat&&names.length===1?names[0]:null);
    const matricula=resource?String(resource.matricula||resource.id):sourceMat?registration(sourceMat):'METRICS:'+key;
    const identity=matricula+'|'+data;if(used.has(identity))throw Error('Há mais de um ponto do Metrics para a mesma pessoa e data. Confira o RH antes de importar.');used.add(identity);
    const clock=value=>{const text=String(value??'').trim();return timeSeconds(text)!==null?(text.length===4||text.length===7?'0'+text:text):'';};
    registros.push(jornadaMetrics({matricula,data,nome:String(raw.nome_funcionario||''),funcao:String(raw.cargo||''),departamento:String(raw.departamento||''),entrada1:clock(raw.entrada1),saida1:'',entrada2:'',saida2:clock(raw.saida2),intervalo:'01:00',noturno:horasMetrics(raw.adicional_noturno,unidade),justificativa:normalize(raw.status),origemMetrics:{sistema:'omega-metrics',id:String(raw.id??''),chaveFuncionario:key,loteId:String(raw.lote_id||''),atualizadoEm:String(raw.atualizado_em||''),identificacao:resource?'identificada':'pendente',candidatos:!sourceMat&&!resource?names.map(r=>String(r.matricula||r.id)):[]}},doc));
  }
  return registros.sort((a,b)=>a.data.localeCompare(b.data)||a.matricula.localeCompare(b.matricula));
}
