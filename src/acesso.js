// Entrada por e-mail e senha. A senha fica só como hash (scrypt) no banco; a sessão, só como hash do cookie.
import { scrypt, scryptSync, randomBytes, timingSafeEqual, createHash } from 'node:crypto';
import { promisify } from 'node:util';

const MIN = 60_000,
  SESSAO = 7 * 86_400_000;
const h = s => createHash('sha256').update(s).digest('hex');
const deriva = promisify(scrypt); // fora da linha principal: conferir senha não trava o painel
const COMUNS =
  /^(senha|password|qwerty|admin|teste|mudar|brasil|pesca|pescaria|pescador|peixe|tucunare|molinete|vara|isca|anzol|wosch|radar|afiliado|mercadolivre|shopee|amor|deus|jesus|abc|abcd|abcdef|asdf)*$/;
const SEQUENCIAS = [
  '01234567890123456789',
  'abcdefghijklmnopqrstuvwxyz',
  'qwertyuiopasdfghjklzxcvbnm',
  '1q2w3e4r5t6y7u8i9o0p',
].flatMap(s => [s, [...s].reverse().join('')]);
// curta, só palavra comum com número grudado, sequência ou quase tudo repetido
export const fraca = (s, email = '') => {
  const l = s.toLowerCase(),
    nome = email.split('@')[0];
  return (
    (nome.length > 3 && l.includes(nome)) ||
    s.length < 10 ||
    new Set(l).size < 5 ||
    [l, l.replace(/[^a-z]/g, '')].some(x => x.length >= 6 && SEQUENCIAS.some(s => s.includes(x))) ||
    COMUNS.test(l.replace(/[\d\W_]+/g, ''))
  );
};

const grupos = ip => {
  const [a, b = ''] = ip.split('::'),
    ini = a.split(':').filter(Boolean),
    fim = b.split(':').filter(Boolean);
  return [...ini, ...Array(Math.max(0, 8 - ini.length - fim.length)).fill('0'), ...fim];
};
const rede = ip => 'v48:' + ip.slice(3).split(':').slice(0, 3).join(':');

export class Acesso {
  constructor(db, agora = Date.now) {
    this.db = db;
    this.agora = agora;
    this.falhas = new Map();
    this.fila = Promise.resolve();
    this.esperando = 0;
  }
  get dados() {
    const v = this.db.prepare("SELECT valor FROM estado WHERE chave='acesso'").get()?.valor;
    return v ? JSON.parse(v) : null;
  }

  definir(email, senha) {
    email = String(email || '')
      .trim()
      .toLowerCase();
    senha = String(senha || '');
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error('Informe um e-mail válido.');
    if (senha.length < 6) throw new Error('A senha precisa ter pelo menos 6 caracteres.');
    const sal = randomBytes(16).toString('hex');
    this.db
      .prepare("INSERT INTO estado VALUES ('acesso',?) ON CONFLICT(chave) DO UPDATE SET valor=excluded.valor")
      .run(JSON.stringify({ email, sal, hash: scryptSync(senha, sal, 32).toString('hex'), fraca: fraca(senha, email) }));
    this.db.exec('DELETE FROM sessoes');
  }

  // Erros por endereço e no total: segura quem tenta adivinhar, mesmo trocando de endereço.
  bloqueado(ip) {
    const t = this.agora(),
      vale = k => {
        const l = (this.falhas.get(k) || []).filter(x => x > t - 15 * MIN);
        l.length ? this.falhas.set(k, l) : this.falhas.delete(k);
        return l.length;
      };
    for (const k of [...this.falhas.keys()]) vale(k);
    // muita gente errando ao mesmo tempo: com senha forte só fica mais lento, para ninguém trancar o dono do lado de fora
    this.sobAtaque = vale('*') >= 30;
    return vale(ip) >= 5 || (ip.startsWith('v6:') && vale(rede(ip)) >= 20) || (this.sobAtaque && !!this.dados?.fraca);
  }

  async confere(email, senha) {
    if (typeof email !== 'string' || typeof senha !== 'string') return false;
    const d = this.dados,
      calc = await deriva(senha, d?.sal || 'x', 32);
    return !!d && timingSafeEqual(calc, Buffer.from(d.hash, 'hex')) && email.trim().toLowerCase() === d.email;
  }

  // Uma conferência por vez. Com muita gente na espera, recusa na hora em vez de acumular.
  async emFila(f, semLimite) {
    if (this.esperando >= 20 && !semLimite)
      throw Object.assign(new Error('Muitas tentativas agora. Espere um instante.'), { status: 429 });
    this.esperando++;
    const minha = this.fila.then(f);
    this.fila = minha.catch(() => {});
    try {
      return await minha;
    } finally {
      this.esperando--;
    }
  }

  // Confere a senha contando os erros de quem tenta.
  tentar(email, senha, ip) {
    return this.emFila(async () => {
      if (this.bloqueado(ip)) throw Object.assign(new Error('Muitas tentativas. Espere 15 minutos.'), { status: 429 });
      if (await this.confere(email, senha)) return this.falhas.delete(ip);
      for (const k of [ip, '*', ...(ip.startsWith('v6:') ? [rede(ip)] : [])])
        this.falhas.set(k, [...(this.falhas.get(k) || []), this.agora()]);
      throw Object.assign(new Error('E-mail ou senha incorretos.'), { status: 401 });
    });
  }

  // Quem já entrou e quer trocar a senha. Tem conta própria: ataque na tela de entrada não atrapalha o dono.
  trocar(atual, nova) {
    return this.emFila(async () => {
      if (await this.confere(this.dados?.email, atual)) {
        this.errosTroca = 0;
        if (fraca(String(nova || ''), this.dados?.email))
          throw new Error('Use pelo menos 10 caracteres, sem o nome do seu e-mail e sem ser só uma palavra comum com números.');
        return this.definir(this.dados.email, nova);
      }
      this.errosTroca = (this.errosTroca || 0) + 1;
      if (this.errosTroca < 5) throw new Error('A senha atual não confere.');
      this.errosTroca = 0;
      this.db.exec('DELETE FROM sessoes'); // insistiu demais: pode não ser o dono
      throw new Error('A senha atual não confere. Entre de novo.');
    }, true);
  }

  async entrar(email, senha, ip) {
    ip = String(ip);
    if (ip.includes(':') && !ip.includes('.')) ip = 'v6:' + grupos(ip).slice(0, 4).join(':'); // IPv6: conta a rede toda
    await this.tentar(email, senha, ip);
    const token = randomBytes(32).toString('base64url');
    this.db.prepare('DELETE FROM sessoes WHERE vence<?').run(this.agora());
    this.db.prepare('INSERT INTO sessoes VALUES (?,?)').run(h(token), this.agora() + SESSAO);
    return { token, segundos: SESSAO / 1000 };
  }
  valida(token) {
    return !!token && !!this.db.prepare('SELECT 1 FROM sessoes WHERE hash=? AND vence>?').get(h(token), this.agora());
  }
  prolonga(token) {
    if (!this.valida(token)) return 0;
    this.db.prepare('UPDATE sessoes SET vence=? WHERE hash=?').run(this.agora() + SESSAO, h(token));
    return SESSAO / 1000;
  }
  sair(token) {
    if (token) this.db.prepare('DELETE FROM sessoes WHERE hash=?').run(h(token));
  }
}
