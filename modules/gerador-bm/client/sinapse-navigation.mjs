const sections=new Set(['overview','ss','manual','calculation','items','bus','checks','imports','history','settings']);

export function normalizeBmmHash(value){
  if(typeof value!=='string'||value.length>1000||!value.startsWith('#/'))return null;
  const [section,...parts]=value.slice(2).split('/');
  if(!sections.has(section))return null;
  if(!parts.length)return '#/'+section;
  if(parts.length!==1||!['ss','manual'].includes(section))return null;
  try{
    const id=decodeURIComponent(parts[0]);
    if(!id||id.length>120||/[\u0000-\u001f]/.test(id))return null;
    return '#/'+section+'/'+encodeURIComponent(id);
  }catch{return null;}
}

/** Hash navigation keeps the loaded measurement, drafts and pending save queue. */
export function listenForSinapseNavigation(window,session){
  if(!session.navegacaoExterna)return ()=>{};
  window.document.documentElement.classList.add('sinapse-external-nav');
  let requested=null;
  const go=hash=>{
    const target=normalizeBmmHash(hash);
    if(!target||target===(normalizeBmmHash(window.location.hash)||'#/overview'))return;
    window.document.querySelector('dialog[open]')?.close();
    requested=target;
    window.location.replace(target);
  };
  const receive=event=>{
    if(event.source!==window.parent||event.origin!==session.parentOrigin||event.data?.type!=='sinapse:bmm-navigate')return;
    go(event.data.hash);
  };
  const report=()=>{
    const hash=normalizeBmmHash(window.location.hash);
    // A response to a host request must not undo a newer sidebar selection.
    if(hash===requested){requested=null;return;}
    requested=null;
    if(hash)window.parent.postMessage({type:'bmm:route-changed',hash},session.parentOrigin);
  };
  window.addEventListener('message',receive);
  window.addEventListener('hashchange',report);
  go(session.rotaInicial||'#/overview');
  return ()=>{window.removeEventListener('message',receive);window.removeEventListener('hashchange',report);};
}
