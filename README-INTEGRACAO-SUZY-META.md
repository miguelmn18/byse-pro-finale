# BYSE PRO — Instalação da Suzy IA e WhatsApp Oficial da Meta

## O que foi integrado

- Rotas autenticadas da Suzy IA, com conversas e mensagens isoladas por `user_id`.
- Interface flutuante responsiva, histórico e persistência no PostgreSQL.
- Serviço independente de inferência via Ollama/Qwen.
- Conexão do WhatsApp pela Meta Embedded Signup / Cloud API.
- Tokens da Meta criptografados com AES-256-GCM no banco.
- Webhook Meta com validação de `X-Hub-Signature-256` e associação de `phone_number_id` à loja.
- Envio individual/em lote e execução dos agendamentos existentes, limitados a clientes com `whatsapp_opt_in=1`.
- Scheduler com registro idempotente por loja, agendamento e data.

## 1. Segurança antes de publicar

O arquivo ZIP original continha `.env`, segredos de banco e arquivos de sessão Baileys. Eles foram deliberadamente excluídos desta versão. Faça rotação das credenciais que estavam no pacote:
- senha/usuário do PostgreSQL (ou credencial DATABASE_URL);
- JWT_SECRET;
- qualquer token ou segredo de provedor;
- sessões antigas do WhatsApp vinculadas ao Baileys.

Não restaure `whatsapp-sessions/` do ZIP original no novo deploy. Nunca envie `.env` real ao GitHub ou em ZIP.

## 2. Backend Railway

Use a pasta `server` como serviço Node.js. Node 20 ou superior.

Variáveis:
- `DATABASE_URL`: URL privada do PostgreSQL.
- `JWT_SECRET`: segredo aleatório com pelo menos 32 caracteres.
- `FRONTEND_URL`: URL do Vercel.
- `DB_POOL_MAX`: ajuste conforme limite de conexões do PostgreSQL (comece com 10–20).
- `SUZY_ENGINE_URL`: URL HTTPS do serviço Suzy Engine.
- `SUZY_ENGINE_SECRET`: mesmo segredo configurado no Suzy Engine.
- `META_APP_ID`: ID do aplicativo Meta.
- `META_APP_SECRET`: segredo do aplicativo Meta.
- `META_EMBEDDED_SIGNUP_CONFIG_ID`: ID da configuração Embedded Signup.
- `META_WEBHOOK_VERIFY_TOKEN`: string aleatória definida por você.
- `META_GRAPH_API_VERSION`: versão Graph API habilitada para seu app (modelo incluído: `v27.0`).
- `META_TOKEN_ENCRYPTION_KEY`: chave Base64 de 32 bytes.

Gerar segredos:
```bash
openssl rand -hex 32
openssl rand -base64 32
```
Use uma saída `hex` para JWT/engine/webhook e uma saída `base64` separada para `META_TOKEN_ENCRYPTION_KEY`.

Ao iniciar, `server/db.js` cria as tabelas da Suzy e da Meta automaticamente. O arquivo `server/migrations/suzy.sql` também documenta o esquema; não execute uma segunda migração se as tabelas já foram criadas.

## 3. Suzy Engine

O serviço deve ficar separado da API principal. Não execute o modelo de linguagem dentro do processo Express/Railway principal.

Em uma máquina/VM com memória suficiente (preferencialmente GPU para produção):
```bash
cd suzy-engine
cp .env.example .env
# edite SUZY_ENGINE_SECRET e SUZY_MODEL
docker compose up -d --build
docker exec -it $(docker ps -qf name=ollama) ollama pull qwen3:8b
```
A API do motor escuta na porta 8000. Publique-a com HTTPS por um domínio/reverse proxy e restrinja acesso sempre que possível. Configure `SUZY_ENGINE_URL` no backend com essa URL. O Ollama não tem porta pública no compose.

Para teste local, `http://localhost:8000` pode ser usado como `SUZY_ENGINE_URL`, desde que o Express também esteja na mesma máquina/rede Docker. Em produção, o backend Railway não consegue acessar `localhost` do computador do desenvolvedor.

## 4. Frontend Vercel

Configure:
- `VITE_API_URL`: URL pública do backend Railway, sem `/api` (por exemplo, `https://SEU-BACKEND.up.railway.app`).

Faça build:
```bash
npm ci
npm run build
```

## 5. Configurar o aplicativo Meta

