// Uso: npm run acesso -- email@exemplo.com   (a senha é lida da entrada, nunca do comando)
import { carregarConfig } from './config.js';
import { abrirBanco } from './db.js';
import { Acesso } from './acesso.js';
if (process.stdin.isTTY) {
  process.stdout.write('Senha (não aparece): ');
  process.stdin.setRawMode(true);
}
let s = '';
for await (const p of process.stdin) {
  for (const c of p.toString()) {
    if (c === '\u0003') process.exit(1);
    if (c === '\r' || c === '\n') {
      s += '\n';
      break;
    }
    s = c === '\u007f' ? s.slice(0, -1) : s + c;
  }
  if (s.endsWith('\n')) break;
}
if (process.stdin.isTTY) process.stdin.setRawMode(false);
new Acesso(abrirBanco(carregarConfig().banco)).definir(process.argv[2], s.trimEnd());
console.log('\nAcesso salvo. Sessões antigas foram encerradas.');
process.exit(0);
