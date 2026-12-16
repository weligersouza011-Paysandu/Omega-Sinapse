import {normalizarTag as tag,extrairSs as ss} from './referencias.mjs';
import {sameDocument} from '../gerador-bm/client/sync-recovery.mjs';
export {sameDocument};
import XLSX from 'xlsx';
import {createHash} from 'node:crypto';
import {D,isDate,normalize as norm,sourceClock as clock,excelDate} from '../gerador-bm/client/measurement-common.mjs';
const id=v=>/^\d+$/.test(String(v??'').trim())?String(Number(v)):String(v??'').trim();
const date=v=>typeof v==='number'?excelDate(v):/^\d{4}-\d{2}-\d{2}/.test(String(v))?String(v).slice(0,10):String(v??'').replace(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/,(_,d,m,y)=>`${y}-${m.padStart(2,'0')}-${d.padStart(2,'0')}`);
const hours=v=>typeof v==='number'?D(v).mul(24).toString():/^\d{1,2}:\d{2}/.test(String(v))?String(v).split(':').reduce((a,n,i)=>a.plus(D(n).div(i===0?1:i===1?60:3600)),D(0)).toString():'0';
export function importarFonteDiaria(bytes,tipo,nome){
  if(!['ponto','rdo','partes'].includes(tipo))throw Error('Tipo de fonte inválido.');
  if(bytes.length>30*1024*1024)throw Error('Selecione um XLSX de até 30 MB.');
  const wb=XLSX.read(bytes,{type:'buffer',cellHTML:false});const books=wb.SheetNames.map(name=>[name,XLSX.utils.sheet_to_json(wb.Sheets[name],{header:1,raw:true,defval:null})]);
  function rowsFor(test,sheet,optional=false){for(const [name,rows]of books){if(sheet&&norm(name)!==norm(sheet))continue;const i=rows.findIndex(row=>test(row.map(norm)));if(i>=0)return rows.slice(i+1).map((r,n)=>[r,n+i+2,name]).filter(([r])=>r.some(v=>v!==null&&v!==''));}if(optional)return [];throw Error('Cabeçalho não reconhecido. Use o formato do ponto tratado, RDO ou parte diária do piloto.');}
  const registros=[];
  if(tipo==='ponto')for(const [r,linha,aba]of rowsFor(h=>h[0]==='MAT'&&h[4]==='DIA'&&h[9]==='TOTAL NORMAIS')){if(!r[0]||!isDate(date(r[4])))continue;registros.push({matricula:id(r[0]),data:date(r[4]),nome:String(r[1]||''),funcao:String(r[2]||''),departamento:String(r[3]||''),entrada1:clock(r[5]),saida1:clock(r[6]),entrada2:clock(r[7]),saida2:clock(r[8]),normais:hours(r[9]),noturno:hours(r[10]),extra50:hours(r[15]),extra100:'0',justificativa:norm(r[16]),linha,aba});}
  if(tipo==='partes')for(const [r,linha,aba]of rowsFor(h=>h[0]==='MATRICULA DO OPERADOR'&&h[2]==='TAG DO VEICULO'&&h[4]==='DATA')){if(!r[2]||!isDate(date(r[4])))continue;registros.push({matricula:id(r[0]),data:date(r[4]),nome:String(r[1]||''),tag:tag(r[3]||r[2]),descricao:String(r[5]||''),ss:ss(r[5],r[6]),linha,aba});}
  if(tipo==='rdo'){
    const clean=value=>norm(value).replace(/[^A-Z0-9]+/g,' ').trim();
    const aliases={data:['DATA'],matricula:['MATRICULA'],nome:['COLABORADOR','NOME','NOME DO COLABORADOR'],funcao:['FUNCAO','CARGO'],entrada:['HORA ENTRADA','ENTRADA'],saida:['HORA SAIDA','SAIDA'],frente:['FRENTE DE SERVICO'],ss:['SS'],encarregado:['ENCARREGADO'],om:['N OM','NUMERO OM','OM'],contrato:['CONTRATO'],comentario:['COMENTARIO'],tag:['PLACA TAG','TAG DO VEICULO','TAG'],modelo:['MODELO','DESCRICAO'],classificacao:['CLASSIFICACAO'],horas:['HORAS','TOTAL HORAS']};
    function readRdo(sheet,required,consume){
      const book=books.find(([name])=>norm(name)===norm(sheet));if(!book)return;
      const [aba,rows]=book;let columns,header=-1;
      for(let i=0;i<Math.min(rows.length,20);i++){const labels=rows[i].map(clean),map={};for(const [key,names]of Object.entries(aliases)){const col=labels.findIndex(v=>names.includes(v));if(col>=0)map[key]=col;}if(required.every(key=>map[key]!==undefined)){columns=map;header=i;break;}}
      if(header<0)throw Error('Cabeçalho da aba '+aba+' não reconhecido. Use o arquivo de Apropriação exportado pelo RDO.');
      for(let i=header+1;i<rows.length;i++){const row=rows[i];if(!row.some(v=>v!==null&&v!==''))continue;const get=key=>columns[key]===undefined?'':row[columns[key]]??'';const data=date(get('data'));if(!isDate(data))throw Error('Data inválida em '+aba+', linha '+(i+1)+'.');consume(get,{data,linha:i+1,aba,contrato:String(get('contrato')).trim()});}
    }
    readRdo('Vinculado a Frente',['data','matricula','nome','frente'],(get,base)=>{if(!get('matricula'))throw Error('Matrícula ausente em '+base.aba+', linha '+base.linha+'.');registros.push({...base,matricula:id(get('matricula')),matriculaOrigem:String(get('matricula')).trim(),nome:String(get('nome')),funcao:String(get('funcao')),entrada:clock(get('entrada')),saida:clock(get('saida')),descricao:String(get('frente')),ss:ss(get('frente'),get('ss')),om:String(get('om')).trim(),encarregado:String(get('encarregado')),grupo:'frente'});});
    readRdo('Sem Frente Mapeada',['data','matricula','nome','comentario'],(get,base)=>{if(!get('matricula'))throw Error('Matrícula ausente em '+base.aba+', linha '+base.linha+'.');registros.push({...base,matricula:id(get('matricula')),matriculaOrigem:String(get('matricula')).trim(),nome:String(get('nome')),funcao:String(get('funcao')),descricao:String(get('comentario')),grupo:'sem'});});
    readRdo('Equipamentos',['data','tag','frente'],(get,base)=>{if(!get('tag'))throw Error('TAG ausente em '+base.aba+', linha '+base.linha+'.');registros.push({...base,tag:tag(get('tag')),identificacaoOrigem:String(get('tag')),nome:String(get('modelo')||get('classificacao')||get('tag')),entrada:clock(get('entrada')),saida:clock(get('saida')),normais:hours(get('horas')),descricao:String(get('frente')),ss:ss(get('frente'),get('ss')),om:String(get('om')).trim(),encarregado:String(get('encarregado')),grupo:'equip'});});
  }
  if(!registros.length)throw Error('Nenhum registro com data foi encontrado neste arquivo.');
  if(registros.length>30000)throw Error('A fonte excede 30 mil registros. Importe por competência.');
  const linhasLidas=registros.length;let unicos=registros;
  if(tipo==='rdo'){const map=new Map();for(const record of registros){const {linha,aba,matriculaOrigem,...values}=record,key=JSON.stringify(values);if(map.has(key))map.get(key).linhasOrigem.push(linha);else map.set(key,{...record,linhasOrigem:[linha]});}unicos=[...map.values()];}
  return {nome,sha256:createHash('sha256').update(bytes).digest('hex'),registros:unicos,tipo,linhasLidas,duplicados:linhasLidas-unicos.length};
}

