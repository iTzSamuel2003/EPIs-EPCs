# Continuidade — revisão de dados de teste na base Campo Grande

Data da consulta: 15/12/2026. Escopo: organização DSX, base Campo Grande, perfil operacional TST. Esta nota não contém nomes, e-mails, CPFs ou identificadores de colaboradores/contas.

## Situação

- A consulta foi somente de leitura. Nenhum dado foi removido, alterado ou estornado.
- O log de auditoria atribui ao perfil: 1 entrada de estoque, 1 cadastro de material e 1 alteração de nome em material existente; também há atualizações no lote associado.
- Há 1 entrega concluída e 1 solicitação de entrega cancelada. A solicitação concluída é a mesma operação da entrega concluída, não uma segunda entrega.
- Foram encontrados 2 links de assinatura: um usado na entrega concluída e outro expirado associado à solicitação cancelada.
- A entrega concluída gerou 1 evento automático no histórico do colaborador.
- Não apareceram lançamentos atribuídos diretamente ao perfil nas categorias consultadas de ASO, ensaio, assiduidade, devolução, transferência, convite ou histórico manual de RH.
- O lote da entrada registra 7 unidades recebidas e 5 disponíveis no momento da consulta. O saldo atual precisa ser reconciliado com todas as movimentações e reservas antes de qualquer estorno ou exclusão.

## Plano para retomar

1. Reconsultar o estado atual da base e confirmar que o escopo de limpeza continua sendo apenas os dados de teste desse perfil.
2. Reconciliar o lote: movimentações completas, entregas, devoluções, reservas e saldo disponível. Não ajustar estoque com base apenas na fotografia anterior.
3. Tratar a entrega concluída como registro relacionado ao histórico e à assinatura. Se for teste, preferir o fluxo suportado de anulação/estorno, preservando trilha de auditoria; não apagar diretamente a linha.
4. Manter a solicitação cancelada e os links expirado/usado na trilha de auditoria, salvo se houver procedimento formal que determine outra retenção. Não remover link usado como se fosse pendente.
5. Antes de inativar ou remover o material cadastrado no teste, verificar se possui lote, movimento, entrega, associação contratual ou outra referência. Se houver dependências, inativar em vez de excluir.
6. A alteração de nome do material existente foi apenas identificada como edição; não revertê-la sem confirmar o valor original e a intenção do responsável.
7. Só executar estornos, anulações ou remoções após apresentar os registros candidatos e obter aprovação explícita. Fazer as operações com escopo restrito à DSX/Campo Grande e validar estoque, fichas, histórico e auditoria depois.

## Próximo ponto de decisão

Apresentar ao usuário a lista atualizada de candidatos e decidir, item a item, entre manter, anular/estornar ou inativar. Até essa aprovação, não executar nenhuma escrita no banco.
