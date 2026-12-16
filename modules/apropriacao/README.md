# Apropriação no Sinapse

O menu **Medição → Apropriação** substitui o preenchimento operacional da planilha:
lançamentos individuais ou por equipe/período, ponto, efetivo/equipamentos, calendário,
QQP, tarifas de adicionais, resumos e conferência. As telas usam os componentes e
as cores do Sinapse e são carregadas sob demanda.

## Tela diária recuperada do piloto

A tela principal reproduz o piloto de 13/11/2026: cartões de presença, SS a definir,
aprovados e equipamentos; grade paginada com Pessoas/Equipamentos/Justificativas;
filtros por MOI/MOD, situação, departamento e pesquisa; seleção da página ou dos
filtrados, aplicação de SS em lote, sugestões de RDO, última SS e divisão por
percentuais no detalhe. Os cadastros, preços e cálculos são os da competência
selecionada. Os dados detalhados e os lançamentos manuais continuam disponíveis
em **Registros detalhados**, sem repetir a grade diária.

O botão **Última: SS...** apenas salva a seleção da última SS, sem aprovar ou
alterar valores. A linha fica como **SS selecionada** até a aprovação. O botão
**Aprovar**, ao lado de editar na própria grade, confirma os destinos exibidos
sem abrir o formulário. Divisões existentes entre SS são preservadas e as mesmas
validações do detalhe continuam aplicadas. Dias encerrados, ausência de SS e
conflitos mantêm a aprovação direta bloqueada.

Aprovação, seleção da última SS e controle bloqueiam somente a pessoa/data em
processamento. Outras linhas continuam disponíveis enquanto o salvamento ocorre.
As alterações usam o documento mais recente e a fila de gravação do editor, sem
sobrescrever ações de outras linhas. Cliques repetidos na mesma pessoa são
ignorados durante a operação. Uma falha libera os botões e mantém o rascunho para
nova tentativa; importações, lotes e encerramento aguardam as ações em andamento.

Em Importações, o ponto tratado é consultado diretamente na API do Omega-Metrics,
por dia ou competência. As partes diárias são consultadas na API do Omega-Track.
O RDO é importado pelo XLSX com as abas Vinculado a Frente, Sem Frente Mapeada e
Equipamentos. O cruzamento é por
matrícula/data e TAG/data. A fonte de presença é o ponto; o comentário de ausência
na aba Sem Frente Mapeada não transforma uma pessoa presente em ausente. Fontes
com conflitos vão para revisão, sem aprovação automática.

O leitor do RDO identifica as colunas pelos cabeçalhos. Aceita o modelo CT251 com
Colaborador, Função, Hora Entrada, Hora Saída, Nº OM e Frente de Serviço, além do
formato anterior. OM e SS são campos distintos. Matrículas mantêm a identificação
original e usam a chave de cruzamento do efetivo; placas com TAG embutida são
normalizadas (ex.: `SZI0E73 - JI444` → `JI-444`). Linhas idênticas do RDO são
consolidadas com todas as referências de linha preservadas; diferenças reais de
horário, frente ou OM continuam separadas para revisão.

## Partes diárias do Omega-Track

Configure `TRACK_API_URL` no ambiente do Sinapse com a raiz do Track (a URL de
`/inicio` também é aceita). Em Importações, use **Conectar ao Omega-Track** e
informe matrícula e senha de um acesso administrativo, para consultar a equipe
inteira. A senha é usada somente no login; o token fica na memória do servidor,
isolado por usuário do Sinapse e endereço do Track, até expirar ou desconectar.
Tokens e senhas não são gravados na apropriação nem retornados ao navegador.

**Buscar partes no Track** consulta o dia ou a competência com paginação completa,
usando `GET /api/partes-diarias?data_inicio=...&data_fim=...`. Usa somente a listagem;
não abre detalhes que incrementam visualizações, não edita nem aprova partes no
Track. Operador, TAG, obra, horários e status permanecem rastreáveis na origem.

Partes em rascunho, revisão ou fora de operação ficam para conferência individual.
Uma parte e um equipamento do RDO com a mesma TAG/SS compõem uma única sugestão;
divergências ou vários apontamentos da TAG ficam em Revisar. Mudanças de fonte
exigem confirmação e reabrem as aprovações afetadas. O encerramento continua
exigindo as três fontes: ponto, RDO e partes diárias.

Rotas autenticadas do Sinapse: `GET/DELETE .../apropriacoes/integracoes/track`,
`POST .../apropriacoes/integracoes/track/conectar` e
`POST .../apropriacoes/:apropriacaoId/partes-track`.

## Ponto do Omega-Metrics

O backend do Sinapse consulta `GET /api/dados/checar?data=...&dataFim=...` no Metrics.
Configure `METRICS_API_URL` no ambiente do Sinapse com a raiz do Metrics. A URL de
login também é aceita. O navegador usa a sessão e as permissões do Sinapse; não
há acesso direto ao banco do Metrics, escrita em sua API ou alteração de seu código.

As quantidades de duração do Metrics são frações de dia do Excel e são convertidas
em horas, preservando os minutos. Texto `HH:mm` também é aceito. Instalações que
armazenem horas decimais podem usar `METRICS_HORAS_UNIDADE=decimal` no Sinapse.

Para esse ponto, a jornada é Entrada 1 até Saída 2, incluindo virada de meia-noite,
com uma hora fixa de intervalo. Dia normal: excedente da jornada configurada no
calendário em 50%; sábado: toda a jornada em 50%; domingo ou feriado: toda em 100%.
O noturno informado pelo Metrics é preservado após a conversão. Alterar o calendário
recalcula as extras, inclusive em lançamentos divididos entre SS, sem multiplicar horas.

