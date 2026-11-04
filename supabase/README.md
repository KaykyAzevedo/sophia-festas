# Back end da Sophia Festas (Supabase)

A agenda funciona de dois jeitos, conforme `js/supabase-config.js`:

- **Vazio** (`url: ''`, `anonKey: ''`): **modo local**. Dados só neste navegador, login de demonstração. É o comportamento do protótipo.
- **Preenchido**: **modo banco**. Login real (e-mail e senha), só administradores entram, reservas no Supabase.

O site público só mostra como indisponíveis as reservas **Confirmadas** (função `booked_dates()`). Pré-reservas e canceladas não bloqueiam datas no site.

## Passo a passo (uma vez só)

1. Crie uma conta em <https://supabase.com> e um projeto novo (**New project**). Anote a senha do banco (não é usada no site).
2. Em **Authentication > Sign In / Providers** (ou **Settings**), **desligue "Allow new users to sign up"** e mantenha **"Confirm email"** ligado. Assim ninguém cria conta sozinho.
3. Abra `supabase/schema.sql`. **Edite a lista de e-mails** em `sophia_admin_allowlist()` (seção 7) com os e-mails dos administradores. Cole o arquivo inteiro em **SQL Editor > New query** e clique em **Run**. Pode rodar de novo sem problema.
4. Crie cada administrador em **Authentication > Users > Add user > Create new user**: e-mail, senha (mínimo 8 caracteres) e marque **Auto Confirm User**. Se o e-mail estiver na lista do passo 3, o perfil de administrador é criado sozinho.
   - E-mail fora da lista? Rode no SQL Editor (troque o e-mail e o nome):
     ```sql
     insert into public.profiles (id, email, nome, papel)
     select id, lower(email), 'Nome da pessoa', 'admin'
     from auth.users where lower(email) = 'pessoa@exemplo.com'
     on conflict (id) do nothing;
     ```
   - Para remover o acesso: `delete from public.profiles where email = 'pessoa@exemplo.com';`
5. Em **Authentication > URL Configuration**, ponha em **Site URL** o endereço onde a agenda ficará publicada (ex.: `https://seusite.com/agenda.html`) e adicione o mesmo endereço em **Redirect URLs**. Sem isso, o link de "Esqueci minha senha" não volta para a agenda.
6. Em **Project Settings > API**, copie o **Project URL** e a chave **anon public**. Cole em `js/supabase-config.js`:
   ```js
   window.SOPHIA_SUPABASE = { url: 'https://xxxx.supabase.co', anonKey: 'eyJ...' };
   ```
   **Nunca** use a `service_role`. Ela não deve aparecer em nenhum arquivo do site nem ser enviada a ninguém.
7. Publique o site de novo. Abra `agenda.html`, entre com um administrador.
8. (Se já havia reservas no modo local) Com o mesmo navegador de antes, clique em **Importar reservas deste navegador**. Reservas de demonstração, repetidas (mesma data e cliente) ou em data já ocupada são ignoradas. Nada é apagado do navegador.

## Segurança

- Só a chave `anon` pública vai ao navegador. Quem manda é o **RLS** do banco: sem estar em `profiles` como `admin`, ninguém lê nem grava `bookings` ou `profiles`. O papel `anon` não tem acesso às tabelas.
- A única coisa pública é `booked_dates()`: devolve só datas confirmadas e futuras, sem nome, telefone ou valor.
- A sessão (tokens do Supabase) fica no `localStorage` do navegador, como no cliente oficial. Use a agenda só em computadores confiáveis e clique em **Sair** em máquinas compartilhadas.
- Com cadastro aberto, alguém poderia criar conta; sem estar em `profiles` ela não acessa nada, mas deixe o cadastro desligado (passo 2).

## Como o site público lê a disponibilidade

`POST {url}/rest/v1/rpc/booked_dates` com os cabeçalhos `apikey` e `Authorization: Bearer <anonKey>`, corpo `{}`. Resposta: lista de datas `["2026-12-10", ...]`.

## Regras do banco

- Uma data só pode ter **uma** reserva não cancelada (confirmada ou pré-reserva). Cancelar libera a data. A agenda mostra a mensagem "Já existe uma reserva ativa nesta data".
- `bookings.detalhes` guarda horário, convidados, termo e valores manuais; `pagamento` guarda situação e sinal.
