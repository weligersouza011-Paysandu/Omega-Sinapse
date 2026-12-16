import XLSX from 'xlsx';
import {createHash} from 'node:crypto';
import {emptyDocument} from './calculos.mjs';
import {D,timeSeconds,serialDate,normalize,excelDate as dateOf,sourceClock as clock} from '../gerador-bm/client/measurement-common.mjs';
import {unzipSync,zipSync,strFromU8,strToU8} from '../gerador-bm/client/vendor/fflate.mjs';
import {parseSheet,xmlEscape as esc} from '../gerador-bm/client/xlsx.mjs';

const val=(sheet,col,row)=>{const c=sheet?.[col+row];return c&&c.t!=='e'?c.v??'':'';};
const numeric=(sheet,col,row)=>{const c=sheet?.[col+row];return c&&c.t!=='e'&&typeof c.v==='number'&&Number.isFinite(c.v)?String(c.v):null;};
const text=(sheet,col,row)=>String(val(sheet,col,row)).trim();
const rowCount=sheet=>sheet?.['!ref']?XLSX.utils.decode_range(sheet['!ref']).e.r+1:0;
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');

export function importAppropriation(bytes,fileName='Apropriação.xlsx'){
  if(bytes.length>30*1024*1024)throw Error('Selecione um arquivo XLSX de até 30 MB.');
  const book=XLSX.read(bytes,{type:'buffer',cellFormula:true,cellNF:true,cellHTML:false});
  const source=book.Sheets['APROPRIAÇÃO'],calendar=book.Sheets.CALENDARIO,roster=book.Sheets['EFETIVO 5'],qqp=book.Sheets['QQP TAC3'];
  if(!source||!calendar||!roster||!qqp)throw Error('O modelo deve conter APROPRIAÇÃO, CALENDARIO, EFETIVO 5 e QQP TAC3.');
  const days=[];
  for(let r=9;r<=Math.min(rowCount(calendar),400);r++){
    const date=dateOf(val(calendar,'B',r));if(!date)continue;
    days.push({data:date,descricao:text(calendar,'E',r),horasNormais:numeric(calendar,'F',r)||'0',feriado:normalize(val(calendar,'E',r))==='FER'});
  }
  if(!days.length)throw Error('O calendário do arquivo não contém datas válidas.');
  const dates=days.map(d=>d.data).sort();
  const doc=emptyDocument({numero:fileName.match(/BMM?\s*(\d+)/i)?.[1]||'1',inicio:dates[0],fim:dates.at(-1)});
  doc.calendario=days;doc.configuracao.diasBase=numeric(calendar,'F',7)||String(days.filter(d=>D(d.horasNormais).gt(0)).length);
  const mapping=book.Sheets[' QQP CT251']||book.Sheets['QQP CT251']||{},types=new Map();
  for(let r=2;r<=rowCount(mapping);r++)if(text(mapping,'A',r))types.set(text(mapping,'A',r),text(mapping,'H',r));
  const codes=new Set();
  for(let r=11;r<=rowCount(qqp);r++){
    const code=text(qqp,'B',r),price=numeric(qqp,'S',r);if(!code||!text(qqp,'L',r)||price===null||codes.has(code))continue;
    codes.add(code);doc.itens.push({codigo:code,descricao:text(qqp,'K',r),unidade:text(qqp,'L',r),preco:price,quantidade:numeric(qqp,'R',r)||'0',tipo:types.get(code)||(code.startsWith('2.1')?'EQUIPAMENTOS':code.startsWith('1.1.4')?'MOI':code.startsWith('2.2.1.2')?'ADICIONAL':'MOD'),linhaOrigem:r});
  }
  const resources=new Map();
  for(let r=2;r<=rowCount(roster);r++){
    const code=text(roster,'A',r);if(!code||resources.has(code))continue;
    const resource={id:code,matricula:code,nome:text(roster,'B',r)||code,funcao:text(roster,'C',r),codigoItem:text(roster,'E',r),tipo:text(roster,'G',r)||types.get(text(roster,'E',r))||'MOD',ativo:true};
    resources.set(code,resource);
  }
  const rateSheet=book.Sheets['HORA EXTRA']||{};
  for(let r=5;r<=rowCount(rateSheet);r++){
    const code=text(rateSheet,'A',r);if(!code||!codes.has(code))continue;
    const prices={};for(const [kind,col]of [['20','I'],['30','K'],['50','E'],['100','G']]){const value=numeric(rateSheet,col,r);if(value!==null)prices[kind]=value;}
    if(Object.keys(prices).length)doc.tarifasAdicionais[code]=prices;
  }
  for(let r=2;r<=rowCount(source);r++){
    const code=text(source,'C',r),date=dateOf(val(source,'F',r));if(!code||!date)continue;
    if(!resources.has(code))resources.set(code,{id:code,matricula:code,nome:text(source,'D',r)||code,funcao:text(source,'E',r),codigoItem:text(source,'AD',r),tipo:text(source,'AF',r)||'MOD',ativo:true});
    const row={id:'linha-'+r,matricula:code,data:date,ss:text(source,'L',r),entrada:clock(val(source,'H',r)),saida:clock(val(source,'I',r)),intervalo:clock(val(source,'J',r))||'00:00',usarPonto:!!source['H'+r]?.f&&!!source['I'+r]?.f,criterio:source['K'+r]?.f?'':text(source,'K',r),codigoItem:text(source,'AD',r),proporcional:numeric(source,'U',r)||'0',adicionais:{},origem:{linha:r}};
    for(const [kind,col]of [['20','P'],['30','Q'],['50','R'],['100','S']]){
      const cell=source[col+r],value=numeric(source,col,r);
      row.adicionais[kind]=cell?.f&&value!==null?null:value||'0';
    }
    if(!source['T'+r]?.f&&numeric(source,'T',r)!==null)row.horasTrabalhadas=numeric(source,'T',r);
    const original=numeric(source,'AP',r);if(original!==null)row.origem.total=original;
    row.origem.proporcional=numeric(source,'U',r);
    doc.lancamentos.push(row);
  }
  doc.recursos=[...resources.values()];doc.ss=[...new Set(doc.lancamentos.map(r=>r.ss).filter(Boolean))];
  const points=book.Sheets['PONTO GERAL']||{};
  for(let r=2;r<=rowCount(points);r++){
    const code=text(points,'C',r),date=dateOf(val(points,'D',r));if(!code||!date||date<doc.configuracao.inicio||date>doc.configuracao.fim)continue;
    const entry={id:'ponto-'+r,matricula:code,data:date,entrada1:clock(val(points,'I',r)),saida1:clock(val(points,'J',r)),entrada2:clock(val(points,'K',r)),saida2:clock(val(points,'L',r)),justificativa:text(points,'H',r),origem:r};
    for(const [field,col]of [['noturno','N'],['extra50','S'],['extra100','T']]){const value=numeric(points,col,r);entry[field]=value===null?'':D(value).mul(24).toString();}
    doc.pontos.push(entry);
  }
  const faults={};for(const name of book.SheetNames){let count=0;for(const cell of Object.values(book.Sheets[name]))if(cell?.t==='e')count++;if(count)faults[name]=count;}
  doc.origem={arquivo:fileName,sha256:hash(bytes),abas:book.SheetNames,errosOrigem:faults,importadoEm:new Date().toISOString(),linhas:doc.lancamentos.length};
  return {documento:doc,estrutura:{abas:book.SheetNames,linhas:doc.lancamentos.length,recursos:doc.recursos.length,itens:doc.itens.length,pontos:doc.pontos.length,errosOrigem:faults}};
}

