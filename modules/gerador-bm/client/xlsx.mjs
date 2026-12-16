import {unzipSync,zipSync,strFromU8,strToU8} from './vendor/fflate.mjs';
import {D,sum,clone,normalize,audit,ssTotal,validateProject} from './core.mjs';
import {buildBusBasis,receiveBusBasis,calculateBusRateio,applyBusRateio} from './bus.mjs';
import {prepareAppropriation,applyAppropriationCalculation,advanceAppropriationPeriod} from './appropriation.mjs';
import {repriceManualAmounts} from './manual.mjs';
import {isExcludedAppropriationStatus} from './appropriation-status.mjs';
export const xmlEscape=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'}[c]));
const decode=s=>s.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi,(_,v)=>v[0]==='#'?String.fromCodePoint(parseInt(v.slice(v[1].toLowerCase()==='x'?2:1),v[1].toLowerCase()==='x'?16:10)):({amp:'&',lt:'<',gt:'>',quot:'"',apos:"'"}[v]));
const attrs=s=>Object.fromEntries([...s.matchAll(/([\w:.-]+)\s*=\s*(["'])(.*?)\2/g)].map(m=>[m[1],decode(m[3])]));
export function colName(n){let s='';for(;n;n=Math.floor((n-1)/26))s=String.fromCharCode(65+(n-1)%26)+s;return s;}
export function parseSheet(text,strings=[]){
  const cells={};for(const m of text.matchAll(/<(?:\w+:)?c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/(?:\w+:)?c>)/g)){
    const a=attrs(m[1]);if(!a.r||!m[2])continue;const body=m[2],v=body.match(/<(?:\w+:)?v(?:\s[^>]*)?>([\s\S]*?)<\/(?:\w+:)?v>/);let value=v?decode(v[1]):null;
    if(a.t==='s'&&value!==null)value=strings[Number(value)]??'';
    if(a.t==='inlineStr')value=[...body.matchAll(/<(?:\w+:)?t(?:\s[^>]*)?>([\s\S]*?)<\/(?:\w+:)?t>/g)].map(x=>decode(x[1])).join('');
    if(value!==null||/<(?:\w+:)?f\b/.test(body))cells[a.r]={v:value??'',t:a.t||'n',formula:/<(?:\w+:)?f\b/.test(body)};
  }return cells;
}
export function readWorkbook(buffer){
  const bytes=buffer instanceof Uint8Array?buffer:new Uint8Array(buffer);if(bytes.length>30*1024*1024)throw Error('Use um XLSX de até 30 MB.');
  let meta;try{meta=unzipSync(bytes,{filter:f=>['xl/workbook.xml','xl/_rels/workbook.xml.rels'].includes(f.name)&&f.originalSize<20000000});}catch{throw Error('Não foi possível ler o arquivo. Selecione uma planilha XLSX válida.');}
  if(!meta['xl/workbook.xml']||!meta['xl/_rels/workbook.xml.rels'])throw Error('O arquivo não é um XLSX reconhecido.');
  const rel=Object.fromEntries([...strFromU8(meta['xl/_rels/workbook.xml.rels']).matchAll(/<Relationship\b([^>]+)\/?\s*>/g)].map(m=>{const a=attrs(m[1]);return [a.Id,a.Target];}));
  const sheets=[...strFromU8(meta['xl/workbook.xml']).matchAll(/<sheet\b([^>]+)\/?\s*>/g)].map(m=>{const a=attrs(m[1]);let target=rel[a['r:id']]||'';target=target.startsWith('/')?target.slice(1):'xl/'+target;return {name:a.name,path:target};});
  const allowed=sheets.filter(s=>['BMM GERAL','SSs ATIVAS NO PERIODO','APROPRIAÇÃO','QQP TAC3','HORA EXTRA','CALENDARIO','EFETIVO 5'].includes(s.name)||s.name.startsWith('NOVO BM'));
  const paths=new Set([...allowed.map(s=>s.path),'xl/sharedStrings.xml']);let expanded=0;
  const hasAppropriation=allowed.some(s=>s.name==='APROPRIAÇÃO');
  const parts=unzipSync(bytes,{filter:f=>{if(!paths.has(f.name)&&!(hasAppropriation&&/^xl\/(pivotTables\/(?:_rels\/)?pivotTable\d+\.xml(?:\.rels)?|pivotCache\/pivotCacheDefinition\d+\.xml)$/.test(f.name)))return false;expanded+=f.originalSize;if(expanded>120*1024*1024)throw Error('A planilha expandida excede o limite de leitura.');return true;}});
  const strings=[];if(parts['xl/sharedStrings.xml'])for(const si of strFromU8(parts['xl/sharedStrings.xml']).matchAll(/<si\b[^>]*>([\s\S]*?)<\/si>/g))strings.push([...si[1].matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map(x=>decode(x[1])).join(''));
  return {sheets:Object.fromEntries(allowed.filter(s=>parts[s.path]).map(s=>[s.name,parseSheet(strFromU8(parts[s.path]),strings)])),names:sheets.map(s=>s.name),busPivotDefaults:hasAppropriation?busPivotDefaults(parts):null};
}
function busPivotDefaults(parts){
  // Optional import of the existing SS selection. The calculations themselves
  // use APROPRIAÇÃO rows and work when the source has no pivot tables at all.
  for(const p of Object.keys(parts).filter(p=>/^xl\/pivotTables\/pivotTable\d+\.xml$/.test(p))){
    const pivot=strFromU8(parts[p]);if(!/<rowFields\b[^>]*>\s*<field\b[^>]*x="11"/.test(pivot)||!/<dataField\b[^>]*fld="4"[^>]*subtotal="count"/.test(pivot))continue;
    const rels=parts[p.replace('/pivotTables/','/pivotTables/_rels/')+'.rels'];if(!rels)continue;
    const target=[...strFromU8(rels).matchAll(/<Relationship\b([^>]+)\/?\s*>/g)].map(m=>attrs(m[1])).find(a=>a.Type.endsWith('/pivotCacheDefinition'))?.Target;if(!target)continue;
    const pieces=('xl/pivotTables/'+target).split('/'),resolved=[];for(const v of pieces)if(v==='..')resolved.pop();else if(v&&v!=='.')resolved.push(v);
    const cache=parts[resolved.join('/')];if(!cache)continue;
    const fields=[...strFromU8(cache).matchAll(/<cacheField\b[^>]*?(?:\/>|>([\s\S]*?)<\/cacheField>)/g)];
    const values=[...(fields[11]?.[1]?.match(/<sharedItems\b[^>]*>([\s\S]*?)<\/sharedItems>/)?.[1]||'').matchAll(/<(?:s|m|n|d|b|e)\b([^>]*?)\/>/g)].map(m=>attrs(m[1]).v);
    const pivotFields=[...pivot.matchAll(/<pivotField\b[^>]*?(?:\/>|>([\s\S]*?)<\/pivotField>)/g)],items=pivotFields[11]?.[1]||'';
    const eligibleRawSs=[...items.matchAll(/<item\b([^>]*?)\/>/g)].map(m=>attrs(m[1])).filter(a=>a.h!=='1'&&a.x!==undefined).map(a=>values[+a.x]).filter(Boolean);
    if(eligibleRawSs.length)return {eligibleRawSs};
  }
  return null;
}
const val=(s,c,r,fallback='')=>s[c+r]?.v??fallback;
const numeric=(s,c,r)=>s[c+r]&&s[c+r].t!=='e'&&s[c+r].v!==''&&Number.isFinite(Number(s[c+r].v));
const nval=(s,c,r)=>numeric(s,c,r)?s[c+r].v:'0';
const rows=s=>Object.keys(s).reduce((max,a)=>Math.max(max,Number(a.match(/\d+/)[0])),1);
const normalizePeriod=v=>String(v||'').match(/(\d{2})\/(\d{2})\/(\d{4}).*?(\d{2})\/(\d{2})\/(\d{4})/);
function readItems(s,{code='A',description='J',unit='K',price='R',qty='Q',first=10}={}){
  const items=[],end=rows(s);for(let r=first;r<=end;r++)if(val(s,unit,r)&&numeric(s,price,r))items.push({id:val(s,code,r),description:val(s,description,r),unit:val(s,unit,r),price:val(s,price,r),contractQty:nval(s,qty,r),category:val(s,code,r).startsWith('2.2.1.2')?'Adicionais':'Importados',sourceRow:r});return items;
}
function ensureCatalog(p,items){const map=Object.fromEntries(p.items.map(i=>[i.id,i]));for(const item of items)if(!map[item.id]){p.items.push(item);p.layout.push({code:item.id,description:item.description,itemId:item.id,level:Math.min(item.id.split('.').length-1,5)});map[item.id]=item;}return map;}
function receiveContract(p,s,source){
  const sourceItems=readItems(s,{code:'B',description:'K',unit:'L',price:'S',qty:'R',first:11}),map=ensureCatalog(p,sourceItems);
  if(p.dataPolicy<2||!p.dataPolicy)return;
  for(const input of sourceItems){const item=map[input.id];if(item.pricingSource?.kind==='manual')continue;Object.assign(item,{description:input.description,unit:input.unit,price:input.price,contractQty:item.quantitySource?.kind==='manual'?item.contractQty:input.contractQty,pricingSource:{kind:'appropriation',...source}});}
  repriceManualAmounts(p);
  if(p.settings.contractValueSource!=='manual'){p.settings.contractValue=sum(p.items.map(i=>D(i.contractQty).mul(i.price))).toString();p.settings.contractValueSource='appropriation';}
  if(s.B1?.v)p.settings.qqpVersion=String(s.B1.v);
}
function baseSs(id){return {id,name:'Serviços da '+id,aliases:[id],included:true,revision:1,approved:false,quantities:{},origins:{},sourcePrices:{}};}
function replaceSs(p,next){const old=p.ss.find(s=>s.id===next.id);next.revision=old?old.revision+1:1;next.aliases=old?.aliases||next.aliases;next.name=old?.name||next.name;p.ss=p.ss.filter(s=>s.id!==next.id);p.ss.push(next);}
function addIssue(p,id,title,detail,ssId){p.referenceIssues=p.referenceIssues.filter(i=>i.id!==id);p.referenceIssues.push({id,title,detail,ssId,severity:'review',type:'import'});delete p.reviews[id];}
function sourceMeta(p,s,file){
  const bm=val(s,'Y',3),period=val(s,'X',6);
  if(bm&&String(bm)!==String(p.settings.measurement))addIssue(p,'metadata:'+file,'Número de medição diferente na origem',`${file}: BM ${bm}. Medição atual: ${p.settings.measurement}. Confira a competência antes do fechamento.`);
  const expected=`${p.settings.start.slice(8)}/${p.settings.start.slice(5,7)}/${p.settings.start.slice(0,4)}`;
  if(period&&!period.includes(expected))addIssue(p,'period:'+file,'Período diferente na origem',`${file}: ${period}. A configuração da aplicação foi mantida.`);
}
export function importWorkbook(p,workbook,file,hash,{reenviarApropriacao=false}={}){
  const alreadyKnown=p.imports.some(i=>i.hash===hash);
  if(alreadyKnown&&!(workbook.sheets['APROPRIAÇÃO']&&(reenviarApropriacao||!p.appropriation||p.modelDataCleanup?.needsSourceRefresh)))throw Error('Este arquivo já foi importado. Nenhuma quantidade foi duplicada.');
  const next=clone(p),s=workbook.sheets;let summary;
  if(next.dataPolicy>=2&&!s['APROPRIAÇÃO'])throw Error('Este BMM é somente um modelo de layout. Cadastre-o em Configuração → Modelos contratuais originais; envie a Apropriação para gerar os valores.');
  if(s['SSs ATIVAS NO PERIODO']){
    const main=s[Object.keys(s).find(k=>k.startsWith('NOVO BM'))];if(!main)throw Error('A aba de apresentação do geral não foi encontrada.');
    const items=readItems(main,{first:9});const map=ensureCatalog(next,items),matrix=s['SSs ATIVAS NO PERIODO'],matrixEnd=rows(matrix),sourceItemMap=Object.fromEntries(items.map(i=>[i.id,i]));let count=0;
    for(let c=4;c<=1000;c++){const col=colName(c),id=val(matrix,col,3);if(!id)break;const ss=baseSs(String(id));
      for(let r=5;r<=matrixEnd;r++){const item=val(matrix,'A',r);if(!map[item]||!numeric(matrix,col,r)||D(val(matrix,col,r)).isZero())continue;ss.quantities[item]=val(matrix,col,r);ss.sourcePrices[item]=sourceItemMap[item]?.price??map[item].price;ss.origins[item]={kind:'matrix',file,sheet:'SSs ATIVAS NO PERIODO',cell:col+r};}
      ss.source=file;replaceSs(next,ss);count++;
    }
    sourceMeta(next,main,file);summary=`${count} SS importadas do consolidado. As quantidades dessas SS foram substituídas.`;
    addIssue(next,'matrix:'+hash,'Origem individual das SS',`${file}: as quantidades vieram da matriz consolidada. Confira os BMMs individuais antes do fechamento.`);
  }else if(s['BMM GERAL']){
    const sheet=s['BMM GERAL'],id=String(val(sheet,'A',7));if(!id)throw Error('A identificação da SS não foi encontrada em A7.');
    const items=readItems(sheet),map=ensureCatalog(next,items),ss=baseSs(id);ss.source=file;
    for(const item of items){const r=item.sourceRow;if(!numeric(sheet,'U',r))continue;const q=nval(sheet,'U',r);if(D(q).isZero())continue;ss.quantities[item.id]=q;ss.sourcePrices[item.id]=item.price;ss.origins[item.id]={kind:sheet['U'+r]?.formula?'individual':'specific',file,sheet:'BMM GERAL',cell:'U'+r};}
    replaceSs(next,ss);summary=`BMM da SS ${id} importado. ${Object.keys(ss.quantities).length} itens com quantidade.`;
    if(String(val(sheet,'Y',1))!==String(next.settings.measurement))addIssue(next,'bm:'+hash,'Número de BM diferente',`${file}: BM ${val(sheet,'Y',1)}. Atual: ${next.settings.measurement}.`,id);
    if(String(val(sheet,'R',3))!==String(next.settings.contract))addIssue(next,'contract:'+hash,'Contrato diferente no BMM',`${file}: ${val(sheet,'R',3)}. Atual: ${next.settings.contract}.`,id);
    const period=normalizePeriod(val(sheet,'Y',5));if(period&&`${period[3]}-${period[2]}-${period[1]}`!==next.settings.start)addIssue(next,'ssperiod:'+hash,'Período diferente no BMM',`${file}: ${val(sheet,'Y',5)}. Confira a competência.`,id);
  }else if(s['APROPRIAÇÃO']){
    const newPeriod=advanceAppropriationPeriod(next,workbook);
    const source={file,hash,at:new Date().toISOString()};
    const sheet=s['APROPRIAÇÃO'],catalog=s['QQP TAC3'];if(catalog)receiveContract(next,catalog,source);
    next.appropriation=prepareAppropriation(next,workbook,source);
    next.appropriation.newPeriod=newPeriod;
    receiveBusBasis(next,buildBusBasis(sheet,source,workbook.busPivotDefaults,s.CALENDARIO));
    const result=applyAppropriationCalculation(next);
    if(!next.appropriation.records.length&&(!next.appropriation.ignored.length||next.appropriation.ignored.some(r=>!isExcludedAppropriationStatus(r.label))))throw Error('Nenhuma SS reconhecida no arquivo. Use os códigos de SS na coluna SS da Apropriação.');
    const bus=calculateBusRateio(next);if(!bus.errors.length)applyBusRateio(next);
    if(next.modelDataCleanup)next.modelDataCleanup.needsSourceRefresh=false;
    for(const ss of next.ss){
      const hasMovement=Object.values(ss.quantities).some(q=>!D(q).isZero());
      if(!hasMovement&&ss.included){ss.included=false;ss.autoExcluded=true;}
      else if(hasMovement&&ss.autoExcluded){ss.included=true;delete ss.autoExcluded;}
    }
    const retros=new Map();for(const r of next.appropriation.records)if(r.date&&(r.date<next.settings.start||r.date>next.settings.end))retros.set(r.ssId,(retros.get(r.ssId)||0)+1);
    next.referenceIssues=next.referenceIssues.filter(i=>!i.id.startsWith('retro:')&&!i.id.startsWith('ignored:'));
    for(const [id,count] of retros)addIssue(next,'retro:'+hash+':'+id,'Lançamentos fora do período',count+' registros de '+file+' fora da medição. Confira os complementos e o período.',id);
    summary=next.appropriation.records.length+' lançamentos calculados; '+next.appropriation.created.length+' SS cadastradas automaticamente. Valores manuais preservados. '+(bus.errors.length?'Confira o rateio de ônibus.':'Ônibus calculados e rateados.');
  }else throw Error('Modelo não reconhecido. Use um BMM individual, BMM Geral ou APROPRIAÇÃO no formato analisado.');
  if(!alreadyKnown)next.imports.unshift({id:crypto.randomUUID(),at:new Date().toISOString(),file,hash,summary});audit(next,'Arquivo importado',`${file} · ${summary}`);return validateProject(next);
}
export async function fileHash(buffer){return [...new Uint8Array(await crypto.subtle.digest('SHA-256',buffer))].map(v=>v.toString(16).padStart(2,'0')).join('');}
export {zipSync,strToU8};
