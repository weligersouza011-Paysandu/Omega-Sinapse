# Gerador de BM integrado ao Sinapse

O aplicativo de `bmm-app` foi incorporado ao submenu **Medição → Gerador de BM**.
A opção **Gestão de medição** mantém o dashboard, os históricos, os TACs e as
projeções existentes. O contrato escolhido é preservado ao alternar entre as
duas telas. O gerador também pode ser aberto por `/medicao/gerador-bm`.
O item **Gerador de BM** se expande em nove destinos: Visão geral, SS e boletins,
Lançamentos manuais, Memória da apropriação, Itens contratuais, Rateio de ônibus,
Conferência, Histórico e Configuração. Eles são rotas do
Sinapse que controlam a navegação interna sem recriar o iframe ou sua sessão.
A navegação realizada pelos botões do gerador também atualiza a opção ativa
do menu lateral, incluindo os detalhes das SS. Nesse modo, o menu duplicado
dentro do gerador fica oculto.
O motor de cálculo, o leitor de Apropriação, os ajustes, o rateio de ônibus e a
exportação dos modelos XLSX individual/Geral permanecem em módulos JavaScript
próprios. O iframe mantém os estilos e o worker isolados da interface React.
No Sinapse, a apresentação usa `client/sinapse-theme.css`: navegação por abas,
cartões, campos, tabelas e botões seguem o restante do sistema. A paleta e a fonte
são recebidas da página principal, incluindo as trocas entre os temas claro e
escuro, sem recarregar a medição ou seus campos em edição.

## Integração

- O Express serve `client/` em `/gerador-bm/` e o proxy do Vite atende esse mesmo caminho.
- A sessão é enviada ao iframe por `postMessage`, validando origem e janela. O token
  fica em memória e os acessos à API continuam sujeitos ao JWT do Sinapse.
- `src/routes/geradorBmRoutes.js` recebe corpos de até 48 MB antes do parser JSON
  geral; os modelos continuam limitados a 30 MB.
- Os perfis Supervisor e Administrador podem operar o gerador, seguindo a regra
  já existente para a medição realizada. Planejadores continuam com suas projeções.
- Os ambientes e modelos são compartilhados pelo contrato no PostgreSQL. O cache
  do navegador é separado por contrato e usuário, com a recuperação e o controle
  de revisão do aplicativo original.
- Em ambientes sem vínculo com a Apropriação, **Trazer QQP e SS** consulta o contrato/TAC selecionado. A atualização é explícita
  e não altera a matriz QQP do Sinapse. Os preços de cada medição são um retrato da
  versão usada. Trocar de TAC com movimentos/histórico é bloqueado para evitar
  mesclar códigos iguais de escopos diferentes.
- Em BMs enviados pela Apropriação, preços e quantidades contratuais são editados
  em **Apropriação → QQP e adicionais**. O gerador exibe os valores recebidos e
  mantém a edição das quantidades anteriores aprovadas. O vínculo é por BM e não
  é copiado ao criar outra competência. Preços manuais incompatíveis bloqueiam o
  envio; valores manuais da medição e fechamentos anteriores são preservados.
- A importação operacional de XLSX e as regras da jornada ficam na Apropriação.
  Os botões antigos abrem a área nativa no mesmo contrato e BM, após sincronizar
  os campos pendentes. Links salvos de `enviar-apropriacao` continuam funcionando.
  A restauração JSON, os modelos de impressão e o histórico aprovado mantêm suas
  funções próprias no gerador.
- Os XLSX cadastrados continuam fornecendo layout. Seus exemplos não preenchem
  preços, quantidades, histórico ou valores da medição.

As rotas estão sob `/api/contratos/:id/gerador-bm`: `contexto`, `storage/status`,
`workspace`, `measurements`, `templates` e `publicar`. A identidade do contrato é
definida no servidor; parâmetros enviados pelo navegador não escolhem o proprietário.

## Rotinas compartilhadas da medição

`client/measurement-common.mjs` concentra a precisão decimal, normalização,
conversão de datas/horários, duração de jornada, janela noturna, adicionais,
rateio com conservação do total e identificação das linhas de adicionais na QQP.
O gerador, a Apropriação, os importadores e a interface diária usam essas rotinas.
O arquivo fica dentro de `client/` para ser servido também aos módulos ESM do iframe.

