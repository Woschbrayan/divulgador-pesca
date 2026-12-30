# Divulgador de Pesca

Procura ofertas de pesca, escolhe as melhores e envia no grupo do WhatsApp pela Wosch WA, com link de afiliado.

## Rodar

```bash
cp .env.example .env
npm start
```

Painel: http://127.0.0.1:8095. Começa em **simulação**: monta as mensagens e não envia nada. Não precisa de `npm install`.

## Como funciona

- **Mercado Livre (sugestões):** a cada 2 horas consulta os mais vendidos de pesca pela API oficial, anota os preços e mostra as sugestões. Servem só para você escolher: a mensagem do grupo usa o link, o nome e o preço que você preenche a partir do painel de afiliado, nunca os dados da API. Precisa de `ML_APP_ID` e `ML_SECRET`, com a permissão funcional que libera mais vendidos.
- **Agente (Claude Code):** cole no painel vários produtos do Mercado Livre ou da Shopee, com preço e link. Ele separa, nomeia e escreve a chamada. Roda sem ferramentas, e link ou preço que não esteja no texto colado é recusado.
- **Shopee automática (opcional):** com a Open API, a cada 60 min consulta a API de afiliados com as `PALAVRAS`, já com o link de comissão.
- **Mercado Livre:** cole no painel o link feito no Gerador de links. Vale por 6 horas na fila e passa na frente das outras.
- **Filtro:** só pesca, com desconto, nota, vendas e comissão mínimos (`.env`).
- **Envio:** uma oferta por vez, das 8h às 21h, a cada 40 min, até 12 por dia. Não repete em 7 dias, a não ser que o preço caia 10%.
- **Foto:** a que a pessoa escolher vai com a mensagem na legenda. Fica no banco por 60 dias.
- **Enviar agora:** ignora pausa, horário e intervalo, mas respeita o limite do dia.
- **Cópia de segurança:** uma por dia em `dados/copias/`, guardando as 7 últimas.
- **"Confira no grupo":** a Wosch WA não confirmou o envio. O agente não reenvia sozinho, para não duplicar. No Histórico, "Resolver" marca como enviada ou devolve para a fila.
- **Falhas:** depois de uma falha espera o intervalo antes de tentar outra oferta; três seguidas pausam o envio com aviso. Número caído, chave recusada ou limite diário devolvem a oferta para a fila e tentam de novo em 5 min.
- **Previsão:** cada oferta da fila mostra a hora em que deve sair e avisa se o preço vence antes.
- **Conferência:** o que o agente lê de uma colagem aparece para você conferir. Nada entra na fila sozinho, e texto com endereço de site no nome, cupom ou frase é recusado.
- **Marcar:** escolhe a hora de uma oferta da fila. As outras deixam o intervalo antes dela livre. Precisa ser dentro da validade do preço e do horário de envio. Entre duas marcadas vale o intervalo mínimo, e a vaga delas no limite do dia fica guardada.
- **Conferir todas:** em "Venceram sem sair", abre as vencidas juntas. Só volta para a fila a que você marcar depois de conferir o preço.
- **Copiar:** copia a mensagem para colar no grupo à mão; "Já enviei" tira da fila.
- **Colar relatório:** o agente lê a tabela diária do painel de afiliado, só aceita dia e número que estejam no texto, e a pessoa confere antes de salvar.
- **Compartilhar (Android):** com o painel instalado, "Compartilhar" no aplicativo da loja abre a oferta já preenchida. Em qualquer aparelho, colar a mensagem inteira no campo do link faz o mesmo.
- **Modelo da mensagem:** em Ajustes, três formatos (Completa, Preço primeiro, Sem emoji), com a prévia de cada um. Link e `#publi` ficam em todos.
- **Histórico:** mostra 60 por vez, com procura por nome (ignora acento) e "Ver mais antigas".
- **Reiniciar:** o programa espera o envio em andamento terminar antes de sair.
- **No celular:** abra o painel no navegador e use "Adicionar à tela de início".

## Ligar de verdade

