// Uso: npm run chaves   (pergunta cada chave sem mostrar na tela e guarda no .env; Enter mantém a atual)
import { readFileSync, writeFileSync, renameSync, existsSync } from 'node:fs';
const CHAVES = [
  ['WOSCH_API_KEY', 'Chave da Wosch WA'],
  ['ML_SECRET', 'Chave secreta do aplicativo do Mercado Livre'],
  ['SHOPEE_APP_ID', 'AppID da Shopee Open API'],
  ['SHOPEE_SECRET', 'Senha da Shopee Open API'],
];
if (!process.stdin.isTTY) {
  console.error('Rode em um terminal (ssh -t).');
  process.exit(1);
}
const abrir = () => (existsSync('.env') ? readFileSync('.env', 'utf8') : '');
const ler = t =>
  new Promise(ok => {
    let s = '';
    process.stdout.write(t);
    process.stdin.setRawMode(true);
    process.stdin.resume();
    const f = p => {
      for (const c of p.toString()) {
        if (c === '\u0003') {
          process.stdin.setRawMode(false);
          console.log('\nCancelado, nada mudou.');
          process.exit(1);
        }
        if (c === '\r' || c === '\n') {
          process.stdin.off('data', f);
          process.stdin.setRawMode(false);
          process.stdout.write('\n');
          return ok(s.trim());
        }
        s = c === '\u007f' ? s.slice(0, -1) : s + c;
      }
    };
    process.stdin.on('data', f);
  });
console.log('Cole cada chave e aperte Enter. Nada aparece na tela. Enter vazio mantém como está.\n');
const novas = [];
for (const [k, nome] of CHAVES) {
  const re = new RegExp(`^${k}=(.*)$`, 'm'),
    tem = !!re.exec(abrir())?.[1],
    v = await ler(`${nome} [${tem ? 'já tem' : 'vazia'}]: `);
  if (!v) continue;
  if (!/^[\w.:+/=-]{4,300}$/.test(v)) {
    console.log('  Isso não parece uma chave. Mantive como estava.');
    continue;
  }
  novas.push([k, re, v]);
}
// lê o arquivo só agora: ele pode ter mudado enquanto a pergunta estava aberta
if (novas.length) {
  let env = abrir();
  for (const [k, re, v] of novas)
    env = re.test(env) ? env.replace(re, () => `${k}=${v}`) : `${env.replace(/\n*$/, '\n')}${k}=${v}\n`;
  writeFileSync('.env.novo', env, { mode: 0o600 });
  renameSync('.env.novo', '.env');
}
console.log(novas.length ? `\n${novas.length} salva(s). Agora: pm2 restart divulgador-pesca` : '\nNada mudou.');
process.exit(0);