As adaptações de cada origem permanecem separadas: P/Q/R/S do XLSX têm seus
valores explícitos e zeros preservados, enquanto a Apropriação pode apurar valores
automáticos. Essas políticas e os cálculos específicos de ônibus, ajustes
históricos e fechamento continuam necessários.

## Fechamento e histórico

Depois de conferir as SS e fechar a composição, **Enviar ao histórico** registra um
boletim **EM_ANALISE**, com seus itens por obra ou código de SS. O fechamento é
recalculado a partir da medição salva; o navegador não informa o total a publicar.
Repetir o envio do mesmo fechamento retorna o boletim já criado. Outro boletim
com o mesmo número/período bloqueia uma nova publicação, preservando as decisões
e correções do histórico existente.

O Geral mantém precisão decimal integral. A diferença entre arredondar cada SS e
arredondar o total é conciliada na maior SS, com descrição do ajuste no histórico.
A composição original e seus valores exatos continuam preservados no fechamento.
A conferência das SS no gerador e a aprovação formal do boletim são etapas distintas.

## Banco e migração

`prisma/migrations/20261207120000_gerador_bm/migration.sql` incorpora o schema `bmm`,
os modelos binários, as projeções por item, os recibos de gravação e os fechamentos
imutáveis. A representação JSON textual também é preservada para manter as
assinaturas das composições. As consultas reutilizam o pool do Prisma do Sinapse.

A exclusão de contrato contabiliza ambientes/modelos do gerador e exige a
confirmação já usada pelo Sinapse para contratos com dados dependentes.

Para preparar um servidor:

```powershell
npm ci
npm --prefix frontend ci
npm run prisma:deploy
npm run build:frontend
npm start
```

Para importar um banco do bmm-app, primeiro simule. O script lê o `.env` da origem
e o `.env` do Sinapse, mantém a origem em uma transação somente de leitura e não
substitui documentos diferentes no destino:

```powershell
node scripts/migrarDadosGeradorBm.js --origem "D:\meus arquivos\Medição\teste\bmm-app"
# Depois de conferir o destino e cadastrar o contrato com o mesmo identificador:
node scripts/migrarDadosGeradorBm.js --origem "D:\meus arquivos\Medição\teste\bmm-app" --aplicar
```

`--criar-contratos-teste` permite criar o cadastro mínimo apenas quando o destino
é um PostgreSQL local cujo nome contém `teste` ou `test`. Esse cadastro serve à
validação da cópia e deve ser complementado com obras, QQP e TACs quando necessário.
Os documentos são conferidos por SHA-256 e os bytes dos modelos também são
verificados depois da gravação.

## Ambiente local entregue

- PostgreSQL 18, banco `omega_sinapse_teste`, `127.0.0.1:55432`.
- Dados físicos em `.local/postgres-teste`; configuração no `.env`, ambos ignorados pelo Git.
- As 42 migrações foram aplicadas nesse banco local.
- Quatro ambientes e cinco modelos do contrato `4800001236` foram copiados do
  banco original `omega_bmm`, sem alterar a origem.
- Acesso de teste em `.local/acesso-teste.json`.
- `Iniciar ambiente de teste.cmd` inicia o banco e a aplicação em `http://localhost:3000`.
- `Iniciar banco de teste.cmd` e `Parar banco de teste.cmd` controlam apenas a instância de teste.

## Verificação

```powershell
npm test
node --require dotenv/config --test "tests/**/*.test.js"
npm run test:bm
npm run build:frontend
```

O segundo comando habilita os testes reais de PostgreSQL por `TEST_DATABASE_URL`.
Esses testes recusam bancos remotos ou que não sejam identificados como teste.
Os testes do gerador que dependem dos XLSX originais usam `test-fixtures/` (não
versionado). Sem os modelos, `test:bm` informa quais arquivos foram ignorados e
executa os testes independentes. Para a suíte com modelos, coloque os XLSX de
referência nessa pasta e rode `npm run test:bm:completo`.
O retrato de teste `tests/fixtures/legacy-reference.json` também é local e não
versionado, pois contém os valores das medições usadas como referência.

A compilação e os testes automatizados passaram. A conferência visual em navegador
não foi executada porque a autorização de acesso ao localhost foi recusada.
