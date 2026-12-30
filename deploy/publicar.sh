#!/bin/sh
# Publica o painel: testa aqui e no servidor, guarda a versão anterior e volta sozinho se o painel não responder.
# Não mexe em .env nem em dados/.
set -eu
cd "$(dirname "$0")/.."
ALVO=${ALVO:-root@76.13.172.186}

npm test >/tmp/radar-teste.txt 2>&1 &
UM=$!
npm run -s test:tela >/tmp/radar-tela.txt 2>&1 &
DOIS=$!
wait $UM || { grep -E '^not ok|error:' /tmp/radar-teste.txt; echo 'Testes falharam. Nada foi publicado.'; kill $DOIS 2>/dev/null; exit 1; }
wait $DOIS || { tail -20 /tmp/radar-tela.txt; echo 'Teste das telas falhou. Nada foi publicado.'; exit 1; }

rsync -az --delete --exclude .env --exclude dados --exclude node_modules --exclude .DS_Store ./ "$ALVO:/root/divulgador-pesca.novo/"
ssh "$ALVO" sh -s <<'S'
set -eu
VIVO=/root/projects/divulgador-pesca NOVO=/root/divulgador-pesca.novo ANTES=/root/divulgador-pesca.anterior
responde() {
  for i in 1 2 3 4 5 6 7 8 9 10; do
    sleep 1
    [ "$(curl -s -m 3 -o /dev/null -w '%{http_code}' http://127.0.0.1:8095/)" = 200 ] && return 0
  done
  return 1
}
copia() { rsync -a --exclude .env --exclude dados --exclude node_modules "$1/" "$2/"; }

chown -R root:root "$NOVO"
cd "$NOVO"
npm test >/tmp/radar-teste.txt 2>&1 || { grep -E '^not ok|error:' /tmp/radar-teste.txt; echo 'Testes falharam no servidor. O painel continua na versão atual.'; exit 1; }
# o painel termina o envio em andamento antes de sair (até 110 s)
copia "$VIVO" "$ANTES"
copia "$NOVO" "$VIVO"
pm2 restart divulgador-pesca --kill-timeout 110000 >/dev/null
if responde; then
  rsync -r --chown=root:root --chmod=D755,F644 --exclude 'logo.*' "$VIVO/apresentacao/" /var/www/afiliado.woschsoftware.com/
  echo 'Publicado e respondendo.'
else
  copia "$ANTES" "$VIVO"
  pm2 restart divulgador-pesca --kill-timeout 110000 >/dev/null
  responde && echo 'A versão nova não respondeu. Voltei para a anterior.' || echo 'ATENÇÃO: o painel não responde nem na versão anterior.'
  exit 1
fi
S
