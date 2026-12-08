# Design: paletas das fichas por organização

## Contexto

As fichas de entrega, devolução e demais documentos do fluxo de assinatura usam hoje detalhes amarelo-oliva associados visualmente à DSX. A organização vem no snapshot da ficha, junto com a URL da logo. A tela pública, a impressão de entrega pendente e os PDFs finais têm estilos próprios; a mudança precisa manter as cores consistentes entre essas saídas.

## Objetivo

Personalizar somente a apresentação visual das peças do fluxo de assinatura conforme a organização, preservando conteúdo jurídico, dados, layout funcional, fluxo de assinatura e identidade visual da DSX.

## Escopo

Aplicar o tema em:
- ficha de entrega preparada para impressão;
- página pública de conferência e assinatura;
- PDFs de entrega, devolução, recibo, autorização e declaração de testemunha.

## Mapa de temas

Resolver a organização por nome normalizado (Unicode sem acentos, maiúsculas e espaços externos removidos), com correspondência exata:
- `DSX`: manter a paleta amarelo-oliva atual;
- `JAO` (inclui `JAÓ`): azul-cobalto com vermelho como cor secundária;
- `ELCOP`: vinho com grafite;
- demais nomes: paleta neutra do EPIS+, sem o amarelo da DSX.

Os valores de azul, vermelho e vinho são candidatos visuais a validar em contraste durante a implementação. O fundo dos documentos permanece branco e textos corridos usam cores escuras para legibilidade e impressão econômica. Tons de marca entram em faixas, cabeçalhos de tabela, bordas e controles de assinatura.

## Arquitetura e fluxo

Uma função pura de resolução escolhe o tema a partir do nome da organização já presente no snapshot. As peças React usam os tokens em CSS custom properties; a Edge Function usa os mesmos tokens ao gerar documentos PDF. O tema não depende de baixar, decodificar ou amostrar a logo em tempo de execução. A logo continua vindo do campo já existente no snapshot e continua opcional.

Nenhum campo novo, migration, gravação remota ou mudança de autorização é necessário. O fluxo de convite/assinatura e os registros assinados permanecem intactos.

## Falhas e fallback

Nome ausente ou organização não reconhecida usa a paleta neutra do EPIS+. Falha ao carregar a logo não impede a tela, impressão ou geração do PDF. Os testes não usam snapshots de pessoas reais.

## Verificação e critérios de aceite

- Testar a resolução com `DSX`, variação de caixa, `JAÓ`, `Elcop` e organização desconhecida.
- Confirmar que DSX mantém as cores atuais.
- Confirmar que JAO e Elcop usam seus temas em todas as saídas deste escopo, inclusive autorização e testemunha.
- Conferir contraste dos textos e manter fundo claro nas áreas impressas.
- Gerar amostras com dados fictícios e conferir desktop, celular e PDF.
- Executar os checks disponíveis no projeto, incluindo `npm run check:encoding`, lint e build.

## Referências visuais

- Logo atual de JAÓ cadastrada na organização.
- Site oficial da ELCOP: https://www.elcop.eng.br/
- Paleta existente da DSX observada nos estilos e no gerador de PDFs.