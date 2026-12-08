# EPIS+

Pendências de segurança e desempenho do Supabase: [docs/pendencias-seguranca-supabase.md](docs/pendencias-seguranca-supabase.md).

Sistema web para controle de EPIs e EPCs, iniciado pela Fase 1 do escopo.

## Arquitetura

- `src/app`: páginas do App Router e estilos globais.
- `src/lib/supabase`: clientes Supabase para browser, servidor e renovação de sessão.
- `src/types`: contratos TypeScript do domínio.
- `supabase/migrations`: modelo relacional, índices, constraints e RLS.

Fluxo: navegador → Next.js App Router → Supabase Auth/Postgres. As operações futuras de estoque deverão ser implementadas como transações no banco, registrando sempre `stock_movements` e `audit_logs`.

## Relacionamentos principais

`organizations` 1:N `profiles`, `materials`, `employees`, `categories`, `suppliers`, `material_lots`, `stock_movements` e `audit_logs`.

`materials` 1:N `material_lots`; `material_lots` 1:N `stock_movements`; categorias e fornecedores são referências opcionais. A integridade impede lote com quantidade disponível negativa e exige CA para EPI.

## Rodar localmente

```bash
npm install
Copy-Item .env.example .env.local
npm run dev
```

Preencha `NEXT_PUBLIC_SUPABASE_URL` e `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` no `.env.local`. Depois execute a migration pelo Supabase CLI ou SQL Editor. Sem essas variáveis, o dashboard continua disponível em modo demonstrativo e a rota `/login` fica pronta para conectar ao projeto.

### Convites por e-mail

O convite inicial do administrador é enviado pelo servidor usando a API do Resend. Configure `APP_BASE_URL`, `RESEND_API_KEY`, `RESEND_FROM_EMAIL` e `SUPABASE_SECRET_KEY` no ambiente local ou na hospedagem. `SUPABASE_SERVICE_ROLE_KEY` também é aceito como nome legado. A chave secreta do Supabase é usada somente no servidor para concluir um cadastro depois de validar o convite; nunca a exponha ao navegador. O domínio usado em `RESEND_FROM_EMAIL` precisa estar verificado para envio no Resend; sem essas variáveis, o sistema não cria o convite. Em falha do provedor após a criação, a tela informa o erro e mantém o link para cópia manual.

## Validação

`npm run lint` e `npm run build` devem passar antes de cada entrega.

## Pendências técnicas

- [ ] Revisar os 7 alertas moderados de `npm audit` em dependências de desenvolvimento (cadeia do `@typescript-eslint`/`minimatch`), identificados em 13/11/2026. `npm audit --omit=dev` não reportou vulnerabilidades de produção. Não houve atualização automática de dependências.
