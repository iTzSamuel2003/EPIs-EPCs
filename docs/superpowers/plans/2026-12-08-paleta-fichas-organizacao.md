# Paletas das fichas por organização — plano de implementação

> **Para agentes de execução:** implementar nesta worktree isolada, por tarefas curtas e em ciclo teste primeiro.

**Objetivo:** aplicar uma paleta por organização às peças de assinatura do EPIS-EPCs, mantendo DSX, distinguindo JAÓ e Elcop e usando o padrão neutro para as demais.

**Arquitetura:** um módulo puro compartilhado resolve cores por nome normalizado e expõe tokens em hex e RGB. React usa o identificador do tema em data-ficha-tema com CSS custom properties; PDFs de navegador e da Edge Function usam os mesmos tokens.

**Tecnologias:** Next.js 16, React 19, CSS global, JavaScript ESM compartilhado, Node node:test, jsPDF e pdf-lib na Edge Function.

---

## Arquivos mapeados

- Criar src/lib/organization-ficha-palette.mjs: resolver puro dos temas usados pelo app e pela Edge Function.
- Criar src/lib/organization-ficha-palette.test.mjs: testes do mapeamento e fallback com Node nativo.
- Alterar src/components/delivery-term-print-sheet.tsx: identificar o tema da ficha impressa pendente.
- Alterar src/components/public-term-signature.tsx: identificar o tema na página pública e no canvas.
- Alterar src/app/globals.css: centralizar os tokens de página pública e folha impressa por tema.
- Alterar src/components/delivery-signature-modal.tsx: usar a paleta da organização no PDF gerado pela assinatura assistida; falha de consulta de nome usa o tema neutro e não bloqueia a assinatura.
- Alterar src/lib/return-term-document.ts: aplicar tokens ao PDF assinado de devolução.
- Alterar src/app/discounts/page.tsx: aplicar tokens ao documento de autorização impresso.
- Alterar src/lib/deduction-refusal-document.ts: aplicar tokens ao registro impresso de apresentação e testemunhas.
- Alterar supabase/functions/employee-term-signature/index.ts: aplicar os mesmos tokens a todos os PDFs finais, incluindo entrega, devolução, autorização e testemunha.
- Não alterar schema, migrations, autorização, dados de organização ou conteúdo jurídico.

## Tarefa 1: resolver puro de paleta

**Arquivos:**
- Criar: src/lib/organization-ficha-palette.test.mjs
- Criar: src/lib/organization-ficha-palette.mjs

- [x] **Passo 1: escrever testes de comportamento**
  - Testar DSX e variações de caixa/espaços.
  - Testar equivalência JAO/JAÓ.
  - Testar ELCOP sem diferenciar caixa.
  - Testar nome ausente e desconhecido usando tema neutro.
  - Comparar tokens esperados de cada marca e garantir que o tema DSX mantém o amarelo-oliva existente.

- [x] **Passo 2: observar RED**
  - Rodar node --test src/lib/organization-ficha-palette.test.mjs.
  - O teste deve executar e falhar por tema esperado ausente, não por erro de sintaxe ou de resolução de módulo.

- [x] **Passo 3: implementar o mínimo**
  - Normalizar com NFD, remover acentos, aparar e comparar nomes exatos.
  - Definir os temas dsx, jao, elcop e neutral.
  - Usar tokens fixos em hex e RGB; manter os fundos claros e texto escuro.
  - Não ler nem amostrar logo durante execução.

- [x] **Passo 4: observar GREEN**
  - Repetir o comando de teste e confirmar todos os casos passando.

## Tarefa 2: página de assinatura e impressão

**Arquivos:**
- Alterar: src/components/public-term-signature.tsx
- Alterar: src/components/delivery-term-print-sheet.tsx
- Alterar: src/app/globals.css

- [x] **Passo 1: expor o tema nas raízes da página e da ficha**
  - Resolver pelo nome presente no snapshot.
  - Definir data-ficha-tema sem alterar o formato do snapshot nem o carregamento da logo.
- [x] **Passo 2: substituir acentos fixos por custom properties**
  - Aplicar a cor de marca em cabeçalho, indicadores, controles, foco e área de assinatura.
  - Aplicar tintas claras em avisos e cabeçalhos de tabela; manter texto corrido escuro e fundo branco.
  - Preservar cores semânticas de erro/sucesso e conteúdo jurídico.
- [x] **Passo 3: validar**
  - Rodar npm run lint e npm run build.
  - Revisar as regras de impressão desktop/mobile da ficha pendente.

## Tarefa 3: PDFs produzidos pelo cliente

**Arquivos:**
- Alterar: src/components/delivery-signature-modal.tsx
- Alterar: src/lib/return-term-document.ts
- Alterar: src/app/discounts/page.tsx
- Alterar: src/lib/deduction-refusal-document.ts

- [x] **Passo 1: identificar a organização sem ampliar autorização**
  - Reutilizar a organização já carregada quando disponível.
  - Na assinatura assistida de entrega, consultar somente o nome da organização pelo organization_id já autorizado; se o nome não estiver disponível, seguir com o tema neutro.
- [x] **Passo 2: usar tokens do resolver**
  - Aplicar faixas, cabeçalhos de tabela, destaques e linhas de assinatura; não recolorir textos longos nem estados de alerta.
  - Não alterar dados, assinatura, destinatários, salvamento ou caminho de arquivos.
- [x] **Passo 3: validar**
  - Rodar npm run lint e npm run build.
  - A geração do PDF de devolução foi exercitada em memória com organizações fictícias DSX, JAÓ, Elcop e neutra.
  - Inspeção visual em navegador da página pública e da ficha pendente em desktop e mobile; PDFs de devolução renderizados com dados fictícios para DSX, JAÓ, Elcop e neutra.
  - As peças de autorização, testemunha e assinatura assistida foram compiladas, mas não tiveram amostra visual independente nesta rodada.

## Tarefa 4: PDFs finais gerados pela Edge Function

**Arquivos:**
- Alterar: supabase/functions/employee-term-signature/index.ts
- Reutilizar: src/lib/organization-ficha-palette.mjs

- [x] **Passo 1: integrar o resolver**
  - Importar somente o módulo puro local.
  - Converter tokens RGB para rgb() de pdf-lib.
- [x] **Passo 2: cobrir cada variante**
  - Aplicar o tema a pré-entrega, entrega, devolução, desconto e testemunha.
  - Manter geração, assinaturas incorporadas, verificações e declarações exatamente iguais.
- [x] **Passo 3: validar**
  - Executar testes de paleta, lint e build.
  - `deno check --node-modules-dir=none --frozen-lockfile --config deno.json index.ts` passou no container oficial Deno 2.9.6, com os arquivos montados somente para leitura.

## Tarefa 5: verificação final

**Arquivos:**
- Revisar todos os arquivos alterados nas tarefas anteriores.

- [x] Rodar node --test src/lib/organization-ficha-palette.test.mjs.
- [x] Rodar npm run check:encoding.
- [x] Rodar npm run lint.
- [x] Rodar npm run build.
- [x] Conferir o diff para verificar que DSX preserva a identidade visual, JAO/Elcop não usam o amarelo DSX e organizações sem mapeamento usam o tema neutro.
- [x] Inspecionar visualmente a página pública e a ficha pendente, além de PDFs de devolução com dados fictícios.
- [ ] Confirmar preview Vercel e abrir PR para `main` depois das checagens finais.
- [ ] Publicar Vercel e a Edge Function Supabase após validar o commit de produção.
- [ ] Rodar `npm run check:production` após a publicação; é uma checagem somente de leitura.
