export const SECOES_APROPRIACAO = [
  ['', 'Apropriação do dia'], ['lancamentos', 'Registros detalhados'], ['importacoes','Importações'], ['ponto', 'Ponto e presença'],
  ['efetivo', 'Efetivo e equipamentos'], ['calendario', 'Calendário'],
  ['qqp', 'QQP e adicionais'], ['conferencia', 'Conferência'], ['arquivos', 'Modelos e arquivos'],
].map(([caminho,label])=>({id:'apropriacao-'+(caminho||'visao'),rota:'/medicao/apropriacao'+(caminho?'/'+caminho:''),label,descricao:label,perfis:['PLANEJADOR','SUPERVISOR','ADMIN']}));
