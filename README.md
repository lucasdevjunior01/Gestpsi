# GestorPsi

Painel local para organizacao de consultorios de psicologia, com autenticacao, agenda, pacientes, financeiro e rascunhos de relatorios assistidos por IA.

## Rodar localmente

1. Crie um ambiente virtual: `python3 -m venv .venv`
2. Ative-o: `source .venv/bin/activate`
3. Instale as dependencias: `pip install -r requirements.txt`
4. Gere um segredo: `export SESSION_SECRET="$(python3 -c 'import secrets; print(secrets.token_urlsafe(32))')"`
5. Inicie: `uvicorn backend:app --reload`
6. Abra `http://127.0.0.1:8000`

Para habilitar um provedor OpenAI-compatible, defina `AI_PROVIDER=openai`, `AI_API_KEY` e opcionalmente `AI_MODEL`. Por padrao, o endpoint retorna um rascunho seguro sem enviar dados para terceiros.

## Seguranca

- Senhas sao armazenadas com Argon2id via `argon2-cffi`.
- Cookie de sessao `HttpOnly`, `SameSite=Lax`, assinado com HMAC e com validade de 8 horas.
- Operacoes de escrita exigem token CSRF.
- Bloqueio temporario apos cinco tentativas de login falhas por origem.
- Entradas de relatorios sao limitadas, escapadas no frontend e nunca devem conter dados alem do necessario.

Antes de producao, use HTTPS, `COOKIE_SECURE=true`, um banco gerenciado, um proxy com rate limiting distribuido, backups criptografados, controle de acesso por profissional e conformidade com LGPD. A IA nao substitui revisao e julgamento profissional.
