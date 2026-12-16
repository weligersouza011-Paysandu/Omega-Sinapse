export const ROTA_GERADOR_BM = '/medicao/gerador-bm';

const itens = [
  ['overview', '', 'Visão geral', 'Composição e fechamento da medição.', 'M3 10l9-7 9 7v10H4V10Zm6 10v-7h6v7'],
  ['ss', 'ss-boletins', 'SS e boletins', 'SS, conferências e BMMs individuais.', 'M4 21V7l8-4 8 4v14M9 21v-5h6v5M8 8h1m6 0h1M8 12h1m6 0h1'],
  ['manual', 'lancamentos-manuais', 'Lançamentos manuais', 'Quantidades, materiais, mobilização e desmobilização.', 'M12 4v16M4 12h16'],
  ['calculation', 'calculo-apropriacao', 'Memória da apropriação', 'Resultados e conferência dos apontamentos enviados pela Apropriação.', 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18m0 4v6l4 2'],
  ['items', 'itens-contratuais', 'Itens contratuais', 'Catálogo, quantidades e preços da medição.', 'M8 3h8l4 4v14H4V3h4m7 0v5h5M8 12h8M8 16h8'],
  ['bus', 'rateio-onibus', 'Rateio de ônibus', 'Tags, proporcionais e distribuição dos ônibus.', 'M4 20V10m8 10V4m8 16v-7'],
  ['checks', 'conferencia', 'Conferência', 'Pendências e validações para fechar o BM.', 'M9 3H5v18h14V3h-4M9 3v4h6V3H9m-1 11 3 3 5-6'],
  ['imports', 'enviar-apropriacao', 'Enviar Apropriação', 'Importação da Apropriação e recuperação de backups.', 'M12 16V3m-5 5 5-5 5 5M4 14v6h16v-6'],
  ['history', 'historico', 'Histórico', 'Fechamentos, revisões e registros da medição.', 'M3 11a9 9 0 1 1 2 7M3 4v7h7m2-4v6l4 2'],
  ['settings', 'configuracao', 'Configuração', 'Período, modelos contratuais e histórico anterior.', 'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8m-3-5h6l1 3 3 1 2 5-2 5-3 1-1 3H9l-1-3-3-1-2-5 2-5 3-1Z'],
];

const rotas = itens.map(([id, caminho, label, descricao, icone]) => ({
  id, caminho, label, descricao, icone,
  rota: ROTA_GERADOR_BM + (caminho ? `/${caminho}` : ''),
  fim: id === 'overview',
}));

// A antiga importação continua acessível por links salvos, sem repetir o menu.
export const SECOES_GERADOR_BM = rotas.filter(item => item.id !== 'imports');

/** Only SS/manual sections accept a second segment identifying a service order. */
function detalheValido(secao, partes) {
  if (!partes.length) return '';
  if (partes.length !== 1 || !['ss', 'manual'].includes(secao.id)) return null;
  try {
    const id = decodeURIComponent(partes[0]);
    return id && id.length <= 120 && !/[\u0000-\u001f]/.test(id) ? encodeURIComponent(id) : null;
  } catch { return null; }
}

export function navegacaoDoGerador(pathname) {
  if (pathname !== ROTA_GERADOR_BM && !pathname.startsWith(`${ROTA_GERADOR_BM}/`)) return null;
  const partes = pathname.slice(ROTA_GERADOR_BM.length).replace(/^\//, '').replace(/\/$/, '').split('/');
  const secao = rotas.find(item => item.caminho === partes[0]);
  if (!secao) return null;
  const detalhe = detalheValido(secao, partes.slice(1));
  if (detalhe === null) return null;
  return { secao: secao.id, hash: `#/${secao.id}${detalhe ? `/${detalhe}` : ''}`, rota: secao.rota + (detalhe ? `/${detalhe}` : '') };
}

export function rotaDoGeradorHash(hash) {
  if (typeof hash !== 'string' || hash.length > 1000 || !hash.startsWith('#/')) return null;
  const [id, ...partes] = hash.slice(2).split('/');
  const secao = rotas.find(item => item.id === id);
  if (!secao) return null;
  const detalhe = detalheValido(secao, partes);
  return detalhe === null ? null : secao.rota + (detalhe ? `/${detalhe}` : '');
}