1. Acesse https://developers.facebook.com/ e crie/seleciona um App do tipo Business.
2. Adicione o produto/caso de uso WhatsApp Business Platform.
3. Configure Embedded Signup para onboarding de empresas/clientes como Tech Provider/Solution Partner, conforme o modelo de negócio e elegibilidade da sua empresa.
4. Crie a configuração Embedded Signup e copie o `config_id`.
5. Configure as permissões exigidas pelo fluxo, incluindo `whatsapp_business_management` e `whatsapp_business_messaging`; permissões e acesso avançado podem exigir revisão/verificação da Meta.
6. Cadastre `META_APP_ID`, `META_APP_SECRET` e `META_EMBEDDED_SIGNUP_CONFIG_ID` no Railway.
7. Configure o webhook:
   - Callback URL: `https://SEU-BACKEND.up.railway.app/api/webhooks/whatsapp`
   - Verify token: o mesmo valor de `META_WEBHOOK_VERIFY_TOKEN`
   - Assine o campo `messages` para receber mensagens e eventos relacionados.
8. Ative/assine a WABA para o app. O backend também chama `/{WABA_ID}/subscribed_apps` ao concluir a conexão.
9. Configure o domínio do Vercel nos domínios permitidos e OAuth Redirect URIs conforme exigido pela configuração Embedded Signup.
10. Teste primeiro com números de teste e contas autorizadas; só depois solicite revisão/publicação para uso geral.

A disponibilidade de coexistência (WhatsApp Business App + Cloud API no mesmo número) depende da elegibilidade e do fluxo liberado pela Meta para a conta. O código não pode garantir aprovação, migração ou coexistência por conta própria.

## 6. Templates e janela de atendimento

A Cloud API não permite enviar texto livre em qualquer situação. Texto livre normalmente é permitido dentro da janela de atendimento de 24 horas após a mensagem do cliente. Mensagens iniciadas pela empresa fora dessa janela precisam usar modelos (templates) aprovados pela Meta, com categoria, idioma e variáveis corretos.

Os disparos de texto livre atuais podem ser rejeitados pela Meta fora da janela. Para usar template em um agendamento, inclua `templateName` e `templateLanguage` no objeto do agendamento salvo. O scheduler envia duas variáveis no corpo, nesta ordem: nome do cliente e saldo de cashback; o template aprovado precisa ter exatamente esses parâmetros (ou o código deve ser ajustado ao template escolhido). Também existe `POST /api/whatsapp/send-template`, autenticado, que recebe `phone`, `templateName`, `language` e `variables`.

Antes de ativar lembretes automáticos em produção:
- crie e aprove templates na WhatsApp Manager;
- obtenha consentimento/opt-in dos contatos;
- mantenha `whatsapp_opt_in=1` somente para clientes que autorizaram;
- configure o envio de templates para cada tipo de lembrete antes de ampliar os disparos.

O scheduler já respeita `whatsapp_opt_in=1`, usa timezone `America/Sao_Paulo` e registra execução por loja/dia para evitar duplicidade. Ele não contorna as regras de templates e janela de atendimento.

## 7. Testes obrigatórios

1. Entre com duas lojas diferentes.
2. Conecte um número Meta em cada loja (ou teste uma loja por vez).
3. Confirme que cada loja só vê seu próprio número/status.
4. Envie mensagem de teste para um número autorizado.
5. Configure webhook e envie uma mensagem de retorno ao número conectado.
6. Confira a tabela `whatsapp_meta_messages`: a mensagem deve pertencer ao `user_id` correto.
7. Crie conversa na Suzy em uma loja e confirme que a outra não consegue listar/abrir essa conversa.
8. Teste agendamento somente com clientes que tenham opt-in.
9. Faça teste de template aprovado antes de habilitar disparos fora da janela de 24h.

## Limites desta entrega

A Suzy está integrada para conversar, guardar histórico e manter isolamento por loja. O motor ainda não possui ferramentas de consulta/escrita nos módulos de vendas, estoque, clientes e financeiro; elas devem ser implementadas com base nas regras e consultas reais do BYSE PRO, sempre no backend e com confirmação para ações de escrita.

O recebimento de mensagens pelo webhook está persistido. Uma caixa de entrada/atendimento dentro do painel, status de entrega/leitura, mídia, templates configuráveis por loja e fluxo de confirmação de ações da Suzy são evoluções seguintes.