1. No painel da Wosch WA, crie uma chave com `instances:read`, `instances:write`, `groups:read` e `messages:send`.
2. No servidor, `npm run chaves` pergunta cada chave sem mostrar na tela. Depois, `pm2 restart divulgador-pesca`.
3. No painel, em WhatsApp: conecte um número só para isso, escolha o grupo e mande o teste. Comece por um grupo de teste.
4. Cadastre o grupo como mídia nos programas de afiliados.
5. Ligue o envio real na mesma tela. Sem isso, fica em simulação. Só liga depois de trocar a senha provisória.

O painel só enxerga os números criados nele, mesmo que a Wosch WA tenha outros. As vendas em Relatórios são da conta como vendedor; cliques e comissões de afiliado são anotados à mão, porque não achamos API pública para eles.

## Regras que moldaram o projeto

Termos do Mercado Livre (https://www.mercadolivre.com.br/ajuda/30228), lidos em 25/12/2026:

- 4.4(c): proíbe extração automatizada de dados do site. Por isso não há robô navegando no Mercado Livre.
- 3.1.1(d): não paga vendas com uso indevido de softwares, APIs ou robôs.
- 1.3: só paga divulgação em mídia informada antes ao Mercado Livre; aplicativos de mensagem contam como mídia.
- 1.8: proíbe editar ou modificar o link. Ele vai intacto.
- 5.1: exige identificar publicidade. Por isso o `#publi`.

A Wosch WA usa cliente não oficial do WhatsApp: o número pode ser banido.

### Antes de ligar a API de desenvolvedor do Mercado Livre

Termos (https://developers.mercadolivre.com.br/pt_br/termos-e-condicoes), lidos em 25/12/2026. O dono da conta foi avisado destes pontos e decidiu criar o aplicativo ("Wosch Radar de Pescaria") mesmo assim:

- 7.2 e 2(f): conteúdo da API não pode ser publicado fora do aplicativo nem divulgado a quem não é usuário do Mercado Livre. Por isso os dados da API ficam só no painel interno e não entram na mensagem do WhatsApp. Não mudar isso.
- 5.2: conteúdo do Mercado Livre não pode ser combinado com o de terceiros (o painel também mostra Shopee).
- 9: autoriza auditoria e testes de segurança nos sistemas do desenvolvedor.
- 2.2.3: pode haver tarifa acima do limite de chamadas.

## Testes

`npm run test:tela` abre o painel num Chrome sem janela e percorre todas as telas em 6 tamanhos (só nesta máquina, com dados falsos).

`npm test` usa servidores falsos da Shopee e da Wosch WA. As APIs reais da Shopee e do Mercado Livre ainda não foram testadas (faltam as chaves). No Mercado Livre, sem chave, só a descoberta de categoria foi conferida; `original_price` precisa ser confirmado. A documentação só lista `authorization_code` e `refresh_token`; por isso, com a conta conectada, a busca usa a autorização dela, e `client_credentials` é só tentativa.

## No servidor

Instalado em `/root/projects/divulgador-pesca` no servidor da Wosch, processo `divulgador-pesca` no PM2, em simulação. O endereço público abre o painel pelo nginx de `deploy/`.

Para publicar uma mudança: `npm run publicar`. Ele testa aqui e no servidor, guarda a versão anterior em `/root/divulgador-pesca.anterior` e volta sozinho se o painel não responder. A página de `apresentacao/` vai junto.

- `https://afiliado.woschsoftware.com`: página de `apresentacao/`
- `https://afiliado.woschsoftware.com/painel/`: painel, com login
- `/retorno`: volta da conexão com o Mercado Livre

Cópias do banco: uma por dia em `dados/copias`, guardadas por 7 dias. No servidor, `npm run restaurar` lista e `npm run restaurar -- 2026-12-25` volta uma; o banco atual fica guardado ao lado.

Definir ou trocar o acesso: `npm run acesso -- email@exemplo.com` (pede a senha). Sem acesso definido, o painel fica trancado. Fechar o painel: apague `/etc/nginx/snippets/afiliado-painel.ativo.conf` e recarregue o nginx.
