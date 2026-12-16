import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {unzipSync,zipSync,strFromU8,strToU8} from '../client/vendor/fflate.mjs';
import {exportFromTemplate,inspectTemplate} from '../client/template-export.mjs';
import {readWorkbook,parseSheet} from '../client/xlsx.mjs';
import {D,clone,setQuantity} from '../client/core.mjs';
const root=path.resolve(import.meta.dirname,'../test-fixtures');
const seed=JSON.parse(await fs.readFile(new URL('./fixtures/legacy-reference.json',import.meta.url),'utf8'));
const ssTemplate=new Uint8Array(await fs.readFile(path.join(root,'BMM 26 998.xlsx')));
const generalTemplate=new Uint8Array(await fs.readFile(path.join(root,'BMM GERAL 26.xlsx')));
const text=u=>strFromU8(u);
function stripData(xml){return xml.replace(/<sheetData\b[^>]*>[\s\S]*?<\/sheetData>/,'<sheetData/>');}
function cellMap(xml){return new Map([...xml.matchAll(/<c\b([^>]*?)(?:\/>|>[\s\S]*?<\/c>)/g)].map(m=>[m[1].match(/\br="([^"]+)"/)[1],m[0]]));}
function verifyPreservation(source,result){
  const a=unzipSync(source),b=unzipSync(result.bytes),removed=new Set(result.manifest.removedParts);assert.deepEqual(Object.keys(b).sort(),Object.keys(a).filter(p=>!removed.has(p)).sort());
  const metadata=new Set(['xl/workbook.xml','xl/_rels/workbook.xml.rels','[Content_Types].xml','docProps/app.xml','xl/sharedStrings.xml']);
  for(const p of result.manifest.packageChanged)assert.ok(metadata.has(p),`Metadado fora do escopo: ${p}`);
  const permitted=new Set([...result.manifest.changed.map(c=>c.path),...result.manifest.packageChanged]);permitted.add('xl/calcChain.xml');
  for(const name of Object.keys(a)){
    if(removed.has(name))continue;
    if(!permitted.has(name)){assert.deepEqual(b[name],a[name],`Parte original alterada: ${name}`);continue;}
    if(name==='xl/calcChain.xml'||metadata.has(name))continue;
    const original=text(a[name]),generated=text(b[name]);assert.equal(stripData(generated),stripData(original),`Estrutura visual alterada: ${name}`);
    const approved=new Set(result.manifest.changed.find(s=>s.path===name).cells),oldCells=cellMap(original),newCells=cellMap(generated);
    for(const [ref,cell] of oldCells)if(!approved.has(ref))assert.equal(newCells.get(ref),cell,`Célula fora do mapeamento alterada: ${name}!${ref}`);
    for(const ref of newCells.keys())if(!oldCells.has(ref))assert.ok(approved.has(ref),`Célula não autorizada criada: ${ref}`);
    for(const [ref,cell] of oldCells)if(approved.has(ref)){const style=cell.match(/\bs="([^"]+)"/)?.[1]||null;assert.equal(newCells.get(ref)?.match(/\bs="([^"]+)"/)?.[1]||null,style,`Estilo de célula alterado: ${name}!${ref}`);}
    const rowAttrs=s=>[...s.matchAll(/<row\b([^>]*?)(?:\/>|>)/g)].map(m=>m[1]);assert.deepEqual(rowAttrs(generated),rowAttrs(original),`Linhas/alturas alteradas: ${name}`);
  }
  return b;
}
test('recognizes the two actual contractual templates without rewriting them',()=>{
  assert.equal(inspectTemplate(ssTemplate,'ss').sheetCount,18);assert.equal(inspectTemplate(generalTemplate,'general').capacity,8);assert.throws(()=>inspectTemplate(generalTemplate,'ss'),/individual/);
});
test('SS export removes only retired calculation sheets and preserves the remaining layout',async()=>{
  const result=exportFromTemplate(seed,ssTemplate,{ssId:'998'});const files=verifyPreservation(ssTemplate,result);const book=readWorkbook(result.bytes);
  assert.equal(book.names.length,16);assert.deepEqual(result.manifest.removedSheets,['TAB-DIN-HH','DINÂMICA']);assert.ok(!book.names.includes('TAB-DIN-HH')&&!book.names.includes('DINÂMICA'));
  assert.ok(D(book.sheets['BMM GERAL'].Y1009.v).minus('1027234.7649093277').abs().lt('.000001'));assert.equal(book.sheets['BMM GERAL'].A7.v,'998');
  const proofPart=result.manifest.changed.find(s=>s.sheet==='PROVA').path;const proof=parseSheet(text(files[proofPart]));assert.ok(D(proof.D20.v).abs().lt('.000001'));
  const modPart=result.manifest.changed.find(s=>s.sheet==='MOD').path;const mod=parseSheet(text(files[modPart]));assert.equal(mod.D9.v,'Caldereiro I');assert.equal(mod.D10.v,'Caldereiro II');
  await fs.mkdir(path.join(root,'bmm-app','test-output'),{recursive:true});await fs.writeFile(path.join(root,'bmm-app','test-output','BMM_26_998_MODELO_ORIGINAL.xlsx'),result.bytes);
});

test('retired sheets leave no formulas, pivot caches, slicers, dangling relationships or stale sheet indexes',()=>{
  const result=exportFromTemplate(seed,ssTemplate,{ssId:'998'}),files=unzipSync(result.bytes),original=unzipSync(ssTemplate),book=readWorkbook(result.bytes);
  assert.ok(!Object.keys(files).some(p=>/^xl\/(pivotTables|pivotCache|slicers|slicerCaches)\//.test(p)));
  const forbidden=/TAB-DIN-HH|DIN[ÂA]MICA|\bTabela1\b/i;
  for(const name of book.names){
    const part=result.manifest.changed.find(s=>s.sheet===name)?.path;
    if(part)for(const m of text(files[part]).matchAll(/<f\b[^>]*>([\s\S]*?)<\/f>/g))assert.ok(!forbidden.test(m[1]),`${name}: ${m[1]}`);
  }
  for(const p of ['xl/workbook.xml','docProps/app.xml','[Content_Types].xml'])assert.ok(!forbidden.test(text(files[p])),`Referência remanescente: ${p}`);
  const resolve=(owner,target)=>path.posix.normalize(target.startsWith('/')?target.slice(1):path.posix.join(path.posix.dirname(owner),target));
  function dangling(parts){const all=[];for(const [p,data] of Object.entries(parts))if(p.endsWith('.rels')){
    const owner=p==='_rels/.rels'?'root':p.replace(/(^|\/)_rels\/([^/]+)\.rels$/,'$1$2');
    for(const m of text(data).matchAll(/<Relationship\b([^>]*?)\/>/g)){const a=Object.fromEntries([...m[1].matchAll(/(\w+)="([^"]*)"/g)].map(x=>[x[1],x[2]]));if(a.TargetMode!=='External'&&!parts[resolve(owner,a.Target)])all.push(`${p}:${a.Target}`);}
  }return all;}
  assert.deepEqual(dangling(files),dangling(original).filter(p=>!result.manifest.removedParts.some(r=>p.startsWith(r+':'))));
  const sheets=parts=>[...text(parts['xl/workbook.xml']).matchAll(/<sheet\b[^>]*\bname="([^"]+)"/g)].map(m=>m[1]);
  const oldSheets=sheets(original),newSheets=sheets(files),oldNames=new Map();
  for(const m of text(original['xl/workbook.xml']).matchAll(/<definedName\b([^>]*)>([\s\S]*?)<\/definedName>/g)){
    const n=m[1].match(/\bname="([^"]+)"/)[1],id=m[1].match(/\blocalSheetId="(\d+)"/)?.[1];oldNames.set(`${id===undefined?'global':oldSheets[+id]}:${n}`,m[2]);
  }
  for(const m of text(files['xl/workbook.xml']).matchAll(/<definedName\b([^>]*)>([\s\S]*?)<\/definedName>/g)){
    const n=m[1].match(/\bname="([^"]+)"/)[1],id=m[1].match(/\blocalSheetId="(\d+)"/)?.[1];if(id!==undefined)assert.ok(+id<newSheets.length);
    assert.equal(m[2],oldNames.get(`${id===undefined?'global':newSheets[+id]}:${n}`),`Nome/área de impressão transferido para outra aba: ${n}`);
  }
  let sheetId='1';const ids=new Set([...text(files['xl/workbook.xml']).matchAll(/<sheet\b[^>]*\bsheetId="(\d+)"/g)].map(m=>m[1]));
  for(const m of text(files['xl/calcChain.xml']).matchAll(/<c\b([^>]*)\/>/g)){sheetId=m[1].match(/\bi="(\d+)"/)?.[1]||sheetId;assert.ok(ids.has(sheetId));}
});

test('the generated model can be reused without either calculation sheet',()=>{
  const first=exportFromTemplate(seed,ssTemplate,{ssId:'998'}),p=clone(seed);setQuantity(p,'998','1.1.2.2.1','2');
  const second=exportFromTemplate(p,first.bytes,{ssId:'998'});assert.deepEqual(second.manifest.removedSheets,[]);assert.equal(inspectTemplate(second.bytes,'ss').sheetCount,16);
  assert.equal(readWorkbook(second.bytes).sheets['BMM GERAL'].U124.v,'2');
});

test('application quantities update MOD, MOI, equipment and overtime without any pivot input',()=>{
  const p=clone(seed),ss=p.ss.find(s=>s.id==='998');
  const chosen=[['MOD','2.2.1.1'],['MOI','1.1.4'],['EQUIPAMENTOS','2.1']].map(([sheet,prefix])=>({sheet,item:p.items.find(i=>i.id.startsWith(prefix)&&i.id!=='2.1.1.1.1.20'&&D(ss.quantities[i.id]).gt(0))}));
  for(const {item} of chosen)setQuantity(p,'998',item.id,'3.25');
  const parent=p.items.find(i=>i.id.startsWith('2.2.1.1')&&p.addonMap[i.id]?.['50']),hour=p.items.find(i=>i.id===p.addonMap[parent.id]['50']);setQuantity(p,'998',hour.id,'17.5');
  const result=exportFromTemplate(p,ssTemplate,{ssId:'998'}),files=unzipSync(result.bytes),sheet=name=>parseSheet(text(files[result.manifest.changed.find(s=>s.sheet===name).path]));
  for(const {sheet:name,item} of chosen){const cells=sheet(name),ref=Object.keys(cells).find(r=>/^D\d+$/.test(r)&&cells[r].v===item.description),r=ref.slice(1);assert.equal(cells['K'+r].v,'3.25');assert.ok(D(cells['N'+r].v).eq(D('3.25').mul(item.price)));}
  const cells=sheet('HORA EXTRA 50'),ref=Object.keys(cells).find(r=>/^C\d+$/.test(r)&&cells[r].v===parent.id),r=ref.slice(1);assert.equal(cells['E'+r].v,'17.5');assert.ok(D(cells['G'+r].v).eq(D('17.5').mul(hour.price)));
  assert.ok(D(sheet('PROVA').D20.v).abs().lt('.000001'));assert.deepEqual(result.manifest.removedSheets,['TAB-DIN-HH','DINÂMICA']);
});

test('old calculation dependencies are cleared instead of importing cached values from the model',()=>{
  for(const formula of ["'DINÂMICA'!A7",'RemovedChain']){
    const files=unzipSync(ssTemplate);
    files['xl/worksheets/sheet2.xml']=strToU8(text(files['xl/worksheets/sheet2.xml']).replace('</sheetData>',`<row r="2000"><c r="Z2000"><f>${formula}</f><v>999</v></c></row></sheetData>`));
    files['xl/workbook.xml']=strToU8(text(files['xl/workbook.xml']).replace('</definedNames>',"<definedName name=\"RemovedBase\">'TAB-DIN-HH'!E24</definedName><definedName name=\"RemovedChain\">RemovedBase*2</definedName></definedNames>"));
    const result=exportFromTemplate(seed,zipSync(files),{ssId:'998'}),output=unzipSync(result.bytes),sheet=parseSheet(text(output[result.manifest.changed.find(s=>s.sheet==='HORA EXTRA').path]));assert.equal(sheet.Z2000.v,'0');assert.equal(sheet.Z2000.formula,false);
  }
});
test('general export keeps the original two sheets, matrix, objects and layout',async()=>{
  const result=exportFromTemplate(seed,generalTemplate);verifyPreservation(generalTemplate,result);const book=readWorkbook(result.bytes);assert.deepEqual(book.names,['NOVO BM 24','SSs ATIVAS NO PERIODO']);
  assert.ok(D(book.sheets['NOVO BM 24'].Y1008.v).minus('2943332.2577041294').abs().lt('.000001'));assert.equal(book.sheets['NOVO BM 24'].Y3.v,'26');assert.equal(book.sheets['SSs ATIVAS NO PERIODO'].D3.v,'998');
  await fs.writeFile(path.join(root,'bmm-app','test-output','BMM_GERAL_26_MODELO_ORIGINAL.xlsx'),result.bytes);
});
test('an edited quantity changes only mapped data while the original financial formula remains',()=>{
  const p=clone(seed);setQuantity(p,'998','1.1.2.2.1','2');const result=exportFromTemplate(p,ssTemplate,{ssId:'998'});const files=verifyPreservation(ssTemplate,result);const book=readWorkbook(result.bytes);assert.equal(book.sheets['BMM GERAL'].U124.v,'2');assert.equal(book.sheets['BMM GERAL'].U124.formula,false);assert.equal(book.sheets['BMM GERAL'].Y124.formula,true);assert.ok(D(book.sheets['BMM GERAL'].Y1009.v).minus('1114862.7093428235').abs().lt('.000001'));
});
test('uses application tariffs and retains the structural capacity of the contractual matrix',()=>{
  const p=clone(seed);p.items.find(i=>i.id==='1.1.2.2.1').price='1';assert.equal(readWorkbook(exportFromTemplate(p,ssTemplate,{ssId:'998'}).bytes).sheets['BMM GERAL'].R124.v,'1');
  const q=clone(seed);q.ss.push({...clone(q.ss[0]),id:'NOVA'});assert.throws(()=>exportFromTemplate(q,generalTemplate),/8 colunas/);
});
