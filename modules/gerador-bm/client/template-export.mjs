import {unzipSync,zipSync,strFromU8,strToU8} from './vendor/fflate.mjs';
import {D,sum,consolidated,included,ssTotal,normalize,busRateioIsCurrent} from './core.mjs';
import {parseSheet,xmlEscape,colName} from './xlsx.mjs';
import {retireDynamics,assertIndependent} from './retire-dynamics.mjs';
import {calculateBusRateio} from './bus.mjs';
import {appropriationIsCurrent} from './appropriation-signature.mjs';
import {clearTemplateData,clearUnusedStrings} from './template-data.mjs';

const esc=xmlEscape;
const decode=s=>String(s).replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi,(_,v)=>v[0]==='#'?String.fromCodePoint(parseInt(v.slice(v[1].toLowerCase()==='x'?2:1),v[1].toLowerCase()==='x'?16:10)):({amp:'&',lt:'<',gt:'>',quot:'"',apos:"'"}[v]));
const attrs=s=>Object.fromEntries([...s.matchAll(/([\w:.-]+)\s*=\s*(["'])(.*?)\2/g)].map(m=>[m[1],decode(m[3])]));
const letters=s=>s.match(/^[A-Z]+/)[0];
const colNumber=s=>[...s].reduce((n,c)=>n*26+c.charCodeAt(0)-64,0);
const cellOrder=(a,b)=>colNumber(letters(a))-colNumber(letters(b));
const at=(s,c,r,fallback='')=>s.cells[c+r]?.v??fallback;
const numeric=v=>v!==''&&v!=null&&Number.isFinite(Number(v));
const dayBR=d=>d.split('-').reverse().join('/');
const period=p=>`${dayBR(p.settings.start)} a ${dayBR(p.settings.end)}`;
const excelToday=()=>{const parts=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Sao_Paulo',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date());const v=Object.fromEntries(parts.map(x=>[x.type,x.value]));return (Date.UTC(+v.year,+v.month-1,+v.day)-Date.UTC(1899,11,30))/86400000;};

function openPackage(bytes){
  const input=bytes instanceof Uint8Array?bytes:new Uint8Array(bytes);if(input.length>30*1024*1024)throw Error('O modelo deve ter até 30 MB.');
  let expanded=0,parts;try{parts=unzipSync(input,{filter:f=>{expanded+=f.originalSize;if(expanded>180*1024*1024)throw Error('Modelo expandido muito grande.');return true;}});}catch(error){throw Error('Não foi possível abrir o modelo XLSX: '+error.message);}
  if(!parts['xl/workbook.xml']||!parts['xl/_rels/workbook.xml.rels'])throw Error('Selecione um modelo Excel XLSX válido.');
  if(Object.keys(parts).some(n=>n.startsWith('_xmlsignatures/')))throw Error('Este arquivo tem assinatura digital. Use o modelo contratual não assinado para gerar um novo boletim.');
  const rel=Object.fromEntries([...strFromU8(parts['xl/_rels/workbook.xml.rels']).matchAll(/<Relationship\b([^>]+)\/?\s*>/g)].map(m=>{const a=attrs(m[1]);return [a.Id,a.Target];}));
  const strings=[];if(parts['xl/sharedStrings.xml'])for(const si of strFromU8(parts['xl/sharedStrings.xml']).matchAll(/<si\b[^>]*>([\s\S]*?)<\/si>/g))strings.push([...si[1].matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map(m=>decode(m[1])).join(''));
  const sheets={};for(const match of strFromU8(parts['xl/workbook.xml']).matchAll(/<sheet\b([^>]+)\/?\s*>/g)){
    const a=attrs(match[1]);let path=rel[a['r:id']];if(!path)continue;path=path.startsWith('/')?path.slice(1):'xl/'+path;
    const xml=strFromU8(parts[path]);sheets[a.name]={name:a.name,id:a.sheetId,path,xml,get cells(){return this._cells??=(parseSheet(this.xml,strings));},updates:new Map()};
  }
  return {parts,sheets,removedFormulas:new Map(),changed:[]};
}
function profile(pkg,kind){
  const s=pkg.sheets;
  if(kind==='general'){
    const main=Object.values(s).find(v=>v.name.startsWith('NOVO BM'));
    if(!main||!s['SSs ATIVAS NO PERIODO']||at(main,'Y',8)!=='NO MÊS')throw Error('Use o arquivo BMM Geral no modelo com NOVO BM e SSs ATIVAS NO PERIODO.');
    let capacity=0;for(let c=4;c<1000;c++){if(normalize(at(s['SSs ATIVAS NO PERIODO'],colName(c),4))!=='QT. MES')break;capacity++;}
    if(!capacity)throw Error('O modelo não tem campos de composição por SS reconhecidos.');
    return {kind,main:main.name,capacity,sheetCount:Object.keys(s).length};
  }
  if(!s['BMM GERAL']||at(s['BMM GERAL'],'U',9)!=='NO MÊS')throw Error('Use um BMM individual no modelo contratual analisado.');
  return {kind:'ss',main:'BMM GERAL',capacity:null,sheetCount:Object.keys(s).length};
}
export function inspectTemplate(bytes,kind){const p=openPackage(bytes),info=profile(p,kind);return {...info,sheetNames:Object.keys(p.sheets)};}

function put(s,ref,value,{formula=null,preserveFormula=false}={}){
  if(!s)return;
  const number=typeof value!=='string'||numeric(value)&&value.trim()!=='';
  const spec={value:number?D(value).toString():String(value??''),number,formula,preserveFormula};
  const original=s.cells[ref];
  if(!s.updates.has(ref)&&formula===null&&original&&!original.formula&&original.v===spec.value&&((original.t==='n')===number))return;
  s.updates.set(ref,spec);
}
const text=(s,ref,value)=>put(s,ref,String(value??''),{preserveFormula:false});
const num=(s,ref,value)=>put(s,ref,D(value));
const calc=(s,ref,value,formula=null)=>put(s,ref,D(value),{preserveFormula:true,formula});
function formulaTag(body){return body.match(/<f\b[^>]*(?:\/>|>[\s\S]*?<\/f>)/)?.[0]||'';}
function rewriteSheet(s,pkg){
  const remaining=new Map(s.updates),removed=new Set();
  const write=(ref,attributes,body='')=>{
    const spec=remaining.get(ref);remaining.delete(ref);let f='';
    if(spec.formula!==null)f=`<f>${esc(spec.formula)}</f>`;
    else if(spec.preserveFormula)f=formulaTag(body);
    if(formulaTag(body)&&!f)removed.add(ref);
    const a=attributes.replace(/\s+t\s*=\s*(["']).*?\1/g,'');
    const ext=body.match(/<extLst\b[^>]*>[\s\S]*?<\/extLst>/)?.[0]||'';
    return spec.number?`<c${a}>${f}<v>${spec.value}</v>${ext}</c>`:f?`<c${a} t="str">${f}<v>${esc(spec.value)}</v>${ext}</c>`:`<c${a} t="inlineStr"><is><t xml:space="preserve">${esc(spec.value)}</t></is>${ext}</c>`;
  };
  let result=s.xml.replace(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g,(whole,a,body='')=>{const ref=attrs(a).r;return remaining.has(ref)?write(ref,a,body):whole;});
  if(remaining.size){
    result=result.replace(/<row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/row>)/g,(whole,a,body='')=>{
      const rn=attrs(a).r,refs=[...remaining.keys()].filter(ref=>ref.match(/\d+$/)[0]===rn).sort(cellOrder);if(!refs.length)return whole;
      const cells=[...body.matchAll(/<c\b([^>]*?)(?:\/>|>[\s\S]*?<\/c>)/g)].map(m=>({ref:attrs(m[1]).r,xml:m[0]}));
      for(const ref of refs){const col=letters(ref),style=cells.find(c=>letters(c.ref)===col)?.xml.match(/\bs="(\d+)"/)?.[1]||s.cells[col+String(Math.max(1,Number(rn)-1))]?.style||'0';cells.push({ref,xml:write(ref,` r="${ref}" s="${style}"`)});}
      cells.sort((x,y)=>cellOrder(x.ref,y.ref));const extra=body.replace(/<c\b[^>]*?(?:\/>|>[\s\S]*?<\/c>)/g,'');return `<row${a}>${cells.map(c=>c.xml).join('')}${extra}</row>`;
    });
  }
  if(remaining.size)throw Error(`O modelo não possui as linhas necessárias em ${s.name}: ${[...remaining.keys()].slice(0,4).join(', ')}. A estrutura do anexo foi preservada.`);
  if(removed.size)pkg.removedFormulas.set(s.id,removed);
  if(result!==s.xml){pkg.parts[s.path]=strToU8(result);pkg.changed.push({sheet:s.name,path:s.path,cells:[...s.updates.keys()]});}
}
function cleanCalcChain(pkg){
  const part='xl/calcChain.xml';if(!pkg.parts[part]||!pkg.removedFormulas.size)return;let current='1',emitted=null;
  const xml=strFromU8(pkg.parts[part]).replace(/<c\b([^>]*?)\/>/g,(whole,a)=>{const v=attrs(a);current=v.i||current;const removed=pkg.removedFormulas.get(current);if(removed==='all'||removed?.has(v.r))return '';let rest=a.replace(/\s+i="[^"]*"/g,'');if(current!==emitted){rest+=` i="${esc(current)}"`;emitted=current;}return `<c${rest}/>`;});
  pkg.parts[part]=strToU8(xml);
}
function catalogRows(s,known=new Set()){const map=new Map();for(const [ref,cell] of Object.entries(s.cells))if(/^A\d+$/.test(ref)){const r=Number(ref.slice(1));if(at(s,'K',r)&&/^\d+(?:\.\d+)+$/.test(String(cell.v))&&(known.has(cell.v)||numeric(at(s,'R',r))))map.set(cell.v,r);}return map;}
function checkCatalog(p,s,quantities){
  const rows=catalogRows(s,new Set(p.items.map(i=>i.id)));for(const item of p.items){const r=rows.get(item.id);if(r===undefined){if(D(quantities[item.id]).isZero()&&D(p.previousQuantities[item.id]).isZero())continue;throw Error(`O item ${item.id} não existe no modelo contratual. Cadastre um modelo aprovado que contenha esse item.`);}
  }return rows;
}
function fillMain(pkg,p,ss,info){
  const s=pkg.sheets[info.main],c=consolidated(p),q=ss?ss.quantities:c.quantities,rows=checkCatalog(p,s,q),map=Object.fromEntries(p.items.map(i=>[i.id,i]));let last=0;
  for(const [id,r] of rows){const i=map[id];if(!i)throw Error(`O item ${id} do modelo não está cadastrado na aplicação.`);last=Math.max(last,r);const price=D(i.price),previous=D(p.previousQuantities[id]),qty=D(q[id]),acc=previous.plus(qty),balance=D(i.contractQty).minus(acc);
    text(s,'J'+r,i.description);text(s,'K'+r,i.unit);num(s,'Q'+r,i.contractQty);num(s,'R'+r,i.price);
    num(s,'T'+r,previous);num(s,'U'+r,qty);
    if(ss){calc(s,'W'+r,acc);calc(s,'X'+r,balance);calc(s,'Y'+r,qty.mul(price));calc(s,'Z'+r,previous.mul(price));calc(s,'AA'+r,acc.mul(price));calc(s,'AB'+r,balance.mul(price));}
    else{num(s,'V'+r,acc);calc(s,'W'+r,balance);calc(s,'X'+r,previous.mul(price));calc(s,'Y'+r,qty.mul(price));calc(s,'Z'+r,acc.mul(price));calc(s,'AA'+r,balance.mul(price));}
  }
  // Section headings also contained table lookups in the original model. They
  // have no payable unit/tariff and must not retain a lookup to a deleted table.
  for(const [ref,cell] of Object.entries(s.cells))if(/^A\d+$/.test(ref)){
    const r=Number(ref.slice(1));if(!rows.has(cell.v)&&s.cells['U'+r]?.formula&&!at(s,'K',r)&&!numeric(at(s,'R',r))){
      if(!D(q[cell.v]).isZero())throw Error(`O agrupador ${cell.v} não tem preço contratual. Lance as quantidades nos itens de serviço.`);
      num(s,'U'+r,0);
    }
  }
  const totalRow=Object.keys(s.cells).find(ref=>/^J\d+$/.test(ref)&&at(s,'J',Number(ref.slice(1)))==='TOTAL DO CONTRATO');if(!totalRow)throw Error('O total contratual não foi localizado no modelo.');const tr=Number(totalRow.slice(1));
  const amount=sum([...rows].map(([id])=>D(q[id]).mul(map[id].price))),before=sum([...rows].map(([id])=>D(p.previousQuantities[id]).mul(map[id].price))),balance=sum([...rows].map(([id])=>D(map[id].contractQty).minus(D(p.previousQuantities[id]).plus(q[id]||0)).mul(map[id].price)));
  const first=ss?11:10;
  calc(s,'Y'+tr,amount,`SUM(Y${first}:Y${tr-1})`);
  if(ss){calc(s,'Z'+tr,before,`SUM(Z${first}:Z${tr-1})`);calc(s,'AA'+tr,before.plus(amount),`SUM(AA${first}:AA${tr-1})`);calc(s,'AB'+tr,balance,`SUM(AB${first}:AB${tr-1})`);num(s,'Y1',p.settings.measurement);text(s,'A1','BM '+p.settings.measurement);text(s,'R3',p.settings.contract);text(s,'Y3',new Intl.DateTimeFormat('pt-BR',{month:'long',year:'numeric',timeZone:'UTC'}).format(new Date(p.settings.end+'T12:00:00Z')).toUpperCase());text(s,'Y5',period(p));text(s,'A7',ss.id);text(s,'E7',ss.name);}
  else{calc(s,'X'+tr,before,`SUM(X${first}:X${tr-1})`);calc(s,'Z'+tr,before.plus(amount),`SUM(Z${first}:Z${tr-1})`);calc(s,'AA'+tr,balance,`SUM(AA${first}:AA${tr-1})`);text(s,'Y3',p.settings.measurement);text(s,'W3',p.settings.contract);text(s,'B4',p.settings.contract);text(s,'X6',period(p));num(s,'U2',p.settings.contractValue);calc(s,'U3',amount);num(s,'U4',p.settings.previousAmount);calc(s,'U5',D(p.settings.previousAmount).plus(amount));calc(s,'U6',D(p.settings.contractValue).minus(D(p.settings.previousAmount).plus(amount)));calc(s,'Z6',excelToday());}
  return {rows,amount,before,balance,totalRow:tr};
}
function fillMatrix(pkg,p,info){
  const s=pkg.sheets['SSs ATIVAS NO PERIODO'],members=included(p),main=pkg.sheets[info.main];if(members.length>info.capacity)throw Error(`O modelo geral possui ${info.capacity} colunas para SS, mas há ${members.length} SS incluídas. Use um modelo contratual aprovado com mais colunas.`);
  const c=consolidated(p),itemRows=catalogRows(main),lastCol=colName(3+info.capacity);let last=0;
  for(const [ref,cell] of Object.entries(s.cells))if(/^A\d+$/.test(ref)&&Number(ref.slice(1))>=5){const r=Number(ref.slice(1));last=Math.max(last,r);const id=cell.v;calc(s,'C'+r,D(c.quantities[id]),`SUM(D${r}:${lastCol}${r})`);for(let j=0;j<info.capacity;j++)num(s,colName(j+4)+r,members[j]?.quantities[id]||0);}
  for(let j=0;j<info.capacity;j++){const col=colName(j+4),member=members[j];text(s,col+'3',member?.id||'');calc(s,col+'1',member?ssTotal(p,member):0);calc(s,col+'2',member?sum(Object.values(member.quantities)):0);}
  for(const [ref,cell] of Object.entries(s.cells))if(/^[A-Z]+1$/.test(ref)&&colNumber(letters(ref))>3+info.capacity&&cell.formula)calc(s,ref,c.total,`SUM(D1:${lastCol}1)`);
}
function details(p,ss,prefix){return p.items.filter(i=>i.id.startsWith(prefix)&&!D(ss.quantities[i.id]).isZero()).map(i=>({...i,qty:D(ss.quantities[i.id]),amount:D(ss.quantities[i.id]).mul(i.price)}));}
const total=items=>sum(items.map(i=>i.amount));
function retainTemplateOrder(active,original,capacity){
  const all=new Map();for(const i of original)if(i)all.set(i.id,i);for(const i of active)all.set(i.id,i);
  let result=[...all.values()];if(result.length>capacity){const activeIds=new Set(active.map(i=>i.id));result=result.filter(i=>activeIds.has(i.id));}
  return result;
}
function fillResources(pkg,p,ss,name,prefix,end,footer){
  const s=pkg.sheets[name];if(!s)return {quantity:D(0),amount:D(0)};
  const totalCell=Object.entries(s.cells).find(([ref,cell])=>/^B\d+$/.test(ref)&&normalize(cell.v).startsWith('TOTAL NO PERIODO'));if(totalCell){footer=Number(totalCell[0].slice(1));end=footer-1;}
  const active=details(p,ss,prefix).filter(i=>i.id!=='2.1.1.1.1.20'),byName=new Map(p.items.filter(i=>i.id.startsWith(prefix)&&i.id!=='2.1.1.1.1.20').map(i=>[normalize(i.description),i]));
  const original=[];for(let r=9;r<=end;r++){const item=byName.get(normalize(at(s,'D',r)));if(item)original.push({...item,qty:D(ss.quantities[item.id]),amount:D(ss.quantities[item.id]).mul(item.price)});}
  const items=retainTemplateOrder(active,original,end-8);if(items.length>end-8)throw Error(`${ss.id} tem ${items.length} itens em ${name}, mas o modelo possui ${end-8} linhas. Use o modelo contratual adequado; nenhuma linha será acrescentada.`);
  const days=D(p.appropriation?.rules.baseDays||1),base=sum(p.items.filter(i=>i.id.startsWith(prefix)).map(i=>D(i.contractQty).mul(i.price)));num(s,'H6',days);num(s,'C7',base);
  text(s,'C5',p.settings.measurement);text(s,'H5',ss.id);text(s,'K5',ss.name);text(s,'M4',period(p));text(s,'K4',p.settings.contract);calc(s,'H3',excelToday());
  for(let r=9;r<=end;r++){const i=items[r-9];text(s,'D'+r,i?.description||'');num(s,'J'+r,i?i.qty.mul(days):0);num(s,'K'+r,i?.qty||0);num(s,'L'+r,i?D(i.price).div(days):0);num(s,'M'+r,i?.price||0);num(s,'N'+r,i?.amount||0);}
  const amount=total(items),qty=sum(items.map(i=>i.qty));calc(s,'K'+footer,qty,`SUM(K9:K${end})`);calc(s,'N'+footer,amount,`SUM(N9:N${end})`);calc(s,'K7',base.isZero()?0:amount.div(base));
  return {quantity:qty,amount,items};
}
function fillHours(pkg,p,ss){
  const inverse={};for(const [normal,rates] of Object.entries(p.addonMap||{}))for(const [kind,id] of Object.entries(rates))inverse[id]={normal,kind};
  const map=Object.fromEntries(p.items.map(i=>[i.id,i])),results={};
  for(const kind of ['20','30','50','100']){
    const s=pkg.sheets['HORA EXTRA '+kind];if(!s)continue;const active=details(p,ss,'2.2.1.2').filter(i=>inverse[i.id]?.kind===kind);const mergedRows=[...s.xml.matchAll(/ref="J(\d+):K\1"/g)].map(m=>+m[1]).filter(n=>n>=19);const end=mergedRows.length?Math.max(...mergedRows):kind==='20'||kind==='50'?69:70;
    const original=[];for(let r=19;r<=end;r++){const item=map[p.addonMap[at(s,'C',r)]?.[kind]];if(item)original.push({...item,qty:D(ss.quantities[item.id]),amount:D(ss.quantities[item.id]).mul(item.price)});}
    const items=retainTemplateOrder(active,original,end-18);
    if(items.length>end-18)throw Error(`As horas ${kind}% não cabem nas linhas do modelo contratual.`);
    for(let r=19;r<=end;r++){const i=items[r-19],parent=i?map[inverse[i.id].normal]:null;text(s,'C'+r,parent?.id||'');text(s,'D'+r,parent?.description||'');num(s,'E'+r,i?.qty||0);num(s,'F'+r,i?.price||0);num(s,'G'+r,i?.amount||0);num(s,'J'+r,i?.amount||0);}
    const amount=total(items);text(s,'K3',p.settings.measurement);text(s,'J6',p.settings.contract);text(s,'J7',period(p));text(s,'B14',ss.id);calc(s,'D14',amount);calc(s,'K17',amount,`SUM(J19:J${end})`);calc(s,'K5',excelToday());results[kind]={amount,quantity:sum(items.map(i=>i.qty))};
  }
  const unmapped=details(p,ss,'2.2.1.2').filter(i=>!inverse[i.id]);if(unmapped.length)throw Error('Há adicionais sem correspondência nas memórias do modelo: '+unmapped.map(i=>i.id).join(', '));
  return results;
}
function fillSupport(pkg,p,ss,resources,hours){
  const eq=pkg.sheets.EQUIPAMENTOS,scaffold=total(details(p,ss,'2.1').filter(i=>i.id==='2.1.1.1.1.20'));
  if(eq){calc(eq,'R4',resources.equipment.amount);num(eq,'R5',scaffold);calc(eq,'R8',resources.equipment.amount.plus(scaffold),'SUM(R4:R5)');}
  const ge=pkg.sheets['GERAL EQUIPAMENTOS'];if(ge){text(ge,'Y2',p.settings.measurement);text(ge,'Y4',period(p));text(ge,'L5','Contrato: '+p.settings.contract);calc(ge,'M14',resources.equipment.amount);calc(ge,'M15',scaffold);calc(ge,'T17',resources.equipment.amount.plus(scaffold),'SUM(M14:M15)');calc(ge,'S11',resources.equipment.amount.plus(scaffold));}
  const proof=pkg.sheets.PROVA;if(proof){
    const amount=ssTotal(p,ss),canteiro=details(p,ss,'1.1.2'),pipe=canteiro.filter(i=>normalize(i.description).includes('PIPE SHOP')),bath=canteiro.filter(i=>normalize(i.description).includes('BANHEIRO'));
    const buckets={D4:resources.moi.amount,D5:resources.mod.amount,D6:resources.equipment.amount,D7:scaffold,D8:total(canteiro).minus(total(pipe)).minus(total(bath)),D9:total(pipe),D10:total(bath),D11:total(details(p,ss,'1.1.1')),D12:total(details(p,ss,'1.1.3.1')),D13:total(details(p,ss,'1.1.3.2')),D14:D(0),D15:hours['30']?.amount||D(0),D16:hours['20']?.amount||D(0),D17:hours['50']?.amount||D(0),D18:hours['100']?.amount||D(0)};
    for(const [ref,v] of Object.entries(buckets))num(proof,ref,v);text(proof,'A1',ss.id);calc(proof,'H1',amount);num(proof,'E4',resources.moi.quantity);num(proof,'E5',resources.mod.quantity);num(proof,'E6',resources.equipment.quantity);calc(proof,'D1',resources.moi.quantity.plus(resources.mod.quantity).plus(resources.equipment.quantity));
    for(const [ref,kind] of [['E15','30'],['E16','20'],['E17','50'],['E18','100']])num(proof,ref,hours[kind]?.quantity||0);
    const subtotal=sum(Object.values(buckets));calc(proof,'D19',subtotal);calc(proof,'D20',amount.minus(subtotal));
    const covered=['1.1.1','1.1.2','1.1.3.1','1.1.3.2','1.1.4','2.1','2.2.1.1','2.2.1.2'],supplement=p.items.filter(i=>!covered.some(prefix=>i.id.startsWith(prefix))&&!D(ss.quantities[i.id]).isZero());
    const extra=sum(supplement.map(i=>D(ss.quantities[i.id]).mul(i.price)));
    if(amount.minus(subtotal).minus(extra).abs().gt('.01'))throw Error(`O modelo de memórias da SS não cobre todos os serviços de ${ss.id}. Há ${amount.minus(subtotal).toFixed(2)} sem campo correspondente na PROVA. Use o modelo contratual dessa SS.`);
    if(supplement.length)pkg.proofSupplement=supplement.map(i=>({ssId:ss.id,itemId:i.id,amount:D(ss.quantities[i.id]).mul(i.price).toString()}));
  }
  // Unprovided physical evidence stays empty; only application amounts are used.
  const physical=pkg.sheets['ANDAIME-CANTEIRO-CANTEIRO'];if(physical){num(physical,'J2',sum(p.items.filter(i=>i.id.startsWith('2.1')).map(i=>D(i.contractQty).mul(i.price))));num(physical,'F4',p.items.find(i=>i.id==='2.1.1.1.1.12')?.price||0);num(physical,'L5',p.items.find(i=>i.id==='2.1.1.1.1.20')?.price||0);}
  const periods=pkg.sheets['PERÍODO'];if(periods){text(periods,'A1',p.settings.measurement);text(periods,'B1',period(p));num(periods,'C1',(Date.parse(p.settings.end+'T00:00:00Z')-Date.UTC(1899,11,30))/86400000);}
}
function fillBusMemory(pkg,p){
  const s=pkg.sheets['RATEIO DE ONIBUS'];if(!s)return;
  text(s,'Y2',p.settings.measurement);text(s,'Y4',period(p));text(s,'L5','Contrato: '+p.settings.contract);
  if(!p.busRateio?.applied){for(let r=14;r<=35;r++)text(s,'D'+r,'');return;}
  const result=calculateBusRateio(p,{allowLegacy:true});if(result.errors.length)throw Error(result.errors.join(' '));
  if(result.items.length!==1)throw Error('A memória contratual de ônibus comporta uma tarifa. Use o modelo aprovado com campos para todos os itens de ônibus.');
  const rows=result.rows.filter(r=>r.count||!r.quantity.isZero()),tariff=p.items.find(i=>i.id===result.items[0].id);
  if(rows.length>22)throw Error('A memória de rateio do modelo comporta 22 SS. Selecione o modelo contratual com capacidade para esta medição.');
  text(s,'Y2',p.settings.measurement);text(s,'Y4',period(p));text(s,'L5','Contrato: '+p.settings.contract);
  for(let i=0;i<22;i++){const r=i+14,row=rows[i];text(s,'D'+r,row?.id||'');num(s,'E'+r,row?.count||0);num(s,'J'+r,row?.quantity||0);num(s,'M'+r,row?tariff.price:0);num(s,'U'+r,row?.amount||0);num(s,'Y'+r,row?.amount||0);}
  calc(s,'J36',result.quantity,'SUM(J14:J35)');calc(s,'T36',result.amount,'SUM(Y14:Y35)');calc(s,'S11',result.amount,'T36');
}
export function exportFromTemplate(p,bytes,{ssId=null}={}){
  if(p.appropriation&&(p.appropriation.diagnostics.some(d=>d.severity==='blocking')||!appropriationIsCurrent(p)))throw Error('Confira o Cálculo da Apropriação: há apontamentos pendentes ou o cálculo está desatualizado.');
  if(p.dataPolicy>=2&&included(p).some(ss=>p.items.some(i=>!D(ss.quantities[i.id]).isZero()&&!i.pricingSource)))throw Error('Informe os preços em Itens contratuais ou na QQP da Apropriação antes de exportar.');
  if(included(p).some(ss=>p.items.some(i=>ss.origins[i.id]?.entryMode==='amount'&&!D(ss.origins[i.id].enteredValue).isZero()&&D(i.price).isZero())))throw Error('Há um valor manual em reais sem preço contratual. Confira Itens contratuais.');
  if(p.busRateio&&(p.busRateio.applied||p.appropriation)&&!busRateioIsCurrent(p))throw Error('O rateio de ônibus está desatualizado. Abra Rateio de ônibus e aplique o cálculo novamente antes de exportar.');
  const pkg=openPackage(bytes),info=profile(pkg,ssId?'ss':'general'),ss=ssId?p.ss.find(s=>s.id===ssId):null;if(ssId&&!ss)throw Error('SS não encontrada.');
  clearTemplateData(pkg,info,{writeNumber:num,writeText:text});
  const result=fillMain(pkg,p,ss,info);
  if(ss){const resources={mod:fillResources(pkg,p,ss,'MOD','2.2.1.1',35,36),moi:fillResources(pkg,p,ss,'MOI','1.1.4',32,33),equipment:fillResources(pkg,p,ss,'EQUIPAMENTOS','2.1',17,18)};const hours=fillHours(pkg,p,ss);fillSupport(pkg,p,ss,resources,hours);fillBusMemory(pkg,p);}
  else fillMatrix(pkg,p,info);
  const retired=retireDynamics(pkg);
  for(const s of Object.values(pkg.sheets))if(s.updates.size)rewriteSheet(s,pkg);cleanCalcChain(pkg);assertIndependent(pkg,retired);clearUnusedStrings(pkg);
  return {bytes:zipSync(pkg.parts,{level:6}),manifest:{kind:info.kind,sheets:Object.keys(pkg.sheets),changed:pkg.changed,removedSheets:retired.removedSheets,removedParts:pkg.removedParts,packageChanged:pkg.packageChanged,amount:result.amount.toString(),proofSupplement:pkg.proofSupplement||[],preservedParts:Object.keys(pkg.parts).filter(path=>!pkg.changed.some(c=>c.path===path)&&!pkg.packageChanged.includes(path)&&path!=='xl/calcChain.xml'),clearedTemplateSheets:pkg.clearedTemplateSheets}};
}
