import { useCallback, useEffect, useRef, useState } from 'react';
import api from '../services/api.js';
import {useToast} from '../context/ToastContext.jsx';

const key=(contract,id)=>`sinapse.apropriacao.rascunho.${contract}.${id}`;
export default function useApropriacao(contract) {
  const toast=useToast(),reportedErrors=useRef(new WeakSet());
  const [registro,setRegistro]=useState(null),[documento,setDocumento]=useState(null),[estado,setEstado]=useState(''),[erro,updateErro]=useState('');
  // Saving errors also reach the action that awaited the save. Notify once per
  // failure, while allowing a later attempt with the same message to notify again.
  const setErro=useCallback(failure=>{
    const message=typeof failure==='string'?failure:failure?.message||'';updateErro(message);
    if(!message)return;
    if(failure&&typeof failure==='object'){
      if(reportedErrors.current.has(failure))return;
      reportedErrors.current.add(failure);
    }
    toast.erro(message);
  },[toast]);
  const ref=useRef({contract:null,row:null,doc:null,version:0,saved:0,pending:null});
  const draft=useCallback(()=>{const s=ref.current;if(!s.row||s.saved===s.version)return;try{sessionStorage.setItem(key(s.contract,s.row.id),JSON.stringify({revisao:s.row.revisao,documento:s.doc}));}catch{/* o estado em memória continua disponível */}},[]);
  const abrir=useCallback(row=>{
    let doc=row.documento,dirty=false;setErro('');
    // An explicit reset supersedes older browser drafts. Drafts created after
    // that reset still keep the normal conflict/recovery behavior.
    try{const resetRevision=Number(row.documento.reinicio?.revisao||0);if(resetRevision>0)for(const suffix of ['','.conflito']){const cacheKey=key(contract,row.id)+suffix,saved=JSON.parse(sessionStorage.getItem(cacheKey)||'null');if(saved&&Number(saved.revisao)<resetRevision)sessionStorage.removeItem(cacheKey);}}catch{/* armazenamento opcional */}
    try{const saved=JSON.parse(sessionStorage.getItem(key(contract,row.id))||'null');if(saved){if(saved.revisao===row.revisao){doc=saved.documento;dirty=true;}else {sessionStorage.setItem(key(contract,row.id)+'.conflito',JSON.stringify(saved));sessionStorage.removeItem(key(contract,row.id));setErro('Há um rascunho local de outra revisão. Baixe o rascunho de recuperação em Modelos e arquivos antes de descartá-lo.');}}}catch{/* armazenamento opcional */}
    ref.current={contract,row,doc,version:dirty?1:0,saved:0,pending:null};setRegistro(row);setDocumento(doc);setEstado(dirty?'Alterações recuperadas':'Salvo');
  },[contract,setErro]);
  const atualizarConferencia=useCallback(async(signal)=>{
    const s=ref.current;
    if(!s.row||s.pending||s.saved!==s.version)return;
    const version=s.version;
    try{
      const {data}=await api.get(`/contratos/${s.contract}/apropriacoes/${s.row.id}`,{signal});
      if(!signal.aborted&&ref.current===s&&s.version===version&&!s.pending&&data.revisao>s.row.revisao)abrir(data);
    }catch(error){if(!signal.aborted&&ref.current===s)setErro(error);}
  },[abrir,setErro]);
  const editar=useCallback(update=>{
    const s=ref.current;if(!s.doc)return;const next=typeof update==='function'?update(structuredClone(s.doc)):update;s.doc=next;s.version++;setDocumento(next);setEstado('Alterações pendentes');draft();
  },[draft]);
  const salvar=useCallback(async()=>{
    const s=ref.current;if(s.pending){await s.pending;return salvar();}if(!s.row||s.saved===s.version)return s.row;
    s.pending=(async()=>{
      while(s.saved!==s.version){const version=s.version,doc=s.doc;setEstado('Salvando…');
        try{
          const {data}=await api.put(`/contratos/${s.contract}/apropriacoes/${s.row.id}`,{documento:doc,expectedRevision:s.row.revisao});
          s.row=data;s.saved=version;if(ref.current===s){setRegistro(data);setErro('');setEstado(s.saved===s.version?'Salvo':'Alterações pendentes');}
          if(s.saved===s.version){try{sessionStorage.removeItem(key(s.contract,s.row.id));}catch{/* opcional */}}else draft();
        }catch(error){setErro(error);setEstado('Não salvo');draft();throw error;}
      }return s.row;
    })();try{return await s.pending;}finally{s.pending=null;}
  },[draft,setErro]);
  useEffect(()=>{if(!documento)return;const timer=setTimeout(()=>salvar().catch(()=>{}),1200);return()=>clearTimeout(timer);},[documento,salvar]);
  useEffect(()=>{const prevent=event=>{if(ref.current.version!==ref.current.saved){draft();event.preventDefault();event.returnValue='';}};window.addEventListener('beforeunload',prevent);return()=>{window.removeEventListener('beforeunload',prevent);draft();};},[draft]);
  const limpar=()=>{draft();ref.current={contract:null,row:null,doc:null,version:0,saved:0,pending:null};setRegistro(null);setDocumento(null);setEstado('');setErro('');};
  return {registro,documento,editar,abrir,salvar,atualizarConferencia,limpar,estado,erro,setErro};
}
