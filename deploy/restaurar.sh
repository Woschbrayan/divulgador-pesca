#!/bin/sh
# No servidor: volta o banco para uma cópia diária. Sem data, só lista as cópias.
# O banco atual não é apagado: fica guardado ao lado, com a hora no nome.
set -eu
cd "$(dirname "$0")/../dados"
if [ -z "${1:-}" ]; then
  echo 'Cópias disponíveis:'
  ls copias | sed -n 's/^divulgador-\(.*\)\.db$/  \1/p'
  echo 'Para voltar uma: npm run restaurar -- AAAA-MM-DD'
  exit 0
fi
COPIA="copias/divulgador-$1.db"
[ -f "$COPIA" ] || { echo "Não há cópia de $1."; exit 1; }
node --no-warnings -e '
  const { DatabaseSync } = require("node:sqlite");
  const r = new DatabaseSync(process.argv[1], { readOnly: true }).prepare("PRAGMA integrity_check").get();
  if (r.integrity_check !== "ok") process.exit(1);
' "$COPIA" 2>/dev/null || { echo 'Essa cópia está danificada. Nada foi mudado.'; exit 1; }

GUARDA="antes-de-restaurar-$(date +%Y%m%d-%H%M%S)"
pm2 stop divulgador-pesca --kill-timeout 110000 >/dev/null
# volta a ligar aconteça o que acontecer
trap 'pm2 start divulgador-pesca >/dev/null' EXIT
mkdir -m 700 "$GUARDA"
for f in divulgador.db divulgador.db-wal divulgador.db-shm; do [ ! -f "$f" ] || mv "$f" "$GUARDA/"; done
cp "$COPIA" divulgador.db
chmod 600 divulgador.db
echo "Banco de $1 no lugar. O anterior está em dados/$GUARDA."
