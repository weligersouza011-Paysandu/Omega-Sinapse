import { nativeAppropriationDestination } from '../../../../modules/gerador-bm/client/sinapse-appropriation.mjs';
import { useEffect, useRef, useState } from 'react';
import { AlertTriangle, RefreshCw } from 'lucide-react';
import { useLocation, useNavigate } from 'react-router-dom';
import api, { obterToken, salvarToken } from '../../services/api.js';
import { useAuth } from '../../context/AuthContext.jsx';
import { useToast } from '../../context/ToastContext.jsx';
import { obterAparenciaGerador } from '../../utils/geradorBmAparencia.js';
import { navegacaoDoGerador, rotaDoGeradorHash, ROTA_GERADOR_BM } from '../../config/geradorBm.js';

export default function GeradorBm({ contrato, onPublicado }) {
  const { usuario } = useAuth();
  const toast = useToast();
  const local = useLocation();
  const navegar = useNavigate();
  const navegarRef = useRef(navegar);
  navegarRef.current = navegar;
  const caminhoRef = useRef(local.pathname);
  caminhoRef.current = local.pathname;
  const navegacao = navegacaoDoGerador(local.pathname);
  const hashAtual = navegacao?.hash || '#/overview';
  const hashRef = useRef(hashAtual);
  hashRef.current = hashAtual;
  const frame = useRef(null);
  const [tac, setTac] = useState(0);
  const [estado, setEstado] = useState('carregando');
  const [erro, setErro] = useState('');
  const apiRoot = new URL(api.defaults.baseURL.replace(/\/$/, '') + '/', window.location.origin);
  const backend = new URL(apiRoot.href.replace(/\/api\/$/, '/'));
  const src = new URL(`gerador-bm/?contrato=${contrato.id}`, backend);

  useEffect(() => {
    if (!navegacao) navegarRef.current(ROTA_GERADOR_BM, { replace: true });
  }, [local.pathname, navegacao?.hash]);

  useEffect(() => {
    if (estado === 'pronto') frame.current?.contentWindow?.postMessage({ type: 'sinapse:bmm-navigate', hash: hashAtual }, src.origin);
  }, [hashAtual, estado, contrato.id, tac, src.origin]);

  useEffect(() => {
    setEstado('carregando');
    const timeout = setTimeout(() => setEstado(atual => atual === 'carregando' ? 'demorado' : atual), 20000);
    function enviarAparencia() {
      frame.current?.contentWindow?.postMessage({ type: 'sinapse:bmm-appearance', aparencia: obterAparenciaGerador() }, src.origin);
    }
    const observarTema = new MutationObserver(enviarAparencia);
    observarTema.observe(document.documentElement, { attributes: true, attributeFilter: ['class', 'style'] });
    function receber(evento) {
      if (evento.source !== frame.current?.contentWindow || evento.origin !== src.origin) return;
      const mensagem = evento.data;
      if (mensagem?.type === 'bmm:ready' && Number(mensagem.contratoId) === contrato.id) {
        let ambienteInicial;
        try { ambienteInicial=sessionStorage.getItem(`sinapse.gerador-bm.abrir.${contrato.id}`)||undefined; } catch { /* opcional */ }
        frame.current.contentWindow.postMessage({
          type: 'sinapse:bmm-session', contratoId: contrato.id, userId: usuario.id,
          token: obterToken(), tac, apiBase: new URL(`contratos/${contrato.id}/gerador-bm`, apiRoot).href,
          aparencia: obterAparenciaGerador(),
          navegacaoExterna: true, rotaInicial: hashRef.current,
          ambienteInicial,
        }, src.origin);
      }
      if (mensagem?.type === 'bmm:loaded') { setEstado('pronto'); setErro(''); enviarAparencia(); try { sessionStorage.removeItem(`sinapse.gerador-bm.abrir.${contrato.id}`); } catch { /* opcional */ } }
      if (mensagem?.type === 'bmm:error') { setEstado('erro'); setErro(mensagem.message); }
      if (mensagem?.type === 'bmm:route-changed') {
        const destino = rotaDoGeradorHash(mensagem.hash);
        if (destino && destino !== caminhoRef.current) navegarRef.current(destino, { replace: true });
      }
      if (mensagem?.type === 'bmm:open-apropriacao') {
        const destino = nativeAppropriationDestination(mensagem);
        if (destino) {
          try {
            sessionStorage.setItem('sinapse.medicao.contrato', String(contrato.id));
            sessionStorage.setItem(`sinapse.apropriacao.abrir.${contrato.id}`, destino.numero);
          } catch { /* a navegação continua sem persistência opcional */ }
          navegarRef.current(destino.rota);
        }
      }
      if (mensagem?.type === 'bmm:published') {
        toast.sucesso('BM enviado ao histórico como Em análise.');
        onPublicado?.();
      }
      if (mensagem?.type === 'bmm:session-expired') { salvarToken(null); window.location.assign('/login'); }
    }
    window.addEventListener('message', receber);
    return () => { clearTimeout(timeout); observarTema.disconnect(); window.removeEventListener('message', receber); };
  }, [contrato.id, usuario.id, tac, src.origin, apiRoot.href, onPublicado, toast]);

  return (
    <section className="space-y-3" aria-label="Gerador de BM">
      <div className="card flex flex-wrap items-center justify-between gap-4 p-4">
        <div>
          <h3 className="text-sm font-bold text-slate-800">Gerador de BM</h3>
          <p className="mt-1 text-xs text-slate-500">Apropriação, lançamentos, BMM individual e Geral. Envie o fechamento para o histórico de medição.</p>
        </div>
        <label className="w-full sm:w-64">
          <span className="rotulo">QQP de origem</span>
          <select className="campo" value={tac} onChange={e => setTac(Number(e.target.value))}>
            <option value={0}>Contrato original · TAC0</option>
            {contrato.aditivos.map(item => <option key={item.id} value={item.id}>{item.numero_tac}</option>)}
          </select>
        </label>
      </div>
      {['erro', 'demorado'].includes(estado) ? <div className="card flex flex-wrap items-center gap-3 border-amber-200 bg-amber-50 p-4 text-sm text-amber-900" role="alert">
        <AlertTriangle className="h-5 w-5 shrink-0" />
        <span>{erro || 'O gerador está demorando para abrir. Confira se o servidor e as migrações estão disponíveis.'}</span>
        <button className="btn-neutro ml-auto" onClick={() => { setEstado('carregando'); frame.current.src = src.href; }}><RefreshCw className="h-4 w-4" />Reabrir</button>
      </div> : null}
      <iframe key={`${contrato.id}-${tac}`} ref={frame} src={src.href} title={`Gerador de BM · ${contrato.id_vale}`}
        className="block w-full rounded-lg border-0 bg-slate-100" style={{ height: 'calc(100dvh - 230px)', minHeight: 640 }}
        referrerPolicy="strict-origin-when-cross-origin" />
    </section>
  );
}