const attrs=text=>Object.fromEntries([...text.matchAll(/([\w:]+)="([^"]*)"/g)].map(m=>[m[1],m[2]]));
const decode=text=>text.replace(/&quot;/g,'"').replace(/&apos;/g,"'").replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/&amp;/g,'&');
const n=value=>({number:value===null||value===undefined||value===''?null:String(value)});
const excelTime=value=>timeSeconds(value)===null?null:String(timeSeconds(value)/86400);
const colName=index=>XLSX.utils.encode_col(index);

/** Change data cells inside the original OOXML package, retaining styles, images,
 * print settings, tables and all untouched sheets. No workbook-wide reserialization. */
export function exportAppropriation(doc,result,template){
  if(!template){
    const wb=XLSX.utils.book_new();
    const headers={APROPRIAÇÃO:['REP','DATA&MAT','MAT','NOME','FUNÇÃO','DATA','SEMANA','ENTRADA','SAÍDA','ALMOÇO','CRITÉRIO MANUAL','SS','H.E','ENTRADA 2','SAÍDA 2','20%','30%','50%','100%','HORA FRACIONADA','PROPORCIONAL','SAÍDA FRACIONADA','PROPORCIONAL AUX','H/H','EQUIPAMENTOS','DATA&MATR','CHECK H.E','BATEU PONTO','AUX01','ITEM DA QQP','FUNÇÃO DA QQP','TIPO','HN (R$)','PREÇO 20%','PREÇO 30%','PREÇO 50%','PREÇO 100%','VALOR 20%','VALOR 30%','VALOR 50%','VALOR 100%','TOTAL','SEMANA ISO','VERBA','VERIFICAÇÃO','SS'],CALENDARIO:['','DATA','','','DIA','JORNADA'],'EFETIVO 5':['MAT','NOME','FUNÇÃO','FUNÇÃO QQP','ITEM QQP','CUSTO','TIPO'],'QQP TAC3':['','CÓDIGO','','','','','','','','','DESCRIÇÃO','UNIDADE'],'PONTO GERAL':['','','MAT','DATA','','','','JUSTIFICATIVA','ENTRADA 1','SAÍDA 1','ENTRADA 2','SAÍDA 2'],'HORA EXTRA':['ITEM']};
    for(const [name,header]of Object.entries(headers))XLSX.utils.book_append_sheet(wb,XLSX.utils.aoa_to_sheet([header]),name);
    template=XLSX.write(wb,{type:'buffer',bookType:'xlsx'});
  }
  const zip=unzipSync(new Uint8Array(template)),read=key=>zip[key]?strFromU8(zip[key]):'',write=(key,value)=>zip[key]=strToU8(value);
  let workbook=read('xl/workbook.xml'),rels=read('xl/_rels/workbook.xml.rels');
  const targets=new Map([...rels.matchAll(/<Relationship\b[^>]*\/?\s*>/g)].map(m=>{const a=attrs(m[0]);return [a.Id,a.Target.startsWith('/')?a.Target.slice(1):'xl/'+a.Target.replace(/^\.\//,'')];}));
  const sheets=new Map([...workbook.matchAll(/<sheet\b[^>]*\/?\s*>/g)].map(m=>{const a=attrs(m[0]);return [decode(a.name),targets.get(a['r:id'])];}));
  const strings=[...read('xl/sharedStrings.xml').matchAll(/<si\b[^>]*>([\s\S]*?)<\/si>/g)].map(m=>[...m[1].matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)].map(t=>decode(t[1])).join(''));
  const originalQqp=parseSheet(read(sheets.get('QQP TAC3')),strings);
  function patch(name,records,{from=2,overlay=false,lastCol=46}={}){
    const file=sheets.get(name);if(!file)return;
    let xml=read(file);const rows=new Map([...xml.matchAll(/<row\b[^>]*\br="(\d+)"[^>]*>[\s\S]*?<\/row>/g)].map(m=>[Number(m[1]),m[0]]));
    const prototype=rows.get(from)||rows.get(2)||'',styles=new Map([...prototype.matchAll(/<c\b([^>]*)(?:\/>|>[\s\S]*?<\/c>)/g)].map(m=>{const a=attrs(m[1]);return [a.r?.replace(/\d+/g,''),a.s];}));
    if(!overlay)for(const key of rows.keys())if(key>=from)rows.delete(key);
    for(const [index,values]of records){
      const prior=rows.get(index)||'',existing=new Map(overlay?[...prior.matchAll(/<c\b([^>]*)(?:\/>|>[\s\S]*?<\/c>)/g)].map(m=>[attrs(m[1]).r?.replace(/\d+/g,''),m[0]]):[]);
      for(const [col,value]of Object.entries(values)){
        const prev=existing.get(col),style=prev?attrs(prev.slice(0,prev.indexOf('>')+1)).s:styles.get(col),s=style===undefined?'':` s="${style}"`,ref=col+index;
        const cell=value&&typeof value==='object'&&'number'in value?(value.number===null?`<c r="${ref}"${s}/>`:`<c r="${ref}"${s}><v>${esc(value.number)}</v></c>`):`<c r="${ref}"${s} t="inlineStr"><is><t xml:space="preserve">${esc(value)}</t></is></c>`;
        existing.set(col,cell);
      }
      const cells=[...existing].sort((a,b)=>XLSX.utils.decode_col(a[0])-XLSX.utils.decode_col(b[0])).map(r=>r[1]).join('');
      rows.set(index,`<row r="${index}">${cells}</row>`);
    }
    const end=Math.max(from,...rows.keys()),ref=`A1:${colName(lastCol-1)}${end}`;
    xml=xml.replace(/<sheetData\b[^>]*>[\s\S]*?<\/sheetData>/,`<sheetData>${[...rows].sort((a,b)=>a[0]-b[0]).map(r=>r[1]).join('')}</sheetData>`).replace(/<dimension\b[^>]*\/>/,`<dimension ref="${ref}"/>`);
    xml=xml.replace(/<autoFilter\b[^>]*\/>/g,`<autoFilter ref="A1:${colName(lastCol-1)}${end}"/>`);
    write(file,xml);
    const relFile=file.replace('/worksheets/','/worksheets/_rels/')+'.rels';
    for(const m of read(relFile).matchAll(/<Relationship\b[^>]*\/?\s*>/g)){
      const a=attrs(m[0]);if(!a.Type.endsWith('/table'))continue;
      const table=a.Target.startsWith('/')?a.Target.slice(1):'xl/'+a.Target.replace(/^\.\.\//,'');
      let tableXml=read(table);if(!tableXml)continue;
      if(!overlay){
        // Table widths and header rows belong to the template, not the used range.
        const range=tableXml.match(/\bref="([A-Z]+\d+):([A-Z]+)\d+"/);
        if(range)tableXml=tableXml.replace(/\bref="[^"]*"/g,`ref="${range[1]}:${range[2]}${Math.max(end,Number(range[1].match(/\d+/)[0])+1)}"`);
      }
      tableXml=tableXml.replace(/<calculatedColumnFormula\b[^>]*>[\s\S]*?<\/calculatedColumnFormula>/g,'');write(table,tableXml);
    }
  }
  const resourceMap=new Map(doc.recursos.map(r=>[r.matricula||r.id,r])),itemMap=new Map(doc.itens.map(i=>[i.codigo,i])),rep=new Map();
  for(const l of result.linhas){const key=l.matricula+'|'+l.data;rep.set(key,(rep.get(key)||0)+1);}
  patch('APROPRIAÇÃO',result.linhas.map((l,i)=>{const row=i+2,weekday=new Date(l.data+'T12:00:00Z').getUTCDay(),ss=l.ss,mat=l.matricula,date=serialDate(l.data);return [row,{
    A:n(rep.get(mat+'|'+l.data)),B:date+mat,C:mat,D:l.nome,E:resourceMap.get(mat)?.funcao||l.funcao,F:n(date),G:n(weekday+1),H:n(excelTime(l.entrada)),I:n(excelTime(l.saida)),J:n(excelTime(l.intervalo)),K:l.criterio,L:ss,M:n(l.adicionais['50']),N:n(excelTime(l.entrada)),O:n(excelTime(l.saida)),P:n(l.adicionais['20']),Q:n(l.adicionais['30']),R:n(l.adicionais['50']),S:n(l.adicionais['100']),T:n(l.horas),U:n(l.proporcional),V:n(excelTime(l.saida)?D(excelTime(l.saida)).mul(24):null),W:n(l.proporcional),X:n(l.horasNormais),Y:n(l.tipo==='EQUIPAMENTOS'?l.proporcional:0),Z:date+mat,AA:n(l.adicionais['50']),AB:l.entrada?'SIM':'NÃO',AC:'',AD:l.codigoItem,AE:l.funcao,AF:l.tipo,AG:n(l.valorNormal),AH:n(l.precos['20']),AI:n(l.precos['30']),AJ:n(l.precos['50']),AK:n(l.precos['100']),AL:n(l.valoresAdicionais['20']),AM:n(l.valoresAdicionais['30']),AN:n(l.valoresAdicionais['50']),AO:n(l.valoresAdicionais['100']),AP:n(l.total),AQ:n(isoWeek(l.data)),AR:n(l.preco),AS:'SINAPSE',AT:ss
  }];}));
  const calendarRows=[[7,{F:n(doc.configuracao.diasBase)}],...Array.from({length:Math.max(35,doc.calendario.length)},(_,i)=>{const d=doc.calendario[i];return [i+9,{B:n(d?serialDate(d.data):null),C:d?new Date(d.data+'T12:00:00Z').toLocaleDateString('pt-BR',{weekday:'long',timeZone:'UTC'}):'',D:n(d?new Date(d.data+'T12:00:00Z').getUTCDay()+1:null),E:d?(d.feriado?'FER':d.descricao):'',F:n(d?.horasNormais)}];})];
  patch('CALENDARIO',calendarRows,{overlay:true,lastCol:6});
  patch('EFETIVO 5',doc.recursos.map((r,i)=>[i+2,{A:r.matricula||r.id,B:r.nome,C:r.funcao,D:itemMap.get(r.codigoItem)?.descricao||'',E:r.codigoItem,F:n(itemMap.get(r.codigoItem)?.preco),G:r.tipo}]),{lastCol:10});
  patch('PONTO GERAL',doc.pontos.map((p,i)=>[i+2,{C:p.matricula,D:n(serialDate(p.data)),H:p.justificativa,I:n(excelTime(p.entrada1)),J:n(excelTime(p.saida1)),K:n(excelTime(p.entrada2)),L:n(excelTime(p.saida2)),M:n(pointWorked(p)),N:n(p.noturno?D(p.noturno).div(24):null),S:n(p.extra50?D(p.extra50).div(24):null),T:n(p.extra100?D(p.extra100).div(24):null)}]),{lastCol:31});
  const originalRows=new Map(Object.entries(originalQqp).filter(([ref])=>/^B\d+$/.test(ref)).map(([ref,c])=>[String(c.v),Number(ref.slice(1))]));
  let nextRow=Math.max(Object.keys(originalQqp).reduce((max,ref)=>Math.max(max,Number(ref.match(/\d+/)?.[0]||0)),10),...doc.itens.map(i=>i.linhaOrigem||0))+1;
  const currentCodes=new Set(doc.itens.map(i=>i.codigo)),removed=[];
  for(const [ref,cell]of Object.entries(originalQqp))if(/^B\d+$/.test(ref)&&!currentCodes.has(String(cell.v))){const row=Number(ref.slice(1));if(row>=11&&originalQqp['L'+row]?.v&&originalQqp['S'+row]?.t!=='e'&&Number.isFinite(Number(originalQqp['S'+row]?.v)))removed.push([row,{B:'',K:'',L:'',R:n(null),S:n(null),T:n(null)}]);}
  patch('QQP TAC3',[...removed,...doc.itens.map(item=>[item.linhaOrigem||originalRows.get(item.codigo)||nextRow++,{B:item.codigo,K:item.descricao,L:item.unidade,R:n(item.quantidade),S:n(item.preco),T:n(D(item.preco).mul(item.quantidade))}])],{overlay:true,lastCol:23});
  const rates=Object.entries(doc.tarifasAdicionais||{});patch('HORA EXTRA',rates.map(([code,p],i)=>[i+5,{A:code,B:itemMap.get(code)?.descricao||'',E:n(p['50']),G:n(p['100']),I:n(p['20']),K:n(p['30'])}]),{from:5,lastCol:11});
  // Native pivot tables remain usable and rebuild from the resized source table.
  for(const key of Object.keys(zip))if(/^xl\/pivotCache\/pivotCacheDefinition\d+\.xml$/.test(key))write(key,read(key).replace(/<pivotCacheDefinition\b([^>]*)>/,(_,a)=>`<pivotCacheDefinition${a.replace(/\s(?:refreshOnLoad|enableRefresh)="[^"]*"/g,'')} refreshOnLoad="1" enableRefresh="1">`));
  const summary=[['APROPRIAÇÃO · SINAPSE',`BM ${doc.configuracao.numero}`],['Período',doc.configuracao.inicio+' a '+doc.configuracao.fim],['Total',n(result.resumo.total)],['Horas',n(result.resumo.horas)],['Lançamentos',n(result.resumo.lancamentos)],['Pendências',n(result.resumo.erros)],['Observação','As abas auxiliares originais foram preservadas. As tabelas dinâmicas atualizam ao abrir. Este resumo corresponde aos dados exportados.'],[],['SS / JUSTIFICATIVA','LANÇAMENTOS','HORAS','PROPORCIONAL','VALOR'],...result.porSs.map(s=>[s.chave,n(s.linhas),n(s.horas),n(s.proporcional),n(s.total)]),[],['PENDÊNCIAS','MATRÍCULA','DATA','SS'],...result.diagnosticos.map(d=>[d.mensagem,d.matricula||'',d.data||'',d.ss||''])];
  let number=1;while(zip[`xl/worksheets/sinapse${number}.xml`])number++;
  const summaryPath=`xl/worksheets/sinapse${number}.xml`,sheetId=Math.max(0,...[...workbook.matchAll(/sheetId="(\d+)"/g)].map(m=>Number(m[1])))+1,rId='rIdSinapse'+number;
  write(summaryPath,`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><cols><col min="1" max="1" width="72" customWidth="1"/><col min="2" max="5" width="24" customWidth="1"/></cols><sheetData>${summary.map((values,i)=>`<row r="${i+1}">${values.map((value,j)=>{const ref=colName(j)+(i+1);return value&&typeof value==='object'?`<c r="${ref}"><v>${esc(value.number||0)}</v></c>`:`<c r="${ref}" t="inlineStr"><is><t>${esc(value)}</t></is></c>`;}).join('')}</row>`).join('')}</sheetData></worksheet>`);
  workbook=workbook.replace('</sheets>',`<sheet name="SINAPSE RESUMO${number>1?' '+number:''}" sheetId="${sheetId}" r:id="${rId}"/></sheets>`).replace(/<calcPr\b[^>]*\/>/,'<calcPr calcId="0" fullCalcOnLoad="1" forceFullCalc="1"/>');
  rels=rels.replace(/<Relationship\b[^>]*Type="[^"]*\/calcChain"[^>]*\/?\s*>/g,'').replace('</Relationships>',`<Relationship Id="${rId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sinapse${number}.xml"/></Relationships>`);
  delete zip['xl/calcChain.xml'];
  write('xl/workbook.xml',workbook);write('xl/_rels/workbook.xml.rels',rels);
  write('[Content_Types].xml',read('[Content_Types].xml').replace(/<Override\b[^>]*PartName="\/xl\/calcChain.xml"[^>]*\/>/g,'').replace('</Types>',`<Override PartName="/${summaryPath}" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>`));
  return zipSync(zip,{level:6});
}
function pointWorked(p){const a=timeSeconds(p.entrada1),b=timeSeconds(p.saida1),c=timeSeconds(p.entrada2),d=timeSeconds(p.saida2);let seconds=0;if(a!==null&&b!==null)seconds+=b-a+(b<a?86400:0);if(c!==null&&d!==null)seconds+=d-c+(d<c?86400:0);return seconds?String(seconds/86400):null;}
function isoWeek(value){const d=new Date(value+'T12:00:00Z');d.setUTCDate(d.getUTCDate()+4-(d.getUTCDay()||7));return Math.ceil((((d-new Date(Date.UTC(d.getUTCFullYear(),0,1)))/86400000)+1)/7);}

export {hash,unzipSync,zipSync,strFromU8,strToU8};
