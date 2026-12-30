import { DatabaseSync } from 'node:sqlite';
import { mkdirSync, chmodSync } from 'node:fs';
import { dirname } from 'node:path';
import { semAcento } from './ofertas.js';

export function abrirBanco(caminho) {
  if (caminho !== ':memory:') mkdirSync(dirname(caminho), { recursive: true });
  const db = new DatabaseSync(caminho);
  if (caminho !== ':memory:') chmodSync(caminho, 0o600);
  db.function('simples', { deterministic: true }, semAcento); // procura sem ligar para acento
  db.exec(`
    PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000;
    CREATE TABLE IF NOT EXISTS ofertas (
      id INTEGER PRIMARY KEY, loja TEXT NOT NULL, item TEXT NOT NULL, nome TEXT NOT NULL, link TEXT NOT NULL,
      imagem TEXT, preco REAL NOT NULL, preco_max REAL, preco_antes REAL, desconto REAL, cupom TEXT,
      nota REAL, vendas INTEGER, comissao REAL, pontos REAL NOT NULL DEFAULT 0,
      -- na_fila, enviando, enviada, simulada, falhou, verificar, descartada, expirada
      status TEXT NOT NULL DEFAULT 'na_fila',
      criada INTEGER NOT NULL, vista INTEGER NOT NULL, enviada INTEGER, texto TEXT, retorno TEXT, chamada TEXT
    );
    CREATE INDEX IF NOT EXISTS ofertas_status ON ofertas(status, pontos);
    CREATE INDEX IF NOT EXISTS ofertas_item ON ofertas(loja, item);
    CREATE TABLE IF NOT EXISTS precos (loja TEXT, item TEXT, dia TEXT, preco REAL, PRIMARY KEY (loja, item, dia));
    CREATE TABLE IF NOT EXISTS numeros (instancia INTEGER PRIMARY KEY, nome TEXT NOT NULL, criado INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS sessoes (hash TEXT PRIMARY KEY, vence INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS resultados (dia TEXT, loja TEXT, cliques INTEGER, pedidos INTEGER, comissao REAL, PRIMARY KEY (dia, loja));
    CREATE TABLE IF NOT EXISTS fotos (loja TEXT, item TEXT, jpeg BLOB NOT NULL, criada INTEGER NOT NULL, PRIMARY KEY (loja, item));
    CREATE TABLE IF NOT EXISTS estado (chave TEXT PRIMARY KEY, valor TEXT);
  `);
  const tem = new Set(
    db
      .prepare('PRAGMA table_info(ofertas)')
      .all()
      .map(c => c.name),
  );
  // segura: não sai sozinha até essa hora. agenda: hora que a pessoa marcou (0 = nenhuma).
  for (const c of ['segura', 'agenda'])
    if (!tem.has(c)) db.exec(`ALTER TABLE ofertas ADD COLUMN ${c} INTEGER NOT NULL DEFAULT 0`);
  // auto: o link dela já foi lido pelo servidor, então o preço se confere sozinho.
  if (!tem.has('auto')) db.exec('ALTER TABLE ofertas ADD COLUMN auto INTEGER NOT NULL DEFAULT 0');
  // Caiu no meio de um envio: não dá para saber se chegou. Nunca reenvia sozinho.
  db.exec(
    `UPDATE ofertas SET status='verificar', retorno='o agente parou durante o envio; confira no grupo' WHERE status='enviando'`,
  );
  return db;
}
