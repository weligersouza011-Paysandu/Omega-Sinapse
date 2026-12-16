import {useEffect,useMemo,useRef,useState} from 'react';
import {Link} from 'react-router-dom';
import {CalendarDays,Users,Flag,Check,Layers,Search,Pencil,Upload,CloudDownload,FileSpreadsheet,ArrowRight,Download,X,Plus,Trash2,Send} from 'lucide-react';
import ModalBase from '../ModalBase.jsx';
import Dropdown from '../Dropdown.jsx';
import api from '../../services/api.js';
import {useToast} from '../../context/ToastContext.jsx';
import {formatarMoeda} from '../../utils/formatters.js';
import {calculateDocument,validateDocument} from '../../../../modules/apropriacao/calculos.mjs';
import {D,sum,normalize,additionalItemIndex,findAdditionalItem} from '../../../../modules/gerador-bm/client/measurement-common.mjs';
import {modeloDiario,destinosDoRegistro,selecionarSs,excluirRegistrosDoDia,prepararDestinos,aplicarDecisao,resumoAprovadoPorDia,ROTULOS_DIARIO,FONTES_DIARIO} from '../../../../modules/apropriacao/fluxo-diario.mjs';
import './ApropriacaoDiaria.css';

const money=v=>formatarMoeda(Number(v||0));
const number=v=>Number(v||0).toLocaleString('pt-BR',{maximumFractionDigits:6});
const day=v=>v?.split('-').reverse().join('/')||'';
const hours=v=>{if(v===null||v===undefined)return '—';const m=Math.round(Math.abs(Number(v))*60);return `${Number(v)<0?'−':''}${Math.floor(m/60)}h${String(m%60).padStart(2,'0')}`;};
const category=ss=>['998','998-MATURIDADE','RATEIO ONIBUS'].includes(normalize(ss))?'A ratear':/^SS\s*\d+\/\d+$/.test(normalize(ss))?'Obra':'Controle de custo';
function approvedLines(doc,model,calc){
  const ids=new Set(model.todos.filter(r=>r.estado==='approved').flatMap(r=>r.registros.map(l=>l.id))),items=new Map(doc.itens.map(i=>[i.codigo,i]));
  const index=additionalItemIndex(doc.itens);
  const lines=[];for(const l of calc.linhas.filter(l=>ids.has(l.id))){const base=items.get(l.codigoItem);if(D(l.proporcional).gt(0))lines.push({ss:l.ss,matricula:l.matricula,nome:l.nome,item:l.codigoItem,descricao:base?.descricao||l.funcao,componente:'Base',unidade:base?.unidade||'',quantidade:l.proporcional,preco:l.preco,total:l.valorNormal});for(const k of ['20','30','50','100'])if(D(l.adicionais[k]).gt(0)){const extra=findAdditionalItem(index,base,k);lines.push({ss:l.ss,matricula:l.matricula,nome:l.nome,item:extra?.codigo||'',descricao:extra?.descricao||'Adicional '+k+'%',componente:k==='20'?'Adicional noturno':k==='30'?'Periculosidade':'HE '+k+'%',unidade:extra?.unidade||'Hxh',quantidade:l.adicionais[k],preco:l.precos[k],total:l.valoresAdicionais[k]});}}
  return lines;
}
function totals(lines,item=false){const map=new Map();for(const l of lines){const key=item?JSON.stringify([l.ss,l.item,l.componente]):l.ss;if(!map.has(key))map.set(key,{...l,key,quantidade:D(0),total:D(0)});const row=map.get(key);row.quantidade=row.quantidade.plus(l.quantidade);row.total=row.total.plus(l.total);}return [...map.values()].sort((a,b)=>a.ss.localeCompare(b.ss,'pt-BR')||a.item.localeCompare(b.item,'pt-BR',{numeric:true}));}
function Badge({state}){return <span className={`ad-badge ad-${state}`}>{ROTULOS_DIARIO[state]}</span>;}

const ajustes={ponto:'Ajustar ponto',efetivo:'Conferir efetivo',qqp:'Ajustar item da QQP',calendario:'Ajustar calendário',lancamentos:'Editar lançamento',detalhe:'Conferir lançamento'};
function MotivosRevisao({row,prefix,open,disabled}){
  const grupos=new Map();
  for(const motivo of row.revisao){
    const key=JSON.stringify([motivo.destino,motivo.codigoItem]);
    if(!grupos.has(key))grupos.set(key,{...motivo,mensagens:[]});
    grupos.get(key).mensagens.push(motivo.mensagem);
  }
  return <div className="ad-review-reasons">{[...grupos].map(([key,{destino,codigoItem,mensagens}])=><div key={key}>
    {mensagens.map(mensagem=><p key={mensagem}>{mensagem}</p>)}
    {destino==='detalhe'?<button type="button" className="ad-subtle" disabled={disabled} onClick={()=>open(row)}>{ajustes[destino]}</button>:
      <Link className="ad-subtle" to={'/medicao/apropriacao/'+destino} state={{ajuste:{prefix,nome:row.nome,matricula:row.matricula,data:row.data,codigoItem}}}>{ajustes[destino]}</Link>}
  </div>)}</div>;
}

function SsSituation({row,options,disabled,onChange}){
  if(!['missing','selected'].includes(row.estado))return <Badge state={row.estado}/>;
  return <><Dropdown value={row.ssEscolhida} opcoes={options} placeholder="SS a definir" ariaLabel={'Selecionar SS para '+row.matricula} className={`ad-badge ad-${row.estado} ad-ss-picker`} disabled={disabled} onChange={onChange}/>{row.estado==='selected'?<small className="ad-secondary">SS selecionada</small>:null}</>;
}