Matrículas são associadas ao efetivo; quando o Metrics só fornece o nome, a
associação automática exige uma correspondência única. Nomes novos e homônimos
ficam em Revisar. Corrija a matrícula em Ponto e presença; a associação é reaproveitada
nas próximas consultas e nas competências criadas com essa base.

Consultas idênticas não geram outra revisão. Mudanças pedem confirmação e reabrem
as aprovações afetadas; o hash da prévia impede confirmar outra versão do ponto
por engano. Dias encerrados precisam ser reabertos para receber alterações. Dias
ainda não publicados no Metrics preservam as fontes anteriores. Remoções em datas
que já vieram do Metrics são refletidas e os lançamentos voltam para conferência.

Rotas autenticadas adicionais do Sinapse:
`GET /api/contratos/:id/apropriacoes/integracoes/metrics` e
`POST /api/contratos/:id/apropriacoes/:apropriacaoId/ponto-metrics`.

Cada importação substitui apenas o tipo de fonte e as datas presentes no arquivo.
Antes de reabrir aprovações existentes, retorna uma prévia e exige confirmação do
operador. Registros reabertos não geram valores até nova aprovação. O dia encerrado
protege seus lançamentos e fontes; a reabertura é explícita. O encerramento requer
as três fontes, alguma medição aprovada e ausência de pendências no dia.

Conferência mostra a memória aprovada do dia por SS e item, exporta CSV e permite
comparar com uma apropriação final em XLSX. A conferência e o histórico da
competência permanecem abaixo da conferência diária. Nenhuma migração adicional
é necessária: o fluxo e as fontes ficam no documento versionado da apropriação.

## Dados e acesso

- PLANEJADOR, SUPERVISOR e ADMIN podem trabalhar na apropriação. O envio ao gerador
  de BM exige SUPERVISOR ou ADMIN. Cliente e encarregado não acessam este módulo.
- Cada apropriação pertence a um contrato e número de BM. Os cadastros ficam na
  competência: alterar uma competência não reescreve as anteriores nem a QQP global.
- O salvamento usa revisão otimista e uma fila no cliente. Uma sessão com dados
  antigos recebe 409. O rascunho permanece disponível para recuperação.
- Conferir guarda um snapshot do documento e do resumo. Editar novamente reabre
  o rascunho e mantém as conferências anteriores, disponíveis para download.
- O modelo XLSX original é guardado no banco por contrato e SHA-256. Reimportar o
  mesmo arquivo não duplica os registros nem substitui edições já salvas.
- Nova competência reaproveita cadastros e modelo, com ponto e lançamentos vazios.

## Regras e referência

O importador lê células tipadas de APROPRIAÇÃO, EFETIVO 5, PONTO GERAL, CALENDARIO,
QQP TAC3 e HORA EXTRA. Os valores e ajustes explícitos são preservados. Células com
erro não são convertidas em valores de cobrança. Não são executadas instruções ou
macros de arquivos importados.

`calculos.mjs` usa Decimal com precisão de 40 dígitos. O divisor contratual de dias
é explícito. Há regras para sexta-feira, sábados, domingos, feriados, virada de
turno, intervalo e adicionais de 20%, 30%, 50% e 100%. Em proporcional/adicionais,
vazio significa automático e zero significa ajuste explícito. A distribuição de
novos lançamentos da mesma pessoa/dia entre SS divide uma diária pelas horas.
Equipamentos podem ter proporcional sem ponto. Tarifas ausentes são pendências,
não valores estimados.

O horário vinculado usa a primeira entrada e a última saída do ponto, descontando
o intervalo do lançamento, como a planilha de referência. Para dividir jornadas
entre SS, desvincule os horários e informe o trecho de cada SS. Ajustes manuais de
HH podem ser consultados e alterados no editor do lançamento.

O total da apropriação inclui as linhas e justificativas do arquivo. O gerador tem
regras próprias de seleção de SS, exclusões, ônibus e valores manuais. Por isso o
total da apropriação não é necessariamente o total final do boletim. O envio usa
o mesmo importador do gerador, mantém as origens manuais e bloqueia pendências
contratuais de cálculo. As tarifas são associadas somente a códigos de adicionais
que existem na QQP; nenhum código contratual é inventado.

## Exportação

`planilha.mjs` modifica as partes de dados do pacote OOXML original. Mantém estilos,
imagens, impressão e a estrutura das tabelas. Atualiza APROPRIAÇÃO, EFETIVO 5,
PONTO GERAL, CALENDARIO, QQP TAC3 e HORA EXTRA, com os resultados calculados no
Sinapse. Itens excluídos não reaparecem na QQP exportada. Sem modelo é produzido
um XLSX básico com as mesmas colunas operacionais.

As demais abas auxiliares do arquivo original são preservadas e podem conter
erros ou valores em cache herdados. As tabelas dinâmicas recebem atualização ao
abrir. **SINAPSE RESUMO** apresenta os valores e as pendências da revisão exportada;
as abas auxiliares não são a fonte do cálculo da aplicação. O arquivo original
no disco nunca é alterado.

## Instalação e validação

Migração: `20261207130000_apropriacao_nativa`. Gere o Prisma Client e aplique as
migrações no ambiente de destino pelo procedimento habitual. Nesta implementação
foi alterado apenas o banco local de testes, conforme solicitado.

```powershell
node --test tests/apropriacao.test.js
node -r dotenv/config --test tests/apropriacaoFluxo.integration.test.js
node scripts/testarApropriacaoInterface.cjs
npm run build:frontend
```

O teste de integração só aceita TEST_DATABASE_URL local, com nome contendo
test/teste. Para conferir o arquivo de referência, defina
APROPRIACAO_BM27_FIXTURE com o caminho do BM27 antes de executar os testes.
Os arquivos operacionais usados nos testes não são versionados no código.
