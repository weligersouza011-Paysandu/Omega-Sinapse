import {isMetricsPoint,jornadaMetrics} from './metrics.mjs';
import {D,sum,normalize as norm,allocateDecimal} from '../gerador-bm/client/measurement-common.mjs';
const uniq=values=>[...new Set(values.filter(Boolean))];
const control=v=>/^(FALTA|FERIAS|INSS|ABONO|FOLGA|ATESTADO|DECLARACAO|AUSENTE|DEMITIDO|DESMOB|MANUTEN|JUSTIFICADO)/.test(norm(v));
const group=rows=>{const map=new Map();for(const r of rows){const key=String(r.matricula||r.tag||'');if(!map.has(key))map.set(key,[]);map.get(key).push(r);}return map;};
export const ROTULOS_DIARIO={suggested:'Sugestão RDO',operator:'Sugestão da parte',missing:'SS a definir',selected:'SS selecionada',review:'Revisar',approved:'Aprovado',control:'Controle'};
export const FONTES_DIARIO={ponto:'Ponto tratado',partes:'Partes diárias · Omega-Track',rdo:'RDO / Frente de serviço'};
export function modeloDiario(doc,data,calculo){
  const day=doc.fluxoDiario?.dias?.[data]||{},sources=day.fontes||{},resources=new Map(doc.recursos.map(r=>[String(r.matricula||r.id),r]));
  const points=group(doc.pontos.filter(r=>r.data===data).map(p=>isMetricsPoint(p)?jornadaMetrics(p,doc):p));
  const entries=group(doc.lancamentos.filter(r=>r.data===data));
  const fronts=group((sources.rdo?.registros||[]).filter(r=>r.grupo==='frente'));
  const unmapped=group((sources.rdo?.registros||[]).filter(r=>r.grupo==='sem'));
  const parts=group(sources.partes?.registros||[]);
  const vehicleParts=group((sources.partes?.registros||[]).filter(r=>r.tag).map(r=>({...r,matricula:r.tag})));
  const vehicleRdo=group((sources.rdo?.registros||[]).filter(r=>r.grupo==='equip').map(r=>({...r,matricula:r.tag})));
  const equipment=key=>norm(resources.get(key)?.tipo).includes('EQUIP')||String(resources.get(key)?.codigoItem||'').startsWith('2.1')||vehicleParts.has(key)||vehicleRdo.has(key);
  const calculated=new Map((calculo?.linhas||[]).map(r=>[r.id,r]));
  const errors=group((calculo?.diagnosticos||[]).filter(r=>!r.fluxoDiario&&r.tipo==='erro'&&r.data===data));
  const last=new Map(Object.entries(doc.fluxoDiario?.ultimasSs||{}));
  for(const row of [...doc.lancamentos].filter(r=>r.data<data&&r.aprovado!==false&&!r.controle&&r.ss&&!control(r.ss)).sort((a,b)=>a.data.localeCompare(b.data)))last.set(row.matricula,row.ss);
  const keys=uniq([...points.keys(),...entries.keys(),...fronts.keys(),...parts.keys(),...vehicleParts.keys(),...vehicleRdo.keys()]);
  const rows=keys.filter(key=>key&&(!day.decisoes?.[key]?.excluido||entries.has(key))).map(key=>{
    const eq=equipment(key),base=resources.get(key),p=points.get(key)||[],l=entries.get(key)||[],r=eq?vehicleRdo.get(key)||[]:fronts.get(key)||[],t=eq?vehicleParts.get(key)||[]:parts.get(key)||[];
    const point=p[0],codes=uniq(r.map(x=>x.ss)),partCodes=uniq(t.map(x=>x.ss)),stored=uniq(l.map(x=>x.ss));
    const present=eq||(!control(point?.justificativa)&&!!(point?.entrada1||D(point?.normais).gt(0)||norm(point?.justificativa)==='PRESENTE'))||(!point&&l.length>0&&!l.every(x=>control(x.ss)));
    const revisao=[];
    const motivo=(destino,mensagem,codigoItem)=>{
      if(!revisao.some(m=>m.destino===destino&&m.mensagem===mensagem&&m.codigoItem===codigoItem))revisao.push({destino,mensagem,codigoItem});
    };
    for(const parte of t.filter(x=>x.pendenteRevisao)){
      const status=[parte.statusAprovacao,parte.statusOperacional].filter(Boolean).join(' / ');
      motivo('detalhe',`Parte diária ${parte.origemTrack?.relatorio||''} pendente de conferência${status?' ('+status+')':''}.`.replace('  ',' '));
    }
    if(isMetricsPoint(point)){
      if(!base)motivo('ponto','A matrícula do ponto do Metrics não está vinculada ao efetivo.');
      if(present&&!point.jornada.calendario)motivo('calendario','A data do ponto está fora do calendário cadastrado.');
      if(present&&point.jornada.horas===null)motivo('ponto','Confira Entrada 1 e Saída 2. As batidas precisam cobrir a hora de intervalo.');
    }
    if(p.length>1)motivo('ponto',`Há ${p.length} registros de ponto para esta matrícula no dia.`);
    if(!eq&&!present&&(r.length||t.length))motivo('ponto',point?`O ponto indica ${point.justificativa||'ausência de batidas'}, mas há atividade registrada.`:'Há atividade registrada sem ponto para esta matrícula no dia.');
    if(r.length>1)motivo('detalhe',`Há ${r.length} registros no RDO${codes.length?' ('+codes.join(', ')+')':''}.`);
    if(eq&&t.length>1)motivo('detalhe',`Há ${t.length} partes diárias para a mesma TAG.`);
    const destinosFonte=uniq([...codes,...partCodes]);
    if(eq&&!destinosFonte.length)motivo('detalhe','Equipamento sem SS identificada no RDO ou nas partes diárias.');
    if(eq?destinosFonte.length>1:partCodes.length>1||codes.length&&partCodes.some(c=>!codes.includes(c)))
      motivo('detalhe',`As fontes indicam SS diferentes (${destinosFonte.join(', ')}).`);
    const conflict=revisao.length>0;
    const kind=conflict?'review':!present?'control':codes.length===1?'suggested':partCodes.length===1?'operator':'missing';
    let state=l.length?(l.some(x=>x.aprovado===false)?'review':l.every(x=>x.controle||control(x.ss))?'control':errors.has(key)?'review':'approved'):kind;
    const decision=day.decisoes?.[key],ssEscolhida=decision?.ssEscolhida||'';if(decision?.controle)state='control';else if(ssEscolhida&&!conflict)state='selected';
    const normal=point?.normais??l.map(x=>calculated.get(x.id)?.horasNormais).find(Boolean)??null;
    if(state==='review'){
      for(const erro of errors.get(key)||[]){
        if(erro.destino)motivo(erro.destino,erro.mensagem,erro.codigoItem);
      }
      if(!revisao.length)motivo('detalhe','Lançamento aguardando conferência e aprovação.');
    }
    return {id:key,matricula:key,data,revisao,equipamento:eq,base,ponto:point,pontos:p,registros:l,rdo:r,partes:t,semFrente:unmapped.get(key)||[],presente:!!present,conflito:conflict,kind:ssEscolhida?'selected':kind,estado:state,codigos:codes,codigosPartes:partCodes,ssEscolhida,ss:ssEscolhida||stored.join(' + ')||codes.join(' / ')||partCodes.join(' / '),ultimaSs:last.get(key)||'',nome:base?.nome||point?.nome||r[0]?.nome||t[0]?.nome||key,funcao:base?.funcao||point?.funcao||'',departamento:point?.departamento||base?.departamento||'',tipo:eq?'EQP':base?.tipo||'—',horasNormais:normal,valor:sum(l.map(x=>calculated.get(x.id)?.total||0)).toString(),motivo:decision?.motivo||l.find(x=>x.controle)?.ss||(!present?point?.justificativa:'')||'',erros:errors.get(key)||[]};
  }).sort((a,b)=>a.nome.localeCompare(b.nome,'pt-BR'));
  return {data,encerrado:!!day.encerrado,fontes:sources,pessoas:rows.filter(r=>!r.equipamento),equipamentos:rows.filter(r=>r.equipamento),todos:rows,pendentes:rows.filter(r=>!['approved','control'].includes(r.estado))};
}

