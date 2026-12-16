import {strFromU8,strToU8} from './vendor/fflate.mjs';
import {normalize} from './core.mjs';

const decode=s=>String(s).replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi,(_,v)=>v[0]==='#'?String.fromCodePoint(parseInt(v.slice(v[1].toLowerCase()==='x'?2:1),v[1].toLowerCase()==='x'?16:10)):({amp:'&',lt:'<',gt:'>',quot:'"',apos:"'"}[v]));
const attrs=s=>Object.fromEntries([...s.matchAll(/([\w:.-]+)\s*=\s*(["'])(.*?)\2/g)].map(m=>[m[1],decode(m[3])]));
const rx=s=>s.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
const xml=(pkg,path)=>pkg.parts[path]?strFromU8(pkg.parts[path]):'';
const retiredSheetReference=formula=>/(?:'(?:TAB-DIN-HH|DINAMICA)'|(?<![\p{L}\p{N}_.'])(?:TAB-DIN-HH|DINAMICA))!/u.test(normalize(formula));
const sidecar=path=>path.replace(/(^|\/)([^/]+)$/,'$1_rels/$2.rels');
const resolve=(owner,target)=>{
  const segments=(target.startsWith('/')?target.slice(1):owner.slice(0,owner.lastIndexOf('/')+1)+target).split('/'),out=[];
  for(const part of segments){if(part==='..')out.pop();else if(part&&part!=='.')out.push(part);}
  return out.join('/');
};
function relationships(pkg,owner){
  return [...xml(pkg,owner?sidecar(owner):'_rels/.rels').matchAll(/<Relationship\b([^>]*?)\s*\/>/g)].map(m=>{const a=attrs(m[1]);return {...a,path:a.TargetMode==='External'?null:resolve(owner,a.Target)};});
}
function write(pkg,path,value){
  if(value!==xml(pkg,path)){pkg.parts[path]=strToU8(value);pkg.packageChanged.push(path);}
}
function nameTokens(formula){
  const source=formula.replace(/"(?:[^"]|"")*"/g,'');
  return [...source.matchAll(/(?:'((?:[^']|'')+)'!|([\p{L}_\\][\p{L}\p{N}_.\\]*)!)?([\p{L}_\\][\p{L}\p{N}_.\\]*)/gu)].map(m=>({sheet:(m[1]?.replace(/''/g,"'")||m[2])?.toUpperCase(),name:m[3].toUpperCase()}));
}

// Remove only the two retired calculation sheets and their exclusive package
// parts. Shared logos/drawings/caches are retained when another sheet uses them.
export function retireDynamics(pkg){
  pkg.packageChanged=[];pkg.removedParts=[];
  const original=Object.values(pkg.sheets),retired=original.filter(s=>['TAB-DIN-HH','DINAMICA'].includes(normalize(s.name)));
  const retiredIndexes=new Set(retired.map(s=>original.indexOf(s))),retiredIds=new Set(retired.map(s=>s.id));
  const retiredNames=retired.map(s=>s.name),retiredPaths=new Set(retired.map(s=>s.path));
  if(!retired.length)return {removedSheets:[],removedTableNames:[],depends:retiredSheetReference};

  const graph=new Map();
  for(const path of Object.keys(pkg.parts).filter(p=>p.endsWith('.rels'))){
    const owner=path==='_rels/.rels'?'':path.replace(/(^|\/)_rels\/([^/]+)\.rels$/,'$1$2');
    graph.set(owner,[{path,implicit:true},...relationships(pkg,owner).filter(r=>r.path)]);
  }
  const candidates=new Set(),add=path=>{if(!pkg.parts[path]||candidates.has(path))return;candidates.add(path);for(const r of graph.get(path)||[])add(r.path);};
  for(const s of retired)add(s.path);
  const workbookRels=relationships(pkg,'xl/workbook.xml');
  for(const r of workbookRels.filter(r=>r.Type.endsWith('/slicerCache'))){
    const pivots=[...xml(pkg,r.path).matchAll(/<pivotTable\b([^>]*?)\s*\/>/g)].map(m=>attrs(m[1]));
    if(pivots.length&&pivots.every(p=>retiredIds.has(p.tabId)))add(r.path);
  }
  const removableWorkbookTargets=new Set(workbookRels.filter(r=>retiredPaths.has(r.path)||candidates.has(r.path)&&(r.Type.endsWith('/pivotCacheDefinition')||r.Type.endsWith('/slicerCache'))).map(r=>r.path));
  // An inbound edge from a retained owner protects the target and descendants.
  let changed=true;while(changed){changed=false;for(const [owner,rels] of graph)if(!candidates.has(owner))for(const r of rels){
    if(owner==='xl/workbook.xml'&&removableWorkbookTargets.has(r.path))continue;
    if(candidates.delete(r.path))changed=true;
  }}
  for(const s of retired)if(!candidates.has(s.path))throw Error(`Outra parte do modelo ainda usa a aba ${s.name}. Revise esse modelo antes de exportar.`);
  const removedTableNames=[];
  for(const path of candidates)if(/^xl\/tables\/[^/]+\.xml$/.test(path)){
    const table=attrs(xml(pkg,path).match(/<table\b([^>]+)/)?.[1]||'');
    removedTableNames.push(...new Set([table.name,table.displayName].filter(Boolean)));
  }
  const tablePatterns=removedTableNames.map(n=>new RegExp(`(?<![\\p{L}\\p{N}_.])${rx(normalize(n))}(?![\\p{L}\\p{N}_.])`,'u'));
  const direct=formula=>{
    const value=normalize(formula);
    return retiredSheetReference(formula)||tablePatterns.some(pattern=>pattern.test(value));
  };
  let workbook=xml(pkg,'xl/workbook.xml');
  const definitions=[...workbook.matchAll(/<definedName\b([^>]*)>([\s\S]*?)<\/definedName>/g)].map(m=>({whole:m[0],attributes:m[1],...attrs(m[1]),formula:decode(m[2])}));
  const byKey=new Map(definitions.map(d=>[`${d.localSheetId??'global'}:${d.name.toUpperCase()}`,d]));
  const removedDefinitions=new Set(definitions.filter(d=>retiredIndexes.has(Number(d.localSheetId??-1))||direct(d.formula)));
  const dependency=(formula,scope)=>direct(formula)||nameTokens(formula).some(t=>{
    const targetScope=t.sheet?original.findIndex(s=>s.name.toUpperCase()===t.sheet):scope;
    const d=byKey.get(`${targetScope}:${t.name}`)||byKey.get(`global:${t.name}`);
    return d&&removedDefinitions.has(d);
  });
  changed=true;while(changed){changed=false;for(const d of definitions)if(!removedDefinitions.has(d)&&dependency(d.formula,d.localSheetId??-1)){removedDefinitions.add(d);changed=true;}}
  const indexes=new Map();let next=0;original.forEach((s,i)=>{if(!retiredIndexes.has(i))indexes.set(i,next++);});
  workbook=workbook.replace(/<sheet\b([^>]*?)\s*\/>/g,(whole,a)=>retiredIds.has(attrs(a).sheetId)?'':whole);
  let definitionIndex=0;
  workbook=workbook.replace(/<definedName\b([^>]*)>[\s\S]*?<\/definedName>/g,whole=>{
    const d=definitions[definitionIndex++];if(removedDefinitions.has(d))return '';
    return d.localSheetId===undefined?whole:whole.replace(/\blocalSheetId=(["'])\d+\1/,`localSheetId="${indexes.get(Number(d.localSheetId))}"`);
  });
  // Excel uses sheet indexes in names and workbook views, but sheet IDs in the
  // calculation chain. Keep both mappings distinct when removing middle tabs.
  workbook=workbook.replace(/<workbookView\b[^>]*\/>/g,whole=>whole.replace(/\b(activeTab|firstSheet)=(["'])(\d+)\2/g,(_,key,quote,old)=>`${key}="${indexes.get(+old)??0}"`));
  const removedRelIds=new Set(workbookRels.filter(r=>candidates.has(r.path)).map(r=>r.Id));
  workbook=workbook.replace(/<(?:[\w]+:)?(?:pivotCache|slicerCache)\b([^>]*?)\s*\/>/g,(whole,a)=>removedRelIds.has(attrs(a)['r:id'])?'':whole);
  workbook=workbook.replace(/<(?:[\w]+:)?pivotCaches\b[^>]*>\s*<\/(?:[\w]+:)?pivotCaches>/g,'').replace(/<ext\b[^>]*>\s*<(\w+:)?slicerCaches\b[^>]*>\s*<\/\1slicerCaches>\s*<\/ext>/g,'');
  write(pkg,'xl/workbook.xml',workbook);
  write(pkg,'xl/_rels/workbook.xml.rels',xml(pkg,'xl/_rels/workbook.xml.rels').replace(/<Relationship\b([^>]*?)\s*\/>/g,(whole,a)=>removedRelIds.has(attrs(a).Id)?'':whole));
  for(const path of candidates){delete pkg.parts[path];pkg.removedParts.push(path);}
  for(const s of retired){delete pkg.sheets[s.name];pkg.removedFormulas.set(s.id,'all');}
  write(pkg,'[Content_Types].xml',xml(pkg,'[Content_Types].xml').replace(/<Override\b([^>]*?)\s*\/>/g,(whole,a)=>candidates.has(attrs(a).PartName.replace(/^\//,''))?'':whole));

  const app='docProps/app.xml';if(pkg.parts[app]){
    let value=xml(pkg,app),heading=0;
    value=value.replace(/<HeadingPairs>([\s\S]*?)<\/HeadingPairs>/,(whole,body)=>`<HeadingPairs>${body.replace(/<vt:i4>\d+<\/vt:i4>/g,v=>++heading===1?`<vt:i4>${original.length-retired.length}</vt:i4>`:v)}</HeadingPairs>`);
    let title=0,removedTitles=0;
    value=value.replace(/<TitlesOfParts><vt:vector\b([^>]*)>([\s\S]*?)<\/vt:vector><\/TitlesOfParts>/,(whole,a,body)=>{
      const kept=body.replace(/<vt:lpstr>([\s\S]*?)<\/vt:lpstr>/g,(entry,v)=>{const index=title++;if(index<original.length?retiredIndexes.has(index):direct(decode(v))){removedTitles++;return '';}return entry;});
      return `<TitlesOfParts><vt:vector${a.replace(/\bsize="\d+"/,`size="${title-removedTitles}"`)}>${kept}</vt:vector></TitlesOfParts>`;
    });
    let count=0;value=value.replace(/<HeadingPairs>([\s\S]*?)<\/HeadingPairs>/,(whole,body)=>`<HeadingPairs>${body.replace(/<vt:i4>(\d+)<\/vt:i4>/g,(v,n)=>++count===2?`<vt:i4>${+n-(removedTitles-retired.length)}</vt:i4>`:v)}</HeadingPairs>`);
    write(pkg,app,value);
  }
  return {removedSheets:retiredNames,removedTableNames,depends:(formula,sheet)=>dependency(formula,original.findIndex(s=>s.name===sheet))};
}

export function assertIndependent(pkg,retired){
  for(const s of Object.values(pkg.sheets)){
    // Includes normal/shared formulas, validation and conditional formulas.
    for(const m of xml(pkg,s.path).matchAll(/<(?:\w+:)?(?:f|formula|formula1|formula2)\b[^>]*>([\s\S]*?)<\/(?:\w+:)?(?:f|formula|formula1|formula2)>/g)){
      if(retired.depends(decode(m[1]),s.name))throw Error(`Há um cálculo ainda não mapeado em ${s.name} que usa uma das abas removidas. A exportação foi interrompida para preservar os valores.`);
    }
  }
}