export default function ApropriacaoDiaria({documento:doc,calculo:calc,dia,setDia,modo='daily',onAlterar,onSalvar,onReceber,onErro,onEnviarAcumulado,prefix,ocupado=false,alvoDiario=null}){
  const toast=useToast();
  const model=useMemo(()=>modeloDiario(doc,dia,calc),[doc,dia,calc]);
  const addonIndex=useMemo(()=>additionalItemIndex(doc.itens),[doc.itens]);
  const [tab,setTab]=useState('people'),[type,setType]=useState('MOI'),[filter,setFilter]=useState('missing'),[department,setDepartment]=useState(''),[query,setQuery]=useState(''),[page,setPage]=useState(0),[selection,setSelection]=useState(new Set()),[batchSs,setBatchSs]=useState('');
  const [detail,setDetail]=useState(null),[allocations,setAllocations]=useState([]),[reason,setReason]=useState(''),[pending,setPending]=useState(false),[confirmation,setConfirmation]=useState(null);
  const [deleteRows,setDeleteRows]=useState(null);
  const [track,setTrack]=useState({configurado:null,conectado:false}),[trackRange,setTrackRange]=useState('dia'),[trackLogin,setTrackLogin]=useState({aberto:false,matricula:'',senha:''});
  const [metrics,setMetrics]=useState({configurado:null}),[metricsRange,setMetricsRange]=useState('dia');
  useEffect(()=>{let active=true;api.get(prefix.replace(/\/[^/]+$/,'')+'/integracoes/track').then(({data})=>{if(active)setTrack(data);}).catch(()=>{if(active)setTrack({configurado:false,conectado:false});});api.get(prefix.replace(/\/[^/]+$/,'')+'/integracoes/metrics').then(({data})=>{if(active)setMetrics(data);}).catch(()=>{if(active)setMetrics({configurado:false});});return()=>{active=false;};},[prefix]);
  const [pendingRows,setPendingRows]=useState(new Set());
  const rowRequests=useRef(new Set()),exclusiveRequest=useRef(false);
  const rowKey=row=>row.data+'|'+row.matricula;
  const rowBusy=row=>rowRequests.current.has(rowKey(row));
  const rowDisabled=row=>ocupado||pending||rowBusy(row);
  const uploads=useRef({});const size=12,disabled=ocupado||pending||pendingRows.size>0,closed=model.encerrado;
  const options=useMemo(()=>[...new Set(['998','998-MATURIDADE','MOTORISTA ONIBUS','OPERADOR PIPA','RATEIO ONIBUS','CUSTO OMEGA',...doc.ss,...doc.lancamentos.map(l=>l.ss),...model.todos.flatMap(r=>[...r.codigos,...r.codigosPartes,r.ultimaSs])].filter(Boolean))],[doc,model]);
  const ssOptions=useMemo(()=>options.map(ss=>({value:ss,label:ss})),[options]);
  const filtered=useMemo(()=>{const pool=tab==='vehicles'?model.equipamentos:tab==='control'?model.todos.filter(r=>r.estado==='control'):model.pessoas.filter(r=>r.estado!=='control');return pool.filter(r=>(tab!=='people'||(type==='all'||r.tipo===type)&&(!department||r.departamento===department))&&(tab==='control'||filter==='all'||filter===r.estado||filter==='missing'&&r.estado==='selected')&&(!query||normalize([r.nome,r.matricula,r.funcao,r.departamento,r.ss,r.ultimaSs].join(' ')).includes(normalize(query))));},[model,tab,type,department,filter,query]);
  const pages=Math.max(1,Math.ceil(filtered.length/size)),current=Math.min(page,pages-1),chunk=filtered.slice(current*size,(current+1)*size);
  const eligible=r=>r.presente&&r.estado!=='control'&&(!r.conflito||r.estado==='approved');
  const selectable=chunk.filter(r=>!rowDisabled(r)),allChecked=selectable.length>0&&selectable.every(r=>selection.has(r.id));
  useEffect(()=>{setSelection(new Set());setPage(0);setDetail(null);setConfirmation(null);setDeleteRows(null);},[dia,modo]);
  useEffect(()=>{setPage(0);setSelection(new Set());},[query,tab,type,filter,department]);
  async function task(fn){if(ocupado||exclusiveRequest.current||rowRequests.current.size)return null;exclusiveRequest.current=true;setPending(true);try{return await fn();}catch(e){onErro(e);return null;}finally{exclusiveRequest.current=false;setPending(false);}}
  async function rowTask(row,fn){
    const key=rowKey(row);if(ocupado||exclusiveRequest.current||rowRequests.current.has(key))return null;
    rowRequests.current.add(key);setPendingRows(new Set(rowRequests.current));
    try{return await fn();}catch(e){onErro(e);return null;}finally{rowRequests.current.delete(key);setPendingRows(new Set(rowRequests.current));}
  }
  function select(id,checked){setSelection(old=>{const next=new Set(old);if(checked)next.add(id);else next.delete(id);return next;});}
  function open(row){setDetail(row);setAllocations(destinosDoRegistro(row,calc));setReason(row.motivo);}
  const alvoAberto=useRef(null);
  useEffect(()=>{
    if(!alvoDiario){alvoAberto.current=null;return;}
    if(alvoAberto.current===alvoDiario||dia!==alvoDiario.data)return;
    const row=model.todos.find(r=>r.matricula===alvoDiario.matricula);
    if(row){alvoAberto.current=alvoDiario;open(row);}
  },[alvoDiario,dia,model]);
  function prepare(row,destinos,source=doc){
    const current=calculateDocument({...source,fluxoDiario:undefined,lancamentos:row.registros.map(l=>({...l,aprovado:true}))});
    const entries=prepararDestinos(source,row,{destinos},current);
    const preview=calculateDocument({...source,fluxoDiario:undefined,lancamentos:entries});
    const errors=preview.diagnosticos.filter(d=>d.tipo==='erro').map(d=>d.mensagem);
    return {entries,errors,preview};
  }
  async function chooseSs(row,ss){return rowTask(row,async()=>{onAlterar(current=>{const next=selecionarSs(current,row,ss);validateDocument(next);return next;});await onSalvar();toast.sucesso('SS selecionada. Clique em Aprovar para confirmar o lançamento.');});}
  function choosePrevious(row){return chooseSs(row,row.ultimaSs);}
  function directDestinations(row){return destinosDoRegistro(row,calc);}
  function canApproveDirectly(row){const destinations=directDestinations(row);return eligible(row)&&row.estado!=='approved'&&destinations.length>0&&destinations.every(a=>a.ss);}
  const selectedRows=filtered.filter(row=>selection.has(row.id));
  const readySelected=selectedRows.filter(canApproveDirectly);
  async function approveDirectly(row){if(!canApproveDirectly(row))return;return applyOne(row,directDestinations(row));}
  async function applyOne(row,destinos,repeat=false){return rowTask(row,async()=>{
    if(closed)throw Error('Reabra o dia antes de alterar os lançamentos.');let result;
    onAlterar(current=>{
      const latest={...row,registros:current.lancamentos.filter(l=>l.matricula===row.matricula&&l.data===row.data)};
      result=prepare(latest,destinos,current);if(result.errors.length&&!repeat)throw Error([...new Set(result.errors)].join(' '));
      const next=aplicarDecisao(current,latest,{destinos},result.entries.map(l=>({...l,aprovado:!result.errors.length})));validateDocument(next);return next;
    });
    await onSalvar();setDetail(current=>current?.id===row.id&&current?.data===row.data?null:current);setSelection(old=>{const n=new Set(old);n.delete(row.id);return n;});toast.sucesso(result.errors.length?'SS aplicada. O lançamento ficou em Revisar: '+[...new Set(result.errors)].join(' '):'Lançamento aprovado.');
  });}
  async function applyBatch(rows, destinationsFor) {
    return task(async () => {
      if (closed) throw Error('Reabra o dia antes de alterar os lançamentos.');
      const next = structuredClone(doc);
      const approved = new Set();
      for (const row of rows) {
        if (!eligible(row)) continue;
        const destinos = destinationsFor(row);
        let result;
        try {
          result = prepare(row, destinos);
        } catch {
          continue;
        }
        if (result.errors.length) continue;
        aplicarDecisao(next, row, {destinos}, result.entries, true);
        approved.add(row.id);
      }
      if (approved.size) {
        validateDocument(next);
        onAlterar(next);
        await onSalvar();
        setSelection(previous => new Set([...previous].filter(id => !approved.has(id))));
        setBatchSs('');
      }
      setConfirmation(null);
      const skipped = rows.length - approved.size;
      const message = approved.size === 1 ? '1 lançamento aprovado.' : `${approved.size} lançamentos aprovados.`;
      if (skipped) toast.aviso(`${message} ${skipped === 1 ? '1 registro precisa' : skipped + ' registros precisam'} de conferência individual.`);
      else toast.sucesso(message);
    });
  }
  async function removeRows(rows){return task(async()=>{
    onAlterar(current=>{const next=excluirRegistrosDoDia(current,rows);validateDocument(next);return next;});
    await onSalvar();const removed=new Set(rows.map(rowKey));
    setSelection(old=>{const next=new Set(old);for(const row of rows)next.delete(row.id);return next;});
    setDetail(current=>current&&removed.has(rowKey(current))?null:current);setDeleteRows(null);
    toast.sucesso(rows.length===1?'Registro excluído da apropriação do dia.':`${rows.length} registros excluídos da apropriação do dia.`);
  });}
  async function saveControl(){if(!detail)return;const row=detail;return rowTask(row,async()=>{onAlterar(current=>{const next=aplicarDecisao(current,row,{controle:true,motivo:reason},[]);validateDocument(next);return next;});await onSalvar();setDetail(current=>current?.id===row.id&&current?.data===row.data?null:current);toast.sucesso('Justificativa registrada.');});}
  async function upload(tipo,file,confirmar=false){if(!file)return;return task(async()=>{
    const saved=await onSalvar(),body=new FormData();body.append('arquivo',file);body.append('expectedRevision',String(saved.revisao));body.append('confirmar',String(confirmar));
    const {data}=await api.post(`${prefix}/fontes/${tipo}`,body,{timeout:120000});
    if(data.confirmacaoNecessaria){setConfirmation({tipo:'import',fonte:tipo,file,datas:data.datasAlteradas});return;}
    onReceber(data);if(!data.importacao.datas.includes(dia))setDia(data.importacao.datas.at(-1));setConfirmation(null);setSelection(new Set());toast.sucesso(`${data.importacao.registros} registros importados em ${data.importacao.datas.length} data(s).${data.importacao.duplicados?' '+data.importacao.duplicados+' linha(s) idêntica(s) consolidada(s).':''}`);
  });}
  async function importMetrics(confirmar=false,preview=null){return task(async()=>{
    const saved=await onSalvar(),range=preview?.range||(metricsRange==='competencia'?{inicio:doc.configuracao.inicio,fim:doc.configuracao.fim}:{inicio:dia,fim:dia});
    const {data}=await api.post(`${prefix}/ponto-metrics`,{...range,expectedRevision:saved.revisao,confirmar,fonteHash:preview?.fonteHash},{timeout:90000});
    if(data.confirmacaoNecessaria){setConfirmation({tipo:'metrics',range,fonteHash:data.fonteHash,datas:data.datasAlteradas});return;}
    onReceber(data);setConfirmation(null);setSelection(new Set());
    toast.sucesso(data.importacao.semAlteracoes?'O ponto do Metrics já está atualizado.':`${data.importacao.registros} registros recebidos do Metrics em ${data.importacao.datas.length} data(s).${data.importacao.pendenciasIdentificacao?' Há '+data.importacao.pendenciasIdentificacao+' registro(s) sem matrícula identificada. Confira em Ponto e presença.':''}`);
  });}
  async function connectTrack(event){event.preventDefault();return task(async()=>{
    try{const {data}=await api.post(prefix.replace(/\/[^/]+$/,'')+'/integracoes/track/conectar',{matricula:trackLogin.matricula,senha:trackLogin.senha},{timeout:90000});setTrack(data);setTrackLogin({aberto:false,matricula:'',senha:''});toast.sucesso('Acesso ao Omega-Track conectado.');}
    finally{setTrackLogin(old=>({...old,senha:''}));}
  });}
  async function disconnectTrack(){return task(async()=>{const {data}=await api.delete(prefix.replace(/\/[^/]+$/,'')+'/integracoes/track');setTrack(data);});}
  async function importTrack(confirmar=false,preview=null){return task(async()=>{
    const saved=await onSalvar(),range=preview?.range||(trackRange==='competencia'?{inicio:doc.configuracao.inicio,fim:doc.configuracao.fim}:{inicio:dia,fim:dia});
    try{const {data}=await api.post(`${prefix}/partes-track`,{...range,expectedRevision:saved.revisao,confirmar,fonteHash:preview?.fonteHash},{timeout:180000});
      if(data.confirmacaoNecessaria){setConfirmation({tipo:'track',range,fonteHash:data.fonteHash,datas:data.datasAlteradas});return;}
      onReceber(data);setConfirmation(null);setSelection(new Set());toast.sucesso(data.importacao.semAlteracoes?'As partes diárias do Track já estão atualizadas.':`${data.importacao.registros} partes diárias recebidas do Track.${data.importacao.pendenciasTrack?' Há '+data.importacao.pendenciasTrack+' registro(s) em rascunho, revisão ou fora de operação. Confira antes de aprovar.':''}`);
    }catch(e){if(e.status===428)setTrack(old=>({...old,conectado:false}));throw e;}
  });}
  async function importReference(file){if(!file)return;return task(async()=>{const saved=await onSalvar(),body=new FormData();body.append('arquivo',file);body.append('expectedRevision',String(saved.revisao));body.append('data',dia);const {data}=await api.post(`${prefix}/comparacao`,body,{timeout:120000});onReceber(data);toast.sucesso('Referência adicionada à conferência.');});}
  const memory=useMemo(()=>approvedLines(doc,model,calc),[doc,model,calc]),perSs=useMemo(()=>totals(memory),[memory]),perItem=useMemo(()=>totals(memory,true),[memory]);
  const totaisAprovadosPorDia = useMemo(() => modo === 'summary' ? resumoAprovadoPorDia(doc, calc) : [], [doc, calc, modo]);
  const totalDia = totaisAprovadosPorDia.find(r => r.data === dia)?.total;
  const diasAcumulados = totaisAprovadosPorDia.filter(r => r.data <= dia);
  const totalBm = sum(diasAcumulados.map(r => r.total));
  const canClose=Object.keys(FONTES_DIARIO).every(k=>model.fontes[k])&&!model.pendentes.length&&memory.length>0&&!calc.diagnosticos.some(d=>d.tipo==='erro'&&(!d.data||d.data===dia));
  async function closeDay(){return task(async()=>{if(!closed&&!canClose)throw Error('Importe as três fontes e resolva os lançamentos pendentes para encerrar.');const next=structuredClone(doc);next.fluxoDiario??={dias:{}};next.fluxoDiario.dias??={};next.fluxoDiario.dias[dia]??={fontes:{},decisoes:{}};next.fluxoDiario.dias[dia].encerrado=!closed;onAlterar(next);await onSalvar();toast.sucesso(closed?'Dia reaberto.':'Dia encerrado.');});}
  function exportCsv(){const field=v=>{let s=String(v??'');if(/^[=+\-@\t\r]/.test(s))s="'"+s;return '"'+s.replace(/"/g,'""')+'"';};const decimal=v=>D(v||0).toDecimalPlaces(8).toString().replace('.',',');const rows=[['Data','Matrícula/TAG','Nome','SS','Destino','Item QQP','Componente','Unidade','Quantidade','Preço unitário','Valor (R$)'],...memory.map(l=>[day(dia),l.matricula,l.nome,l.ss,category(l.ss),l.item,l.componente,l.unidade,decimal(l.quantidade),decimal(l.preco),D(l.total).toFixed(2).replace('.',',')])];const url=URL.createObjectURL(new Blob(['\ufeff'+rows.map(r=>r.map(field).join(';')).join('\r\n')],{type:'text/csv;charset=utf-8'}));const a=document.createElement('a');a.href=url;a.download=`Apropriacao_BM${doc.configuracao.numero}_${dia}.csv`;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}
  const stats={present:model.pessoas.filter(r=>r.presente).length,missing:model.pessoas.filter(r=>r.estado==='missing').length,indirect:model.pessoas.filter(r=>r.estado==='missing'&&r.tipo==='MOI').length,approved:model.todos.filter(r=>r.estado==='approved').length};
  const cards=modo==='summary'?[['Obras aprovadas',money(sum(perSs.filter(r=>category(r.ss)==='Obra').map(r=>r.total))),'Base e adicionais por SS',Layers],['A ratear',money(sum(perSs.filter(r=>category(r.ss)==='A ratear').map(r=>r.total))),'998, maturidade e ônibus',Layers],['Controle de custo',money(sum(perSs.filter(r=>category(r.ss)==='Controle de custo').map(r=>r.total))),'Classificações internas',FileSpreadsheet],['Pendências',model.pendentes.length,'Pessoas e equipamentos',Flag]]:[['Pessoas presentes',stats.present,'Conforme ponto tratado',Users,'present'],['SS a definir',stats.missing,stats.indirect+' de mão de obra indireta',Flag,'missing'],['Aprovados',stats.approved,'Pessoas e equipamentos',Check,'approved'],['Equipamentos',model.equipamentos.length,'TAGs distintas',Layers,'vehicles']];
  const detailCurrent=detail?model.todos.find(r=>r.id===detail.id)||detail:null;
  const detailDisabled=detailCurrent?rowDisabled(detailCurrent):ocupado||pending;
  const comparison=doc.fluxoDiario?.dias?.[dia]?.comparacao;
  const extraItems=detailCurrent?['20','30','50','100'].map(kind=>{const base=doc.itens.find(i=>i.codigo===detailCurrent.base?.codigoItem);const extra=findAdditionalItem(addonIndex,base,kind);const quantity=detailCurrent.registros.length?sum(calc.linhas.filter(l=>detailCurrent.registros.some(r=>r.id===l.id)).map(l=>l.adicionais[kind])):D(detailCurrent.ponto?.[{20:'noturno',30:'extra30',50:'extra50',100:'extra100'}[kind]]||0);return {kind,item:extra,quantity};}).filter(r=>r.quantity.gt(0)):[];
  return <section className="ad-workbench" aria-label={modo==='imports'?'Importações do dia':modo==='summary'?'Conferência do dia':'Apropriação do dia'}>
    <div className="ad-heading"><div><span className="ad-eyebrow">MEDIÇÃO DIÁRIA · QQP</span><h1>{modo==='imports'?'Importações':modo==='summary'?'Conferência do dia':'Apropriação do dia'}</h1><p>{modo==='imports'?'Busque o ponto no Metrics, as partes diárias no Track e importe o arquivo do RDO.':modo==='summary'?'Confira o valor aprovado por SS e item da QQP.':'Revise a obra ou justificativa de cada pessoa e equipamento.'}</p></div><div className="ad-day-actions"><label className="ad-day"><CalendarDays size={16}/><span className="sr-only">Data da apropriação</span><select aria-label="Data da apropriação" value={dia} disabled={disabled} onChange={e=>setDia(e.target.value)}>{doc.calendario.map(d=><option key={d.data} value={d.data}>{day(d.data)}</option>)}</select></label><span className={`ad-day-status ${closed?'ad-closed':''}`}>{closed?'Dia encerrado':'Em conferência'}</span>{modo==='daily'?<Link className="btn-neutro" to="/medicao/apropriacao/conferencia">Ver conferência <ArrowRight size={15}/></Link>:null}{modo==='summary'?<><button className="btn-neutro" disabled={!memory.length||disabled} onClick={exportCsv}><Download size={15}/>Exportar CSV</button><button className="btn-primario" disabled={disabled||!closed&&!canClose} onClick={closeDay}>{closed?'Reabrir dia':'Encerrar dia'}</button></>:null}</div></div>

    {modo === 'summary' && (
      <dl className="ad-panel grid divide-y divide-slate-200 sm:grid-cols-2 sm:divide-x sm:divide-y-0">
        <div className="ad-pad">
          <dt className="text-xs font-semibold text-slate-600">Total aprovado do dia</dt>
          <dd className="mt-1 text-2xl font-bold tabular-nums text-slate-900">{money(totalDia)}</dd>
        </div>
        <div className="ad-pad">
          <dt className="text-xs font-semibold text-slate-600">Total acumulado do BM {doc.configuracao.numero}</dt>
          <dd className="mt-1 text-2xl font-bold tabular-nums text-slate-900">{money(totalBm)}</dd>
          <dd className="mt-1 text-xs text-slate-500">De {day(doc.configuracao.inicio)} até {day(dia)}</dd>
          {onEnviarAcumulado && (
            <dd className="mt-3">
              <button type="button" className="btn-neutro" disabled={disabled || !diasAcumulados.some(r => r.ids.length)}
                onClick={() => onEnviarAcumulado(dia)}><Send size={16}/>Enviar acumulado ao Gerador de BM</button>
            </dd>
          )}
        </div>
      </dl>
    )}
    {modo!=='imports'?<div className="ad-cards">{cards.map(([label,value,caption,Icon,action])=><button type="button" key={label} className="ad-metric" disabled={!action} onClick={()=>{setTab(action==='vehicles'?'vehicles':'people');setType('all');setFilter(['missing','approved'].includes(action)?action:'all');setQuery('');setDepartment('');}}><span className="ad-metric-icon"><Icon size={17}/></span><small>{label}</small><strong>{value}</strong><span>{caption}</span></button>)}</div>:null}
    {modo==='daily'?<div className="ad-panel"><div className="ad-tabs" role="tablist" aria-label="Grupo de lançamentos">{[['people','Pessoas',model.pessoas.filter(r=>r.estado!=='control').length],['vehicles','Equipamentos',model.equipamentos.length],['control','Justificativas',model.todos.filter(r=>r.estado==='control').length]].map(([key,label,count])=><button key={key} role="tab" aria-selected={tab===key} className={tab===key?'active':''} onClick={()=>{setTab(key);setFilter('all');setType('all');setDepartment('');}}>{label}<span>{count}</span></button>)}</div>
      <div className="ad-filters"><label className="ad-search"><Search size={15}/><input aria-label="Buscar lançamento" value={query} onChange={e=>setQuery(e.target.value)} placeholder="Buscar nome, matrícula, TAG ou SS"/></label>{tab==='people'?<select aria-label="Tipo de efetivo" value={type} onChange={e=>setType(e.target.value)}><option value="all">Todo o efetivo</option><option value="MOI">Indireto (MOI)</option><option value="MOD">Direto (MOD)</option></select>:null}{tab!=='control'?<select aria-label="Situação" value={filter} onChange={e=>setFilter(e.target.value)}><option value="all">Todas as situações</option>{Object.entries(ROTULOS_DIARIO).filter(([k])=>k!=='control').map(([k,v])=><option value={k} key={k}>{v}</option>)}</select>:null}{tab==='people'?<select aria-label="Departamento" value={department} onChange={e=>setDepartment(e.target.value)}><option value="">Todos os departamentos</option>{[...new Set(model.pessoas.map(r=>r.departamento).filter(Boolean))].sort().map(d=><option key={d}>{d}</option>)}</select>:null}<button className="btn-neutro ml-auto" disabled={closed||disabled} onClick={()=>{const rows=filtered.filter(r=>r.kind==='suggested'&&r.estado!=='approved'&&r.estado!=='control');if(!rows.length){toast.info('Nenhuma sugestão única no filtro atual.');return;}setConfirmation({tipo:'approve',rows});}}><Check size={15}/>Aprovar sugestões filtradas</button></div>
      {selectedRows.length > 0 && !closed && (
        <div className="ad-batch">
          <strong>{selectedRows.length === 1 ? '1 selecionado' : `${selectedRows.length} selecionados`}</strong>
          {readySelected.length > 0 && (
            <button type="button" className="btn-primario" disabled={disabled}
              onClick={() => applyBatch(readySelected, directDestinations)}>
              <Check size={15}/> Aprovar selecionados ({readySelected.length})
            </button>
          )}
          <form className="flex flex-wrap items-center gap-2" onSubmit={event => {
            event.preventDefault();
            applyBatch(selectedRows, () => [{ss:batchSs, percentual:'100'}]);
          }}>
            <input aria-label="SS para o lote" required placeholder="SS para todo o lote" list="ad-ss-options"
              value={batchSs} onChange={event => setBatchSs(event.target.value)}/>
            <button type="submit" className="btn-neutro" disabled={disabled || !batchSs.trim()}>Aplicar SS e aprovar</button>
          </form>
          <button type="button" className="btn-neutro text-red-600" disabled={disabled} onClick={() => setDeleteRows(selectedRows)}><Trash2 size={14}/>Excluir selecionados</button>
          <button type="button" className="ad-subtle" onClick={() => setSelection(new Set())}>Limpar seleção</button>
        </div>
      )}
      <div className="ad-table-scroll"><table className="ad-grid"><thead><tr><th className="ad-check-col"><input type="checkbox" aria-label="Selecionar lançamentos desta página" checked={allChecked} disabled={closed||ocupado||pending||!selectable.length} onChange={e=>setSelection(old=>{const n=new Set(old);for(const r of selectable)if(e.target.checked)n.add(r.id);else n.delete(r.id);return n;})}/></th><th>{tab==='vehicles'?'Equipamento':'Colaborador'}</th><th>Tipo</th><th>{tab==='vehicles'?'Registros':'Horas normais'}</th><th>SS / justificativa</th><th>Situação</th><th className="ad-money">Valor aprovado</th><th><span className="sr-only">Ações</span></th></tr></thead><tbody>{chunk.map(row=><tr key={row.id} aria-busy={rowBusy(row)}><td><input type="checkbox" aria-label={'Selecionar '+row.nome} checked={selection.has(row.id)} disabled={closed||rowDisabled(row)} onChange={e=>select(row.id,e.target.checked)}/></td><td className="ad-name" title={row.departamento}><strong>{row.nome.toLocaleLowerCase('pt-BR')}</strong><small>{row.matricula} · {row.funcao}</small></td><td><span className="ad-type">{row.tipo}</span></td><td>{row.equipamento?row.rdo.length+row.partes.length:hours(row.horasNormais)}</td><td><strong>{row.estado==='control'?row.motivo||row.ss:row.ss||'—'}</strong>{!['approved','control'].includes(row.estado)&&row.ultimaSs&&row.ssEscolhida!==row.ultimaSs?<button type="button" className="ad-last-ss" disabled={closed||rowDisabled(row)} title={'Selecionar a última SS: '+row.ultimaSs} onClick={()=>choosePrevious(row)}>Última: {row.ultimaSs}</button>:null}</td><td><SsSituation row={row} options={ssOptions} disabled={closed||rowDisabled(row)} onChange={ss=>chooseSs(row,ss)}/>{row.estado==='review'&&<MotivosRevisao row={row} prefix={prefix} open={open} disabled={rowDisabled(row)}/>}</td><td className="ad-money">{row.estado==='approved'?money(row.valor):'—'}</td><td><div className="ad-row-actions"><button type="button" className="ad-approve" aria-label={'Aprovar lançamento '+row.matricula} title={row.estado==='approved'?'Lançamento aprovado':canApproveDirectly(row)?'Aprovar o destino selecionado':'Selecione uma SS ou confira as pendências em Editar'} disabled={closed||rowDisabled(row)||!canApproveDirectly(row)} onClick={()=>approveDirectly(row)}><Check size={14}/>{rowBusy(row)?'Salvando…':row.estado==='approved'?'Aprovado':'Aprovar'}</button><button type="button" className="ad-edit" disabled={rowDisabled(row)} title="Editar lançamento" aria-label={'Ver lançamento '+row.matricula} onClick={()=>open(row)}><Pencil size={14}/></button><button type="button" className="ad-edit ad-delete" disabled={closed||disabled} title="Excluir registro da apropriação do dia" aria-label={'Excluir registro '+row.matricula} onClick={()=>setDeleteRows([row])}><Trash2 size={14}/></button></div></td></tr>)}{!chunk.length?<tr><td colSpan={8} className="ad-empty"><strong>Nenhum lançamento neste filtro</strong><span>Altere a situação, o tipo de efetivo ou a busca.</span></td></tr>:null}</tbody></table></div>
      <div className="ad-bottom"><div><span>{filtered.length?current*size+1:0}–{Math.min((current+1)*size,filtered.length)} de {filtered.length} lançamentos</span>{filtered.length>size&&!closed?<button type="button" className="ad-subtle" onClick={()=>setSelection(new Set(filtered.filter(r=>!rowDisabled(r)).map(r=>r.id)))}>Selecionar filtrados</button>:null}</div><div className="ad-pager"><button disabled={!current} onClick={()=>setPage(current-1)}>Anterior</button><span>{current+1} / {pages}</span><button disabled={current===pages-1} onClick={()=>setPage(current+1)}>Próxima</button></div></div>
    </div>:null}
    {modo==='imports'?<><p className="ad-info">O ponto vem diretamente do Metrics. As partes diárias vêm do Track e o RDO é importado por planilha. Alterações no ponto ou nas outras fontes pedem confirmação antes de reiniciar as aprovações.</p><div className="ad-files">{Object.entries(FONTES_DIARIO).map(([key,label])=><article className="ad-panel ad-file" key={key}><FileSpreadsheet size={28}/><h3>{label}</h3><p>{model.fontes[key]?.nome||'Nenhum arquivo nesta data'}</p><span className={'ad-badge '+(model.fontes[key]?'ad-approved':'ad-control')}>{model.fontes[key]?model.fontes[key].registros.length+' registros':'Aguardando arquivo'}</span>{key==='ponto'?<><select className="ap-filter" aria-label="Período do ponto do Metrics" value={metricsRange} disabled={disabled} onChange={e=>setMetricsRange(e.target.value)}><option value="dia">Dia selecionado</option><option value="competencia">Toda a competência</option></select><button className="btn-primario" disabled={disabled||metrics.configurado!==true} onClick={()=>importMetrics()}><CloudDownload size={15}/>Buscar ponto no Metrics</button>{metrics.configurado===false?<small>A conexão com o Metrics não está disponível.</small>:null}<small>Entrada 1 até Saída 2, com 1h de intervalo. Extras pelo calendário da Apropriação.</small><Link to="/medicao/apropriacao/ponto">Conferir matrículas e horários</Link></>:key==='partes'?<><select className="ap-filter" aria-label="Período das partes do Track" value={trackRange} disabled={disabled} onChange={e=>setTrackRange(e.target.value)}><option value="dia">Dia selecionado</option><option value="competencia">Toda a competência</option></select>{track.conectado?<><small>Conectado como {track.nome}</small><button className="btn-primario" disabled={disabled} onClick={()=>importTrack()}><CloudDownload size={15}/>Buscar partes no Track</button><button className="ad-subtle" disabled={disabled} onClick={disconnectTrack}>Desconectar Track</button></>:<button className="btn-neutro" disabled={disabled||track.configurado!==true} onClick={()=>{setTrackLogin({aberto:true,matricula:'',senha:''});}}>Conectar ao Omega-Track</button>}{track.configurado===false?<small>A conexão com o Track ainda não está configurada.</small>:null}<small>Obra, operador e TAG vêm da parte diária. Registros em rascunho ficam para revisão.</small></>:<><button className="btn-neutro" disabled={disabled||closed} onClick={()=>uploads.current[key].click()}><Upload size={15}/>Importar .xlsx</button><input ref={node=>uploads.current[key]=node} type="file" hidden accept=".xlsx" onChange={e=>{upload(key,e.target.files[0]);e.target.value='';}}/></>}</article>)}</div><div className="ad-panel ad-pad"><h3>Cadastro e preços</h3><p>O efetivo e os itens da QQP são os da competência selecionada. Os lançamentos aprovados da apropriação original permanecem disponíveis no dia correspondente.</p></div></>:null}
    {modo==='summary'?<><p className="ad-info">Conferência de {day(dia)}. Os destinos a ratear ficam destacados para revisão. O divisor e as jornadas são os da competência: {doc.configuracao.diasBase} dias-base. <Link to="/medicao/apropriacao/calendario">Ver critérios de cálculo</Link>.</p><div className="ad-panel"><div className="ad-pad"><h3>Totais por SS</h3></div><div className="ad-table-scroll"><table className="ad-grid"><thead><tr><th>SS</th><th>Destino</th><th className="ad-money">Valor aprovado</th></tr></thead><tbody>{perSs.map(r=><tr key={r.key}><td><strong>{r.ss}</strong></td><td>{category(r.ss)}</td><td className="ad-money">{money(r.total)}</td></tr>)}{!perSs.length?<tr><td colSpan={3} className="ad-empty">Aprove lançamentos na apropriação para ver os valores.</td></tr>:null}</tbody></table></div></div><div className="ad-panel"><div className="ad-pad"><h3>Memória por SS e item QQP</h3></div><div className="ad-table-scroll"><table className="ad-grid"><thead><tr><th>SS</th><th>Item QQP</th><th>Componente</th><th>Quantidade</th><th className="ad-money">Preço unitário</th><th className="ad-money">Valor</th></tr></thead><tbody>{perItem.map(r=><tr key={r.key}><td>{r.ss}</td><td><strong>{r.item||'Item a conferir'}</strong><small className="ad-secondary">{r.descricao}</small></td><td>{r.componente}</td><td>{number(r.quantidade)} {r.unidade}</td><td className="ad-money">{money(r.preco)}</td><td className="ad-money">{money(r.total)}</td></tr>)}{!perItem.length?<tr><td colSpan={6} className="ad-empty">Nenhum item aprovado.</td></tr>:null}</tbody></table></div></div></>:null}
    {modo==='summary'?<details className="ad-panel ad-pad" open={!!comparison}><summary className="cursor-pointer text-sm font-bold text-slate-800">Comparar com uma apropriação final</summary><p className="my-3 text-xs text-slate-500">Importe o Excel final com DATA, SS e SOMA TOTAL (R$). O comparativo usa a data selecionada.</p><button className="btn-neutro" disabled={disabled} onClick={()=>uploads.current.reference.click()}><Upload size={15}/>Selecionar apropriação .xlsx</button><input hidden ref={node=>uploads.current.reference=node} type="file" accept=".xlsx" onChange={e=>{importReference(e.target.files[0]);e.target.value='';}}/>{comparison?<><p className="my-3 text-xs text-slate-500">{comparison.nome} · {comparison.registros} linhas em {day(dia)}</p><div className="ad-table-scroll"><table className="ad-grid"><thead><tr><th>SS</th><th className="ad-money">Aprovado</th><th className="ad-money">Referência</th><th className="ad-money">Diferença</th></tr></thead><tbody>{[...new Set([...perSs.map(r=>r.ss),...Object.keys(comparison.porSs)])].sort().map(ss=>{const current=perSs.find(r=>r.ss===ss)?.total||'0',reference=comparison.porSs[ss]||'0';return <tr key={ss}><td>{ss}</td><td className="ad-money">{money(current)}</td><td className="ad-money">{money(reference)}</td><td className="ad-money">{money(D(current).minus(reference))}</td></tr>;})}</tbody></table></div></>:null}</details>:null}
    <datalist id="ad-ss-options">{options.map(s=><option value={s} key={s}/>)}</datalist>
    <ModalBase aberto={!!detail} titulo={detailCurrent?.nome||'Lançamento'} subtitulo={detailCurrent?detailCurrent.matricula+' · '+day(dia):''} onFechar={()=>{if(!detailDisabled)setDetail(null);}} tamanho="lg">
      {detailCurrent?<form className="ad-detail" onSubmit={e=>{e.preventDefault();applyOne(detailCurrent,allocations);}}><div className="ad-detail-section"><h3>Origem do lançamento</h3>{detailCurrent.ponto?<p className="ad-source-line">Ponto · linha {detailCurrent.ponto.linha||detailCurrent.ponto.origem||'—'} · {detailCurrent.ponto.justificativa} · {hours(detailCurrent.horasNormais)} normais · {hours(detailCurrent.ponto.extra50||0)} HE 50% · {hours(detailCurrent.ponto.noturno||0)} noturno</p>:null}{detailCurrent.rdo.map((r,i)=><p className="ad-source-line" key={'r'+i}>RDO · linha {r.linha} · {r.ss||'sem SS'} · {r.entrada}–{r.saida} {r.encarregado?'· '+r.encarregado:''}</p>)}{detailCurrent.partes.map((r,i)=><p className="ad-source-line" key={'p'+i}>Parte diária · linha {r.linha} · {r.tag} · {r.ss} · {r.nome}{r.origemTrack?.relatorio?' · '+r.origemTrack.relatorio:''}{r.statusAprovacao?' · '+r.statusAprovacao:''}{r.statusOperacional?' · '+r.statusOperacional:''}</p>)}{detailCurrent.semFrente.length?<p className="ad-info">O RDO lista a matrícula em Sem Frente Mapeada. A presença é definida pelo ponto tratado.</p>:null}<p>Item base {detailCurrent.base?.codigoItem||'a confirmar'} · {doc.itens.find(i=>i.codigo===detailCurrent.base?.codigoItem)?.descricao||detailCurrent.funcao}</p></div><div className="ad-detail-section"><h3>SS e divisão da parcela</h3><p>Use 100% para uma única SS ou informe percentuais que somem 100%.</p><div className="ad-chips">{[...new Set([...detailCurrent.codigos,...detailCurrent.codigosPartes,detailCurrent.ultimaSs].filter(Boolean))].map(s=><button type="button" key={s} disabled={closed||detailDisabled} onClick={()=>setAllocations(old=>old.map((a,i)=>i===0?{...a,ss:s}:a))}>{s}{s===detailCurrent.ultimaSs?' · última SS':''}</button>)}</div><fieldset disabled={closed||detailDisabled}>{allocations.map((a,index)=><div className="ad-allocation" key={index}><input aria-label="SS do destino" required list="ad-ss-options" placeholder="Obra ou código" value={a.ss} onChange={e=>setAllocations(old=>old.map((r,i)=>i===index?{...r,ss:e.target.value}:r))}/><input aria-label="Percentual" required inputMode="decimal" value={a.percentual} onChange={e=>setAllocations(old=>old.map((r,i)=>i===index?{...r,percentual:e.target.value.replace(',','.')}:r))}/><span>%</span><button type="button" aria-label="Remover destino" disabled={allocations.length===1} onClick={()=>setAllocations(old=>old.filter((_,i)=>i!==index))}><X size={16}/></button></div>)}<button type="button" className="ad-subtle" onClick={()=>setAllocations(old=>[...old,{ss:'',percentual:'0'}])}><Plus size={14}/>Adicionar destino</button></fieldset></div>{detailCurrent.equipamento&&detailCurrent.conflito?<p className="ad-info">Confirme os registros acima. Este lançamento representa uma diária para esta TAG.</p>:null}{extraItems.length?<div className="ad-detail-section"><h3>Itens de adicionais</h3>{extraItems.map(extra=><p className="ad-source-line" key={extra.kind}>{extra.kind==='20'?'Adicional noturno':extra.kind==='30'?'Periculosidade':'HE '+extra.kind+'%'} · {hours(extra.quantity)} · {extra.item?extra.item.codigo+' · '+extra.item.descricao:'Associação a conferir na QQP'}</p>)}<p>As tarifas e os itens contratuais ficam em <Link to="/medicao/apropriacao/qqp" className="text-omega-700 underline">QQP e adicionais</Link>.</p></div>:null}<div className="ad-detail-section"><h3>Justificativa / controle</h3><input aria-label="Justificativa do lançamento" placeholder="Ex.: atestado, folga ou duplicidade" disabled={closed||detailDisabled} value={reason} onChange={e=>setReason(e.target.value)}/></div><div className="ad-detail-footer"><button type="button" className="btn-neutro" disabled={detailDisabled} onClick={()=>setDetail(null)}>Voltar</button>{!closed?<div><button type="button" className="btn-neutro" disabled={detailDisabled} onClick={saveControl}>Salvar como controle</button><button className="btn-primario" disabled={detailDisabled||!detailCurrent.presente}>Salvar e aprovar</button></div>:null}</div></form>:null}
    </ModalBase>
    <ModalBase aberto={!!deleteRows} titulo={deleteRows?.length===1?'Excluir registro':'Excluir registros selecionados'} tamanho="md" onFechar={()=>{if(!pending)setDeleteRows(null);}}><div className="ad-pad"><p>{deleteRows?.length===1?<>Excluir <strong>{deleteRows[0].nome}</strong> da apropriação de {day(deleteRows[0].data)}?</>:<>Excluir os {deleteRows?.length} registros selecionados da apropriação de {day(dia)}?</>}</p><p>Os lançamentos e aprovações desses registros serão removidos. O ponto, as fontes importadas e os cadastros ficam preservados.</p><div className="ap-modal-actions"><button type="button" className="btn-neutro" disabled={pending} onClick={()=>setDeleteRows(null)}>Cancelar</button><button type="button" className="btn-perigo" disabled={disabled} onClick={()=>removeRows(deleteRows)}>Excluir</button></div></div></ModalBase>
    <ModalBase aberto={trackLogin.aberto} titulo="Conectar ao Omega-Track" tamanho="md" onFechar={()=>{if(!pending)setTrackLogin({aberto:false,matricula:'',senha:''});}}><form className="ad-pad space-y-4" onSubmit={connectTrack}><p>Use o acesso administrativo do Track para consultar as partes diárias da equipe.</p><label className="ap-field"><span>Matrícula do Track</span><input aria-label="Matrícula do Track" autoComplete="username" required value={trackLogin.matricula} onChange={e=>setTrackLogin(old=>({...old,matricula:e.target.value}))}/></label><label className="ap-field"><span>Senha do Track</span><input aria-label="Senha do Track" type="password" autoComplete="current-password" required value={trackLogin.senha} onChange={e=>setTrackLogin(old=>({...old,senha:e.target.value}))}/></label><div className="ap-modal-actions"><button className="btn-neutro" type="button" disabled={pending} onClick={()=>setTrackLogin({aberto:false,matricula:'',senha:''})}>Cancelar</button><button className="btn-primario" disabled={pending}>Conectar</button></div></form></ModalBase>
    <ModalBase aberto={!!confirmation} titulo={['import','metrics','track'].includes(confirmation?.tipo)?'Revisar importação':'Aprovar sugestões'} onFechar={()=>{if(!pending)setConfirmation(null);}} tamanho="md"><div className="ad-pad">{['import','metrics','track'].includes(confirmation?.tipo)?<p>A importação altera dados em {confirmation.datas.map(day).join(', ')}. Reiniciar as aprovações dessas datas?</p>:<p>Aprovar {confirmation?.rows?.length} sugestão(ões) únicas deste filtro?</p>}<div className="ap-modal-actions"><button type="button" disabled={pending} className="btn-neutro" onClick={()=>setConfirmation(null)}>Cancelar</button><button type="button" disabled={pending} className="btn-primario" onClick={()=>confirmation.tipo==='track'?importTrack(true,confirmation):confirmation.tipo==='metrics'?importMetrics(true,confirmation):confirmation.tipo==='import'?upload(confirmation.fonte,confirmation.file,true):applyBatch(confirmation.rows,row=>[{ss:row.codigos[0],percentual:'100'}])}>Confirmar</button></div></div></ModalBase>
  </section>;
}