export function resumoAprovadoPorDia(doc, calculo, ate = doc.configuracao.fim) {
  const {inicio, fim} = doc.configuracao;
  return calculo.porDia.filter(({chave}) => chave >= inicio && chave <= fim && chave <= ate).map(({chave: data}) => {
    const aprovados = modeloDiario(doc, data, calculo).todos.filter(row => row.estado === 'approved');
    return {
      data,
      ids: aprovados.flatMap(row => row.registros.map(l => l.id)),
      total: sum(aprovados.map(row => row.valor)).toDecimalPlaces(2)
    };
  });
}

export function destinosDoRegistro(row,calculo){
  if(row.ssEscolhida)return [{ss:row.ssEscolhida,percentual:'100'}];
  const map=new Map(),byId=new Map((calculo?.linhas||[]).map(l=>[l.id,l]));
  for(const l of row.registros){if(!l.ss)continue;const line=byId.get(l.id),weight=l.rateioDiario?.percentual??l.origemDiaria?.percentual??(D(line?.proporcional||0).gt(0)?line.proporcional:l.proporcional??line?.horas??0);map.set(l.ss,(map.get(l.ss)||D(0)).plus(weight));}
  if(map.size){const shares=allocateDecimal(100,[...map.values()]);return [...map.keys()].map((ss,index)=>({ss,percentual:shares[index].toString()}));}
  const suggestions=uniq([...row.codigos,...row.codigosPartes]);return [{ss:suggestions.length===1?suggestions[0]:'',percentual:'100'}];
}

