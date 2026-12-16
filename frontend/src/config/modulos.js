/**
 * Registro central dos módulos da aplicação (Plug-and-Play).
 *
 * Para adicionar um novo módulo no futuro (ex.: "Medições", "RDO"):
 *   1. crie a página em src/pages/;
 *   2. adicione uma entrada aqui;
 *   3. registre a <Route> correspondente em src/App.jsx.
 * O menu lateral e os placeholders leem desta lista — nenhum componente precisa mudar.
 */
import { SECOES_GERADOR_BM } from './geradorBm.js';
import { SECOES_APROPRIACAO } from './apropriacao.js';

export const MODULOS = [
  {
    id: 'orcamentos',
    rota: '/orcamentos',
    label: 'Orçamentos',
    descricao: 'Abertura, listagem e revisões de valor.',
    ativo: true,
    // Pode ser liberado para usuários do perfil Cliente.
    liberavelCliente: true,
    icone: 'M8 3h8a1 1 0 0 1 1 1v16l-5-3-5 3V4a1 1 0 0 1 1-1Z',
  },
  {
    id: 'obras',
    rota: '/obras',
    label: 'Obras',
    descricao: 'Projetos aprovados e em execução (OSI).',
    ativo: true,
    // Pode ser liberado para usuários do perfil Cliente.
    liberavelCliente: true,
    icone: 'M4 20h16M6 20V9l6-4 6 4v11M10 20v-5h4v5',
  },
  {
    id: 'rdo',
    rota: '/rdo',
    label: 'RDO',
    descricao: 'Relatório Diário de Obra: lançamento do encarregado e validação do planejamento.',
    ativo: true,
    // Encarregado (campo) lança; planejamento valida. Cliente não acessa.
    perfis: ['ENCARREGADO', 'PLANEJADOR', 'SUPERVISOR', 'ADMIN'],
    icone: 'M9 4h6a1 1 0 0 1 1 1v1H8V5a1 1 0 0 1 1-1Zm-2 2H6a1 1 0 0 0-1 1v13a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V7a1 1 0 0 0-1-1h-1M9 12h6M9 16h4',
  },
  {
    id: 'programacao-s1',
    rota: '/programacao-s1',
    label: 'Programação S+1',
    descricao: 'Programação semanal de mão de obra da semana seguinte (reunião de programação).',
    ativo: true,
    // Só o planejamento monta e emite a programação.
    perfis: ['PLANEJADOR', 'SUPERVISOR', 'ADMIN'],
    icone: 'M4 7h16M4 7v12a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1V7M4 7V5a1 1 0 0 1 1-1h14a1 1 0 0 1 1 1v2M8 2v4M16 2v4M8 12h3M8 16h3M14 12l1.5 1.5L18 11',
  },
  {
    id: 'planejamento',
    rota: '/planejamento',
    label: 'Dashboard de Planejamento',
    descricao: 'Indicadores, mapa, Curva S e restrições 6WLA.',
    ativo: true,
    // Pode ser liberado para usuários do perfil Cliente.
    liberavelCliente: true,
    icone: 'M4 5h7v6H4V5Zm9 0h7v6h-7V5ZM4 13h7v6H4v-6Zm9 0h7v6h-7v-6Z',
  },
  {
    id: 'medicao',
    rota: '/medicao',
    label: 'Medição',
    descricao: 'Contrato, TACs, boletins de medição e Curva S financeira.',
    submenu: [
      {
        id: 'gestao-medicao',
        rota: '/medicao',
        label: 'Gestão de medição',
        descricao: 'Dashboard, contratos, TACs, histórico e projeções de medição.',
        icone: 'M4 5h7v6H4V5Zm9 0h7v6h-7V5ZM4 13h7v6H4v-6Zm9 0h7v6h-7v-6Z',
      },
      {
        id: 'gerador-bm',
        rota: '/medicao/gerador-bm',
        label: 'Gerador de BM',
        descricao: 'Apropriação, cálculo e geração dos BMMs individuais e Geral.',
        perfis: ['SUPERVISOR', 'ADMIN'],
        icone: 'M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8Zm0 0v6h6M8 13h8M8 17h5',
        submenu: SECOES_GERADOR_BM,
      },
      {
        id: 'apropriacao',
        rota: '/medicao/apropriacao',
        label: 'Apropriação',
        descricao: 'Lançamentos, ponto, efetivo, preços e conferência da apropriação mensal.',
        perfis: ['PLANEJADOR', 'SUPERVISOR', 'ADMIN'],
        icone: 'M9 3H5v18h14V3h-4M9 2h6v4H9V2Zm-1 9h8M8 15h8M8 18h5',
        submenu: SECOES_APROPRIACAO,
      },
    ],
    ativo: true,
    // Pode ser liberado para usuários do perfil Cliente.
    liberavelCliente: true,
    icone: 'M7 3h10a1 1 0 0 1 1 1v16a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1Zm2 5h6M9 12h6M9 16h3',
  },
  {
    id: 'demandas',
    rota: '/demandas',
    label: 'Gestão de Demandas',
    descricao: 'Rotinas e demandas da equipe, com farol de prazo.',
    ativo: true,
    // Pode ser liberado para usuários do perfil Cliente.
    liberavelCliente: true,
    icone: 'M9 6h11M9 12h11M9 18h11M4 6l1 1 2-2M4 12l1 1 2-2M4 18l1 1 2-2',
  },
  {
    id: 'usuarios',
    rota: '/usuarios',
    label: 'Gestão de Usuários',
    descricao: 'Cadastro de colaboradores, perfis e permissões (RBAC).',
    ativo: true,
    // Módulo restrito: só aparece no menu (e na rota) para o perfil ADMIN.
    perfis: ['ADMIN'],
    icone:
      'M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8Zm13 10v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75',
  },
];

/** The most specific entry names the page, including nested generator sections. */
export function encontrarSecaoAtiva(itens, pathname) {
  let atual = null;
  for (const item of itens) {
    if (pathname !== item.rota && !pathname.startsWith(`${item.rota}/`)) continue;
    const candidato = (item.submenu && encontrarSecaoAtiva(item.submenu, pathname)) || item;
    if (!atual || candidato.rota.length > atual.rota.length) atual = candidato;
  }
  return atual;
}

/** Módulos que o administrador pode liberar para um usuário do perfil Cliente. */
export const PAGINAS_CLIENTE = MODULOS.filter((modulo) => modulo.liberavelCliente);

/**
 * O usuário pode abrir o módulo? Perfis internos seguem a regra de `perfis` do módulo;
 * o Cliente só vê os módulos marcados como liberados no cadastro dele.
 */
export function moduloLiberado(usuario, modulo) {
  if (!modulo) return false;
  if (usuario?.perfil === 'CLIENTE') {
    return Boolean(modulo.liberavelCliente) && (usuario.paginas_permitidas || []).includes(modulo.id);
  }
  // O Encarregado só enxerga o que o módulo lista expressamente para ele.
  if (usuario?.perfil === 'ENCARREGADO') return Boolean(modulo.perfis?.includes('ENCARREGADO'));
  return !modulo.perfis || modulo.perfis.includes(usuario?.perfil);
}

/** Primeira página que o usuário pode abrir (destino do login e dos redirecionamentos). */
export function rotaInicial(usuario) {
  if (usuario?.perfil === 'ENCARREGADO') return '/rdo';
  if (usuario?.perfil !== 'CLIENTE') return '/orcamentos';
  const primeira = MODULOS.find((modulo) => modulo.ativo && moduloLiberado(usuario, modulo));
  return primeira ? primeira.rota : '/sem-acesso';
}

export default MODULOS;
