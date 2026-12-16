import {normalize} from './core.mjs';
import {strFromU8,strToU8} from './vendor/fflate.mjs';

// Preserve the forms, labels, styles and objects. Every operational number or
// cached calculation starts empty; the exporter then fills application data.
export function clearTemplateData(pkg,info,{writeNumber,writeText}){
  const cleared=[];
  for(const s of Object.values(pkg.sheets)){
    if(['TAB-DIN-HH','DINÂMICA'].includes(s.name))continue;
    for(const [ref,cell] of Object.entries(s.cells)){
      const col=ref.match(/^[A-Z]+/)[0],row=+ref.match(/\d+$/)[0],n=normalize(cell.v);
      const ledger=['Planilha1','Planilha3'].includes(s.name)&&row>1;
      const physical=s.name==='ANDAIME-CANTEIRO-CANTEIRO'&&row>=6&&!/^(TOTAL|SOMA|DIFERENCA)\b/.test(n);
      if(ledger||physical||s.name==='PERÍODO'){writeText(s,ref,'');continue;}
      const code=(s.name===info.main&&row>=9&&/^[A-P]$/.test(col))||(s.name==='SSs ATIVAS NO PERIODO'&&row>=5&&col==='A');
      if(code)continue;
      if(cell.formula){if(['s','str','inlineStr'].includes(cell.t)&&!Number.isFinite(Number(cell.v)))writeText(s,ref,cell.v);else writeNumber(s,ref,0);}
      else if(cell.t==='e'||cell.t==='n'&&cell.v!=='')writeNumber(s,ref,0);
      if(/^(?:SS0*\d+\/\d{2,4}|\d+-MATURIDADE|BM\s+\d+)$/i.test(String(cell.v)))writeText(s,ref,'');
      if(n.startsWith('CALCULADO POR:'))writeText(s,ref,'Calculado Por:');
    }
    cleared.push(s.name);
  }
  pkg.clearedTemplateSheets=cleared;
}

// Discard unused cached texts from the examples, including the source ledger's
// names, without changing indexes used by retained contractual labels.
export function clearUnusedStrings(pkg){
  const path='xl/sharedStrings.xml';if(!pkg.parts[path])return;
  const used=new Set();
  for(const [name,bytes] of Object.entries(pkg.parts))if(/^xl\/worksheets\/sheet[^/]*\.xml$/.test(name))for(const m of strFromU8(bytes).matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g))if(/\bt="s"/.test(m[1])){const v=m[2]?.match(/<v>(\d+)<\/v>/);if(v)used.add(+v[1]);}
  let index=0;const before=strFromU8(pkg.parts[path]),after=before.replace(/<si\b[^>]*>[\s\S]*?<\/si>/g,whole=>used.has(index++)?whole:'<si><t></t></si>');
  if(after!==before){pkg.parts[path]=strToU8(after);pkg.packageChanged.push(path);}
}
