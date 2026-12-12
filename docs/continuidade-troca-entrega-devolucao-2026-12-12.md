# Continuidade: troca de material em Entregas

Data: 12/12/2026

## O que foi implementado

- A tela **Entregas** permite marcar a devolução de um item já vinculado ao colaborador durante o cadastro da entrega de um novo item.
- A devolução exige seleção explícita do item antigo, quantidade, condição, destino e ocorrência; a entrega e a devolução permanecem como movimentações separadas no histórico.
- O registro é transacional: a reserva do material novo e a criação da devolução são concluídas juntas.
- Uma única assinatura eletrônica ou ficha física assinada confirma os dois lados da troca. Cancelar ou expirar a entrega libera a reserva do item novo; a devolução já recebida continua registrada para assinatura própria.
- O termo de assinatura apresenta as seções de entrega e devolução.

## Publicação e estado atual

- Supabase `EPIS-EPCs` (`uedqxkzprueezjarhzql`): migração aplicada e verificada no banco como versão `20261212173957` (`atomic_delivery_return_exchange`), sincronizada com `supabase/migrations/20261212173957_atomic_delivery_return_exchange.sql`. As tabelas de entregas pendentes e devoluções continuam com RLS habilitado.
- Edge Function `create-term-signature-link`: ativa na versão 16, preservando `verify_jwt=true`.
- Edge Function `employee-term-signature`: ativa na versão 19, preservando `verify_jwt=false`.
- Código enviado para `origin/main` no commit `ab1c514` (`feat: registrar troca junto com entrega`).
- Vercel: deployment de produção do commit `ab1c514` está `READY`, associado a `https://episplus.com.br` e `https://www.episplus.com.br`.
- `npm run check:production`: aprovado nas 29 rotas públicas/privadas verificadas.

## Verificações locais

- `npm run check:encoding`: aprovado.
- `npm run lint`: aprovado.
- `npm run build`: aprovado (Next.js 16.4.6).
- `deno check` nas duas Edge Functions: aprovado.
- `git diff --check` com `core.whitespace=cr-at-eol`: aprovado.

## Observação do advisor de segurança

Após a migração, o advisor do Supabase mantém avisos genéricos para funções `SECURITY DEFINER` acessíveis a `authenticated`: o aviso já existente de `prepare_delivery_for_signature` e os avisos de `prepare_delivery_exchange_for_signature` e `confirm_pending_delivery_physical`. Nas duas funções deste fluxo, `EXECUTE` não é concedido a `anon` nem a `service_role`; o corpo valida sessão, organização, páginas, base e, na confirmação física, solicitante e caminho do arquivo. O advisor não foi silenciado; essa é uma observação técnica para revisão futura.

## Roteiro para validação

1. Entrega simples sem devolução: deve manter o fluxo atual.
2. Troca normal: selecione o item antigo e confirme a assinatura; confira os dois registros e o retorno do item antigo ao estoque, quando o destino for estoque.
3. Extravio/não devolvido: confirme que o item não aumenta o saldo.
4. Assinatura por link e envio de ficha física assinada: a assinatura deve concluir entrega e devolução.
5. Cancele ou deixe expirar uma troca pendente: o novo item deve voltar ao saldo disponível, enquanto a devolução recebida permanece registrada.