export function aplicarFonteDiaria(doc,source,confirmar=false){
  const datas=[...new Set(source.datas||source.registros.map(r=>r.data))].sort();
  if(datas.some(d=>d<doc.configuracao.inicio||d>doc.configuracao.fim))throw Error('O arquivo contém datas fora da competência selecionada. Selecione a apropriação correspondente.');
  const changed=[];for(const data of datas){const day=doc.fluxoDiario?.dias?.[data];const records=source.registros.filter(r=>r.data===data),prior=day?.fontes?.[source.tipo]?.registros;
    if(day?.encerrado&&!(['metrics','track'].includes(source.origem)&&sameDocument(prior,records)))throw Error('Reabra as datas encerradas antes de importar novos registros.');
    if(!sameDocument(prior,records)&&(Object.keys(day?.decisoes||{}).length||doc.lancamentos.some(l=>l.data===data&&!l.controle)))changed.push(data);
  }
  if(changed.length&&!confirmar)return {confirmacaoNecessaria:true,datasAlteradas:changed,datas,registros:source.registros.length};
  const next=structuredClone(doc);next.fluxoDiario??={dias:{}};next.fluxoDiario.dias??={};
  for(const data of datas){if(['metrics','track'].includes(source.origem)&&next.fluxoDiario.dias[data]?.encerrado)continue;const day=next.fluxoDiario.dias[data]??={fontes:{},decisoes:{},encerrado:false};day.fontes??={};day.decisoes??={};day.fontes[source.tipo]={nome:source.nome,sha256:source.sha256,...(source.origem?{origem:source.origem}:{}),registros:source.registros.filter(r=>r.data===data)};
    if(changed.includes(data)){day.decisoes={};next.lancamentos.filter(l=>l.data===data).forEach(l=>{l.aprovado=false;});}
    if(source.tipo==='ponto'){
      next.pontos=next.pontos.filter(p=>p.data!==data);for(const p of day.fontes.ponto.registros)next.pontos.push({...p,id:crypto.randomUUID()});
      const byMat=new Map(day.fontes.ponto.registros.map(p=>[p.matricula,p]));
      for(const l of next.lancamentos.filter(l=>l.data===data&&l.origemDiaria&&!l.controle)){
        const p=byMat.get(l.matricula);if(!p)continue;
        l.entrada=p.entrada1;l.saida=p.saida2||p.saida1;l.usarPonto=true;delete l.horasTrabalhadas;l.proporcional=null;
        l.rateioDiario={grupo:l.matricula+'|'+data,percentual:l.origemDiaria.percentual||'100'};
        l.adicionais={20:p.noturno||'0',30:'0',50:p.extra50||'0',100:p.extra100||'0'};
      }
    }
  }
  return {documento:next,datas,registros:source.registros.length,aprovacoesReabertas:changed};
}

