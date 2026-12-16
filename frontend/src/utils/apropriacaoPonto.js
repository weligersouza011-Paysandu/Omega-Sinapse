import {D,normalize,timeSeconds,workDuration} from '../../../modules/gerador-bm/client/measurement-common.mjs';
import {modeloDiario,ROTULOS_DIARIO} from '../../../modules/apropriacao/fluxo-diario.mjs';
import {isMetricsPoint} from '../../../modules/apropriacao/metrics.mjs';

export const FILTROS_PONTO=[
  ['all','Todos os registros'],['pending','Com pendências'],['ok','Sem pendências'],
  ['clock','Horários incompletos ou inválidos'],['unallocated','Presentes sem apropriação'],
  ['review','Aguardando revisão ou aprovação'],['identity','Efetivo / QQP a conferir'],
  ['duplicate','Pontos duplicados'],['calendar','Calendário / período a conferir'],
  ['calculation','Erros ou avisos de cálculo'],['noclock','Sem batidas'],
];
export const SITUACOES_PONTO={...ROTULOS_DIARIO,excluded:'Excluído da apropriação do dia'};
const pair=(mat,date)=>JSON.stringify([mat,date]);
const hours=value=>{try{return D(value);}catch{return D(NaN);}};

/** Read-only review of the point records. Daily status and pending approvals use
 * the same model as the daily grid; this never changes hours or billing rules. */
export function conferirPontos(doc,calc){
  const resources=new Map(doc.recursos.map(r=>[String(r.matricula||r.id),r]));
  const items=new Set(doc.itens.map(i=>i.codigo)),calendar=new Set(doc.calendario.map(d=>d.data));
  const dates=new Set(doc.pontos.map(p=>p.data)),daily=new Map(),counts=new Map(),diagnostics=new Map();
  // A malformed imported total should remain inspectable in this screen.
  const modelDoc={...doc,pontos:doc.pontos.map(p=>hours(p.normais).isFinite()?p:{...p,normais:'0'})};
  for(const date of dates)for(const row of modeloDiario(modelDoc,date,calc).todos)daily.set(pair(row.matricula,date),row);
  for(const p of doc.pontos){const key=pair(p.matricula,p.data);counts.set(key,(counts.get(key)||0)+1);}
  for(const issue of calc?.diagnosticos||[]){
    if(!issue.matricula)continue;
    const key=pair(issue.matricula,issue.data||'');if(!diagnostics.has(key))diagnostics.set(key,[]);diagnostics.get(key).push(issue.mensagem);
  }
  return doc.pontos.map(point=>{
    const key=pair(point.matricula,point.data),resource=resources.get(point.matricula),row=daily.get(key);
    const excluded=!row&&doc.fluxoDiario?.dias?.[point.data]?.decisoes?.[point.matricula]?.excluido;
    const state=excluded?'excluded':row?.estado||'control',tags=new Set(),reasons=new Set();
    const issue=(tag,message)=>{tags.add(tag);reasons.add(message);};
    const metrics=isMetricsPoint(point),clockFields=metrics?['entrada1','saida2']:['entrada1','saida1','entrada2','saida2'];
    const hasClock=clockFields.some(k=>String(point[k]??'').trim()!==''),status=normalize(point.justificativa);
    const expected=hasClock||row?.presente||status==='PRESENTE'||hours(point.normais).gt(0);
    if(!hasClock)tags.add('noclock');
    const start=timeSeconds(point.entrada1),end=timeSeconds(metrics?point.saida2:point.saida2||point.saida1);
    if(expected){
      if(!point.entrada1||!(metrics?point.saida2:point.saida2||point.saida1))issue('clock',metrics?'Confira Entrada 1 e Saída 2.':'Entrada ou saída não informada.');
      if(clockFields.some(k=>point[k]!==undefined&&point[k]!==null&&point[k]!==''&&timeSeconds(point[k])===null))issue('clock','Há uma batida com horário inválido.');
      if(start!==null&&end!==null){
        const interval=metrics?3600:point.intervalo?timeSeconds(point.intervalo):0;
        const duration=workDuration(start,end,interval).hours;
        if(duration===null||duration.lte(0))issue('clock','Confira a duração da jornada e o intervalo.');
      }
    }else if(!status)issue('clock','Sem batidas e sem justificativa.');
    for(const [field,label]of [['normais','horas normais'],['extra50','HE 50%'],['extra100','HE 100%'],['noturno','adicional noturno']]){
      if(point[field]===undefined||point[field]===null||point[field]==='')continue;
      const value=hours(point[field]);if(!value.isFinite()||value.lt(0)||value.gt(24))issue('clock',`Total de ${label} inválido.`);
    }
    if(!resource)issue('identity','Matrícula sem vínculo com o efetivo.');
    else if(!items.has(resource.codigoItem))issue('identity','Item QQP do recurso não localizado.');
    if(counts.get(key)>1)issue('duplicate','Mais de um ponto para a mesma matrícula e data.');
    if(!calendar.has(point.data))issue('calendar','Data não encontrada no calendário.');
    if(point.data<doc.configuracao.inicio||point.data>doc.configuracao.fim)issue('calendar','Data fora da competência.');
    if(!excluded&&row?.presente&&!row.registros.length)issue('unallocated','Presença sem lançamento aprovado.');
    if(!excluded&&['review','selected','suggested','operator'].includes(state))issue('review',state==='review'?'Confira as fontes e o lançamento do dia.':'Destino aguardando aprovação.');
    if(!excluded&&row?.conflito)for(const motivo of row.revisao)issue('review',motivo.mensagem);
    for(const message of [...(diagnostics.get(key)||[]),...(diagnostics.get(pair(point.matricula,''))||[])])issue('calculation',message);
    return {...point,nome:resource?.nome||point.nome||point.matricula,funcao:resource?.funcao||point.funcao||'',departamento:point.departamento||resource?.departamento||'',
      origemPonto:metrics?'Omega-Metrics':point.origem!==undefined||point.linha!==undefined?'Planilha':'Manual',
      estado:state,situacao:SITUACOES_PONTO[state],ss:row?.ss||'',pendencias:[...reasons],tags:[...tags],temPendencias:reasons.size>0};
  });
}

export function filtrarPontos(rows,{matricula='',busca='',data='',pendencia='all',situacao='',departamento='',justificativa=''}={}){
  const query=normalize(busca);
  return rows.filter(row=>(!matricula||row.matricula===matricula)&&(!data||row.data===data)&&(!situacao||row.estado===situacao)
    &&(!departamento||(departamento==='__sem__'?!row.departamento:row.departamento===departamento))
    &&(!justificativa||(justificativa==='__sem__'?!row.justificativa:row.justificativa===justificativa))
    &&(pendencia==='all'||pendencia==='pending'&&row.temPendencias||pendencia==='ok'&&!row.temPendencias||row.tags.includes(pendencia))
    &&(!query||normalize([row.matricula,row.nome,row.funcao,row.departamento,row.ss,row.justificativa,row.origemPonto,...row.pendencias].join(' ')).includes(query)));
}
