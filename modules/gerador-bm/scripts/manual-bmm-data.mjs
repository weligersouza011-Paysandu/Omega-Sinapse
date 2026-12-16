import {D,sum,clone,normalize,audit,validateProject,busInputSignature,busRateioIsCurrent} from '../client/core.mjs';
import {calculateBusRateio} from '../client/bus.mjs';
import {colName} from '../client/xlsx.mjs';
import {isAutomaticItem} from '../client/appropriation.mjs';
import {isBusItem,manualCategory,setManualValue} from '../client/manual.mjs';
export const isFixedManualItem=item=>!isAutomaticItem(item)&&!isBusItem(item);
function number(cell,label){
  if(!cell)return D(0);
  if(cell.t==='e'||cell.v===''||!Number.isFinite(Number(cell.v)))throw Error('Quantidade ou preço inválido em '+label+'. Recalcule e salve a origem antes de importar.');
  return D(cell.v);
}
function catalogRows(sheet,catalog){
  const rows=new Map();for(const [ref,c] of Object.entries(sheet))if(/^A\d+$/.test(ref)&&catalog.has(String(c.v))){const id=String(c.v);if(rows.has(id))throw Error('Código duplicado na origem: '+id);rows.set(id,Number(ref.slice(1)));}return rows;
}
const canonicalSs=value=>{const s=normalize(value).replace(/\s+/g,'');const m=s.match(/^SS0*(\d+)\/(\d{2,4})$/);return m?`SS${Number(m[1])}/${m[2]}`:normalize(value);};
export function manualPlan(project,book,source,{createMissingSs=false}={}){
  const names=Object.keys(book.sheets).filter(n=>n.startsWith('NOVO BM')),matrix=book.sheets['SSs ATIVAS NO PERIODO'];
  if(names.length!==1||!matrix)throw Error('Use o BMM Geral com a matriz SSs ATIVAS NO PERIODO.');
  const main=book.sheets[names[0]];
  if(String(main.W3?.v||'').trim()!==String(project.settings.contract).trim())throw Error('O contrato do BMM Geral difere do contrato na aplicação.');
  const catalog=new Map(project.items.map(i=>[i.id,i])),mainRows=catalogRows(main,catalog),matrixRows=catalogRows(matrix,catalog),fixed=project.items.filter(isFixedManualItem);
  const lookup=new Map(),columns=[];
  for(const ss of project.ss)for(const id of [ss.id,...ss.aliases]){const key=canonicalSs(id),old=lookup.get(key);if(old&&old.id!==ss.id)throw Error('Identificação de SS ambígua: '+id);lookup.set(key,ss);}
  for(let c=4;c<=100;c++){const column=colName(c),id=matrix[column+'3']?.v;if(id==null||id==='')break;const ss=lookup.get(canonicalSs(id)),ssId=ss?.id||String(id).trim();if(!ss&&!createMissingSs)throw Error('SS não cadastrada: '+id);if(!ssId||ssId.length>60||/[\u0000-\u001f]/.test(ssId))throw Error('Identificação de SS inválida.');if(columns.some(x=>canonicalSs(x.ssId)===canonicalSs(ssId)))throw Error('SS duplicada na matriz: '+id);columns.push({column,ssId,sourceSs:String(id),missing:!ss});}
  if(!columns.length)throw Error('Nenhuma SS foi encontrada na matriz.');
  const entries=[],cleared=[];
  for(const item of fixed){
    const mr=mainRows.get(item.id),r=matrixRows.get(item.id);if(mr==null||r==null)throw Error('Item manual não encontrado na origem: '+item.id);
    const quantities=[];
    for(const {column,ssId} of columns){
      const cell=column+r,q=number(matrix[cell],'SSs ATIVAS NO PERIODO!'+cell),ss=project.ss.find(s=>s.id===ssId);quantities.push(q);
      const entry={ssId,itemId:item.id,description:item.description,category:manualCategory(item),unit:item.unit,quantity:q.toString(),price:item.price,amount:q.mul(item.price).toString(),sheet:'SSs ATIVAS NO PERIODO',cell};
      if(!q.isZero()){
        const price=number(main['R'+mr],names[0]+'!R'+mr);if(!item.pricingSource||price.minus(item.price).abs().gt('.00000001'))throw Error('Preço do item manual '+item.id+' difere da QQP. Nenhum preço será alterado.');
        entries.push(entry);
      }else if(!D(ss?.quantities[item.id]).isZero())cleared.push(entry);
    }
    if(sum(quantities).minus(number(main['U'+mr],names[0]+'!U'+mr)).abs().gt('.00000001'))throw Error('A soma das SS difere do total do item manual '+item.id+'.');
  }
  const newSs=columns.filter(c=>c.missing&&entries.some(e=>e.ssId===c.ssId)).map(c=>({id:c.ssId,name:'Serviços da '+c.sourceSs,aliases:[c.sourceSs],included:true,approved:false,revision:1,quantities:{},origins:{},sourcePrices:{},source:source.file}));
  return {source,mainSheet:names[0],sourceMeasurement:String(main.Y3?.v||''),sourcePeriod:String(main.X6?.v||''),columns,newSs,entries,cleared,total:sum(entries.map(e=>e.amount)).toString(),bySs:columns.map(({ssId})=>({ssId,count:entries.filter(e=>e.ssId===ssId).length,total:sum(entries.filter(e=>e.ssId===ssId).map(e=>e.amount)).toString()}))};
}
export function automaticLedger(project){return project.ss.map(ss=>({id:ss.id,aliases:ss.aliases,quantities:Object.fromEntries(Object.entries(ss.quantities).filter(([id])=>isAutomaticItem(project.items.find(i=>i.id===id)))),origins:Object.fromEntries(Object.entries(ss.origins).filter(([id])=>isAutomaticItem(project.items.find(i=>i.id===id)))),sourcePrices:Object.fromEntries(Object.entries(ss.sourcePrices).filter(([id])=>isAutomaticItem(project.items.find(i=>i.id===id))))}));}
export function applyManualPlan(project,plan){
  const next=clone(project),affected=new Set(plan.columns.map(c=>c.ssId));let changed=0;
  for(const ss of plan.newSs||[]){if(next.ss.some(s=>s.id===ss.id))throw Error('A SS já foi cadastrada. Refaça a prévia.');next.ss.push(clone(ss));}
  for(const entry of [...plan.entries,...plan.cleared]){
    const item=next.items.find(i=>i.id===entry.itemId);if(!item||!isFixedManualItem(item))throw Error('A importação tentou alterar um item automático.');
    const ss=next.ss.find(s=>s.id===entry.ssId),note=`${plan.source.file} · ${entry.sheet}!${entry.cell} · quantidade manual${D(entry.quantity).isZero()?' zerada conforme a origem':''}`;
    if(D(ss.quantities[entry.itemId]).eq(entry.quantity)&&ss.origins[entry.itemId]?.note===note&&ss.origins[entry.itemId]?.sourceHash===plan.source.hash)continue;
    setManualValue(next,{ssId:entry.ssId,itemId:entry.itemId,value:entry.quantity,mode:'quantity',note});
    Object.assign(ss.origins[entry.itemId],{sourceFile:plan.source.file,sourceHash:plan.source.hash,sheet:entry.sheet,cell:entry.cell});changed++;
  }
  if(changed){
    const drafts=next.editingDrafts;if(drafts){
      if(drafts.forms){delete drafts.forms['manual-form'];delete drafts.forms['demob-form'];}
      if(drafts.custom){drafts.custom.manualDraft={mode:'quantity'};drafts.custom.demobDrafts=(drafts.custom.demobDrafts||[]).filter(([id])=>!affected.has(id));drafts.custom.demobSsId='';}
      for(const key of Object.keys(drafts.cells||{})){let parts;try{parts=JSON.parse(key);}catch{continue;}if(parts[0]==='data-qty'&&affected.has(parts[1])&&next.items.some(i=>i.id===parts[2]&&isFixedManualItem(i)))delete drafts.cells[key];}
    }
    audit(next,'Manuais importados do BMM Geral',`${plan.source.file} · ${plan.entries.length} itens com quantidade nas ${plan.columns.length} SS · ${plan.cleared.length} lançamentos anteriores zerados. Cálculos automáticos preservados.`);
    next.imports.unshift({id:crypto.randomUUID(),at:new Date().toISOString(),file:plan.source.file,hash:plan.source.hash,kind:'manual-only',summary:`${plan.entries.length} itens manuais, separados por SS. Quantidades substituídas; preços da QQP preservados.`});
  }
  let busSignatureRefreshed=false;
  if(plan.newSs?.length&&project.busRateio?.applied&&busRateioIsCurrent(project)){
    const before=calculateBusRateio(project),after=calculateBusRateio(next);
    for(const key of ['count','quantity','pool','direct','amount'])if(!D(before[key]).eq(after[key]))throw Error('O cadastro da SS alteraria o ônibus: '+key);
    if(JSON.stringify(before.errors)!==JSON.stringify(after.errors))throw Error('O cadastro da SS alteraria as pendências de ônibus.');
    for(const row of after.rows)if(!D(row.quantity).eq(before.rows.find(r=>r.id===row.id)?.quantity||0))throw Error('O rateio de ônibus seria alterado em '+row.id);
    next.busRateio.applied.signature=busInputSignature(next);busSignatureRefreshed=true;
  }
  return {project:validateProject(next),changed,busSignatureRefreshed};
}