/** Selecting an SS is a saved choice, without approving or changing
 * any financial entry. Approval uses the same preparation and validation path. */
export function selecionarSs(doc,row,ss){
  if(doc.fluxoDiario?.dias?.[row.data]?.encerrado)throw Error('Reabra o dia antes de alterar os lançamentos.');
  const value=String(ss||'').trim();
  if(!value||row.estado==='approved'||row.estado==='control')throw Error('A SS só pode ser selecionada em um lançamento pendente.');
  const next=structuredClone(doc);next.fluxoDiario??={dias:{}};next.fluxoDiario.dias??={};const day=next.fluxoDiario.dias[row.data]??={fontes:{},decisoes:{},encerrado:false};day.decisoes??={};day.decisoes[row.matricula]={...day.decisoes[row.matricula],controle:false,ssEscolhida:value};return next;
}

export function selecionarUltimaSs(doc,row){
  return selecionarSs(doc,row,row.ultimaSs);
}

/** Remove the local daily appropriation while preserving its imported evidence.
 * The decision prevents a source-only row from immediately reappearing. A new
 * manual entry or a confirmed source change can include the resource again. */
export function excluirRegistrosDoDia(doc,rows){
  if(!Array.isArray(rows)||!rows.length)throw Error('Selecione ao menos um registro para excluir.');
  const targets=new Map();
  for(const row of rows){
    if(!row.matricula||!row.data)throw Error('Registro diário inválido.');
    if(doc.fluxoDiario?.dias?.[row.data]?.encerrado)throw Error('Reabra o dia antes de excluir os registros.');
    targets.set(JSON.stringify([row.matricula,row.data]),row);
  }
  const next=structuredClone(doc);next.fluxoDiario??={dias:{}};next.fluxoDiario.dias??={};
  next.lancamentos=next.lancamentos.filter(l=>!targets.has(JSON.stringify([l.matricula,l.data])));
  for(const row of targets.values()){
    const day=next.fluxoDiario.dias[row.data]??={fontes:{},decisoes:{},encerrado:false};day.decisoes??={};
    day.decisoes[row.matricula]={excluido:true};
  }
  return next;
}

/** Existing explicit values survive an unchanged approval. A split distributes the
 * complete daily quantities, with the final destination receiving the remainder. */