export function importarComparacaoDiaria(bytes,nome,data){
  if(!isDate(data))throw Error('Selecione uma data válida para a comparação.');
  if(bytes.length>30*1024*1024)throw Error('Selecione um XLSX de até 30 MB.');
  const wb=XLSX.read(bytes,{type:'buffer',cellHTML:false}),ssTotals={},items=new Map();let count=0;
  for(const name of wb.SheetNames){const sheet=wb.Sheets[name],rows=XLSX.utils.sheet_to_json(sheet,{header:1,raw:true,defval:null});
    const h=rows.findIndex(r=>r.some(c=>norm(c)==='DATA')&&r.some(c=>norm(c)==='SS')&&r.some(c=>norm(c).startsWith('SOMA TOTAL')||norm(c)==='TOTAL'));
    if(h<0)continue;const headers=rows[h].map(norm),ssCol=headers.indexOf('SS'),dateCol=headers.indexOf('DATA'),totalCol=headers.findIndex(c=>c.startsWith('SOMA TOTAL')||c==='TOTAL'),itemCol=headers.indexOf('ITEM DA QQP'),qtyCol=headers.indexOf('PROPORCIONAL'),baseCol=headers.indexOf('HN (R$)');
    for(let r=h+1;r<rows.length;r++){
      if(date(rows[r][dateCol])!==data)continue;
      const cell=sheet[XLSX.utils.encode_cell({r,c:totalCol})];if(cell?.t==='e'||typeof cell?.v!=='number'||!Number.isFinite(cell.v))continue;
      const code=norm(rows[r][ssCol])||'(SEM SS)';ssTotals[code]=D(ssTotals[code]).plus(cell.v).toString();count++;
      const item=rows[r][itemCol],qty=sheet[XLSX.utils.encode_cell({r,c:Math.max(qtyCol,0)})],base=sheet[XLSX.utils.encode_cell({r,c:Math.max(baseCol,0)})];
      if(itemCol>=0&&qtyCol>=0&&baseCol>=0&&item&&qty?.t==='n'&&base?.t==='n'){const key=JSON.stringify([code,String(item)]);if(!items.has(key))items.set(key,{ss:code,item:String(item),quantidade:'0',total:'0'});const entry=items.get(key);entry.quantidade=D(entry.quantidade).plus(qty.v).toString();entry.total=D(entry.total).plus(base.v).toString();}
    }
    if(count)return {nome,data,registros:count,porSs:ssTotals,itens:[...items.values()]};
  }
  throw Error('Não encontrei valores para a data selecionada nas colunas DATA, SS e SOMA TOTAL (R$).');
}
