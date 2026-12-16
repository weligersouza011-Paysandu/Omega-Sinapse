/** Appearance contains CSS color channels only; no session or measurement data. */
export function applySinapseAppearance(document,appearance={}){
  const root=document.documentElement;
  root.classList.add('sinapse-embedded');
  root.classList.toggle('dark',appearance.escuro===true);
  root.style.colorScheme=appearance.escuro===true?'dark':'light';
  if(typeof appearance.fonte==='string'&&appearance.fonte.length<300)root.style.fontFamily=appearance.fonte;
  for(const [name,value] of Object.entries(appearance.cores||{})){
    if(!/^--(?:c-(?:surface|(?:slate|omega|red|emerald|amber|sky)-(?:50|100|200|300|400|500|600|700|800|900))|b-omega-(?:500|600|700))$/.test(name))continue;
    if(typeof value!=='string'||!/^\d{1,3}\s+\d{1,3}\s+\d{1,3}$/.test(value)||value.split(/\s+/).some(channel=>Number(channel)>255))continue;
    root.style.setProperty(name,value);
  }
}

export function listenForSinapseAppearance(window,session){
  applySinapseAppearance(window.document,session.aparencia);
  const receive=event=>{
    if(event.source!==window.parent||event.origin!==session.parentOrigin||event.data?.type!=='sinapse:bmm-appearance')return;
    applySinapseAppearance(window.document,event.data.aparencia);
  };
  window.addEventListener('message',receive);
  return ()=>window.removeEventListener('message',receive);
}
