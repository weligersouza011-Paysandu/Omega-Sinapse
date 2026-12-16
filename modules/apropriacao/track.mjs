import {isDate,normalize,timeSeconds} from '../gerador-bm/client/measurement-common.mjs';
import {normalizarTag,extrairSs} from './referencias.mjs';
export function partesDoTrack(rows,doc,{inicio,fim}){
  if(!Array.isArray(rows)||rows.length>30000)throw Error('Resposta de partes diárias inválida.');
  const canonical=v=>/^\d+$/.test(String(v||'').trim())?String(BigInt(String(v).trim())):String(v||'').trim();
  const clock=v=>timeSeconds(v)!==null?String(v):'';
  return rows.map(raw=>{
    const data=String(raw.data||'').slice(0,10);if(!isDate(data)||data<inicio||data>fim)throw Error('O Track retornou uma parte diária fora do período solicitado.');
    const tag=normalizarTag(raw.tag);if(!tag)throw Error('O Track retornou uma parte diária sem TAG.');
    const operator=String(raw.operador||'').trim(),name=String(raw.funcionario||''),matches=doc.recursos.filter(r=>operator&&canonical(r.matricula||r.id)===canonical(operator)),names=doc.recursos.filter(r=>normalize(r.nome)===normalize(name));
    const resource=matches.length===1?matches[0]:!operator&&names.length===1?names[0]:null;
    return {data,tag,matricula:resource?String(resource.matricula||resource.id):/^\d+$/.test(operator)?canonical(operator):'',nome:name,descricao:String(raw.obra_ref?.nome||raw.obra||''),ss:extrairSs(raw.obra_ref?.nome||raw.obra||''),entrada:clock(raw.horario_entrada),saida:clock(raw.horario_saida),encarregado:String(raw.lideranca||''),statusAprovacao:String(raw.status_aprovacao||''),statusOperacional:String(raw.status_operacional||raw.status||''),pendenteRevisao:normalize(raw.status_aprovacao)!=='APROVADO'||normalize(raw.status_operacional||raw.status)!=='OPERACAO',origemTrack:{sistema:'omega-track',id:String(raw.id),relatorio:String(raw.numero_relatorio||raw.id_relatorio||''),obraId:String(raw.obra_id||'')},linha:'API'};
  }).sort((a,b)=>a.data.localeCompare(b.data)||a.tag.localeCompare(b.tag)||a.origemTrack.id.localeCompare(b.origemTrack.id));
}