export function prepararDestinos(doc,row,decision,calculo){
  const allocations=decision.destinos||[];
  if(!allocations.length||allocations.some(a=>!String(a.ss||'').trim()||!D(a.percentual).isFinite()||D(a.percentual).lte(0))||sum(allocations.map(a=>a.percentual)).minus(100).abs().gt('.000001'))throw Error('Preencha os destinos com percentuais positivos que somem 100%.');
  if(new Set(allocations.map(a=>norm(a.ss))).size!==allocations.length)throw Error('Use uma linha por SS na divisão.');
  if(!row.equipamento&&!row.presente)throw Error('Confirme a presença e as horas no ponto tratado.');
  if(isMetricsPoint(row.ponto)&&(!row.ponto.jornada.calendario||row.ponto.jornada.horas===null))throw Error('Confirme Entrada 1, Saída 2 e o calendário do ponto do Metrics.');
  const id=()=>crypto.randomUUID(),existing=row.registros;
  const original=destinosDoRegistro({...row,ssEscolhida:''},calculo);
  if(!isMetricsPoint(row.ponto)&&existing.length&&original.length===allocations.length&&allocations.every((a,i)=>norm(a.ss)===norm(original[i].ss)&&D(a.percentual).minus(original[i].percentual).abs().lt('.000001'))){return existing.map(l=>({...l,aprovado:true,controle:false}));}
  if(!isMetricsPoint(row.ponto)&&existing.length&&allocations.length===1)return existing.map(l=>({...l,ss:allocations[0].ss.trim().toUpperCase(),aprovado:true,controle:false}));
  const byId=new Map((calculo?.linhas||[]).map(l=>[l.id,l])),bases=new Map();
  for(const old of existing){const line=byId.get(old.id);if(!line)continue;const key=line.codigoItem;if(!bases.has(key))bases.set(key,{template:old,proporcional:D(0),horas:D(0),adicionais:{20:D(0),30:D(0),50:D(0),100:D(0)}});const b=bases.get(key);b.proporcional=b.proporcional.plus(line.proporcional);b.horas=b.horas.plus(line.horas||0);for(const k of ['20','30','50','100'])b.adicionais[k]=b.adicionais[k].plus(line.adicionais[k]);}
  if(!bases.size||isMetricsPoint(row.ponto)){
    const p=row.ponto||{},template={id:id(),matricula:row.matricula,data:row.data,entrada:p.entrada1||'',saida:p.saida2||p.saida1||'',intervalo:p.intervalo||'01:00',usarPonto:!!row.ponto,...(isMetricsPoint(p)?{pontoMetrics:true}:{}),codigoItem:row.base?.codigoItem||'',criterio:'',proporcional:null,adicionais:{20:p.noturno||'0',30:'0',50:p.extra50===''?'0':p.extra50??null,100:p.extra100===''?'0':p.extra100??null},aprovado:true};
    if(!row.equipamento&&p.normais!==undefined&&D(p.normais).lte(0)){
      if(!sum([p.extra50,p.extra100,p.noturno]).gt(0))throw Error('Confirme a presença e as horas no ponto tratado.');
      template.proporcional='0';
    }
    if(!isMetricsPoint(p)&&!row.equipamento&&(!template.entrada||!template.saida)&&D(p.normais).gt(0))template.horasTrabalhadas=D(p.normais).plus(p.extra50||0).plus(p.extra100||0).toString();
    // A new person/day is calculated once, then shared between destinations.
    return allocations.map((a,i)=>({...template,id:id(),ss:String(a.ss).trim().toUpperCase(),origemDiaria:{percentual:String(a.percentual)},rateioDiario:{grupo:row.matricula+'|'+row.data,percentual:String(a.percentual),indice:i},adicionais:{...template.adicionais}}));
  }
  const result=[];
  for(const [code,b]of bases){const used={proporcional:D(0),horas:D(0),adicionais:{20:D(0),30:D(0),50:D(0),100:D(0)}};allocations.forEach((a,i)=>{const last=i===allocations.length-1,part=(value,key)=>{const q=last?value.minus(used[key]):value.mul(a.percentual).div(100);used[key]=used[key].plus(q);return q.toString();};const adicionais={};for(const k of ['20','30','50','100']){const q=last?b.adicionais[k].minus(used.adicionais[k]):b.adicionais[k].mul(a.percentual).div(100);used.adicionais[k]=used.adicionais[k].plus(q);adicionais[k]=q.toString();}const copy={...b.template,id:id(),codigoItem:code,ss:String(a.ss).trim().toUpperCase(),proporcional:part(b.proporcional,'proporcional'),horasTrabalhadas:part(b.horas,'horas'),adicionais,aprovado:true,controle:false,usarPonto:false};delete copy.origem;delete copy.rateioDiario;result.push(copy);});}
  return result;
}

export function aplicarDecisao(doc,row,decision,entries,mutavel=false){
  const next=mutavel?doc:structuredClone(doc);next.fluxoDiario??={dias:{}};next.fluxoDiario.dias??={};
  const day=next.fluxoDiario.dias[row.data]??={fontes:{},decisoes:{},encerrado:false};if(day.encerrado)throw Error('Reabra o dia antes de alterar os lançamentos.');day.decisoes??={};day.decisoes[row.matricula]={controle:!!decision.controle,motivo:decision.motivo||''};
  next.lancamentos=next.lancamentos.filter(l=>!(l.data===row.data&&l.matricula===row.matricula));
  if(decision.controle){
    if(!decision.motivo?.trim())throw Error('Informe a justificativa de controle.');
    next.lancamentos.push({id:crypto.randomUUID(),matricula:row.matricula,data:row.data,ss:decision.motivo.trim(),codigoItem:row.base?.codigoItem||'',entrada:'',saida:'',intervalo:'00:00',proporcional:'0',adicionais:{20:'0',30:'0',50:'0',100:'0'},controle:true,aprovado:true});
  }else next.lancamentos.push(...entries);
  return next;
}

export function pendenciasDoFluxo(doc,calculo){
  const result=[];for(const [data,day]of Object.entries(doc.fluxoDiario?.dias||{})){
    if(!Object.keys(day.fontes||{}).length&&!Object.values(day.decisoes||{}).some(d=>d.ssEscolhida))continue;
    for(const row of modeloDiario(doc,data,calculo).pendentes){
      const causas=row.revisao.length?row.revisao:[{mensagem:'Apropriação do dia: '+ROTULOS_DIARIO[row.estado]+'.',destino:'detalhe'}];
      for(const causa of causas){
        if(row.erros.some(e=>e.mensagem===causa.mensagem)||(!row.revisao.length&&row.erros.length))continue;
        result.push({...causa,tipo:'erro',fluxoDiario:true,matricula:row.matricula,data,ss:row.ss});
      }
    }
  }return result;
}
