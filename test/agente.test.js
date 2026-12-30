import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { execFileSync, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { carregarConfig } from '../src/config.js';
import { abrirBanco } from '../src/db.js';
import { Agente } from '../src/agente.js';
import { assinar } from '../src/shopee.js';
import { validarManual, ehPesca, montarTexto, lerNumero, hora } from '../src/ofertas.js';
import { Acesso, fraca } from '../src/acesso.js';
import { criarPainel } from '../src/painel.js';
import { lerColado, escreverFrase, lerRelatorio } from '../src/claude.js';

const T0 = Date.parse('2026-12-28T13:00:00Z'); // 10h em São Paulo
const falso = async (t, fn) => {
  const s = http.createServer(async (q, r) => {
    let b = '';
    for await (const p of q) b += p;
    const [st, j] = await fn(q, b);
    r.writeHead(st, { 'Content-Type': 'application/json' });
    r.end(JSON.stringify(j));
  });
  await new Promise(k => s.listen(0, '127.0.0.1', k));
  t.after(() => s.close());
  return `http://127.0.0.1:${s.address().port}`;
};
const no = x => ({
  itemId: 1,
  productName: 'Molinete de Pesca 4000',
  offerLink: 'https://s.shopee.com.br/abc',
  imageUrl: 'https://img/1.jpg',
  priceMin: '54.99',
  priceMax: '54.99',
  priceDiscountRate: 45,
  sales: 900,
  ratingStar: '4.8',
  commissionRate: '0.1',
  ...x,
});
const real = (url, x = {}) =>
  carregarConfig({ SIMULACAO: 'false', WOSCH_URL: url, WOSCH_API_KEY: 'k', WOSCH_INSTANCIA: '3', GRUPO_JID: '1203@g.us', ...x });
const ml = (x = {}) =>
  validarManual({
    link: 'https://mercadolivre.com/sec/1AbC',
    nome: 'Vara Telescópica',
    preco: '29,99',
    preco_antes: '39,99',
    ...x,
  });

test('Shopee: assina, filtra, tira duplicada e simula sem chamar a Wosch WA', async t => {
  let wosch = 0;
  const w = await falso(t, () => {
    wosch++;
    return [200, {}];
  });
  const s = await falso(t, (q, b) => {
    const [, ts, sig] = q.headers.authorization.match(/^SHA256 Credential=app, Timestamp=(\d+), Signature=(\w+)$/);
    assert.equal(sig, assinar('app', ts, b, 'seg'));
    return [
      200,
      {
        data: {
          productOfferV2: {
            nodes: [
              no(),
              no({ itemId: 2, ratingStar: '3.9' }),
              no({ itemId: 3, productName: 'Jogo de Pescaria Infantil' }),
              no({ itemId: 4, priceDiscountRate: 5 }),
            ],
          },
        },
      },
    ];
  });
  const cfg = carregarConfig({
    SHOPEE_URL: s,
    SHOPEE_APP_ID: 'app',
    SHOPEE_SECRET: 'seg',
    PALAVRAS: 'molinete,vara',
    WOSCH_URL: w,
  });
  const db = abrirBanco(':memory:'),
    a = new Agente(cfg, db, () => T0);
  await a.buscar();
  assert.equal(db.prepare('SELECT count(*) n FROM ofertas').get().n, 1);
  assert.equal(await a.enviarProxima(), 'simulada');
  assert.equal(wosch, 0);
  assert.match(
    db.prepare('SELECT texto FROM ofertas').get().texto,
    /R\$ 54,99.*45% OFF[\s\S]*s\.shopee\.com\.br\/abc[\s\S]*#publi/,
  );
});

test('envio real: contrato da Wosch WA, intervalo, limite, horário e não repetição', async t => {
  const rec = [];
  const u = await falso(t, (q, b) => {
    rec.push([q.url, q.headers['x-api-key'], JSON.parse(b)]);
    return [200, { message_id: 'X' }];
  });
  let agora = T0;
  const db = abrirBanco(':memory:'),
    a = new Agente(real(u, { MAX_POR_DIA: '2' }), db, () => agora);
  a.guardar(ml());
  a.guardar(ml({ link: 'https://mercadolivre.com/sec/2' }));
  a.guardar(ml({ link: 'https://meli.la/3' }));
  assert.equal(await a.enviarProxima(), 'enviada');
  assert.deepEqual(rec[0].slice(0, 2), ['/api/v1/instances/3/messages/text', 'k']);
  assert.equal(rec[0][2].to, '1203@g.us');
  assert.ok(rec[0][2].text.includes('https://mercadolivre.com/sec/1AbC'));
  assert.equal(await a.enviarProxima(), null);
  assert.equal(a.guardar(ml()), false);
  assert.equal(a.guardar(ml({ preco: '20,00' })), true);
  agora += 41 * 60_000;
  assert.equal(await a.enviarProxima(), 'enviada');
  agora += 41 * 60_000;
  assert.match(a.impedimento(), /limite/);
  agora = Date.parse('2026-12-29T03:00:00Z');
  assert.match(a.impedimento(), /horário/);
  assert.equal(rec.length, 2);
});

test('número desconectado volta para a fila; resposta incerta não reenvia', async t => {
  let st = 409;
  const u = await falso(t, () => [st, { job_id: 9, error: { message: 'x' } }]);
  let agora = T0;
  const db = abrirBanco(':memory:'),
    a = new Agente(real(u), db, () => agora);
  a.guardar(ml());
  assert.equal(await a.enviarProxima(), 'desconectada');
  assert.equal(db.prepare('SELECT status FROM ofertas').get().status, 'na_fila');
  st = 202;
  assert.equal(await a.enviarProxima(), null);
  agora += 5 * 60_000 + 1;
  assert.equal(await a.enviarProxima(), 'verificar');
  agora += 3_600_000;
  assert.equal(await a.enviarProxima(), null);
});

test('preço velho expira e pausa segura o envio', async () => {
  let agora = T0;
  const db = abrirBanco(':memory:'),
    a = new Agente(carregarConfig({}), db, () => agora);
  a.guardar(ml());
  a.estado('pausado', 1);
  assert.equal(await a.enviarProxima(), null);
  a.estado('pausado', 0);
  agora += 7 * 3_600_000;
  assert.equal(await a.enviarProxima(), null);
  assert.equal(db.prepare('SELECT status FROM ofertas').get().status, 'expirada');
});

test('validações', () => {
  assert.throws(() => ml({ link: 'https://evil.com/mercadolivre.com' }), /Mercado Livre/);
  assert.throws(() => ml({ link: 'https://www.mercadolivre.com.br/vara/p/MLB1' }), /sem comissão/);
  assert.equal(ml({ preco: '1.299,90', preco_antes: '' }).preco, 1299.9);
  assert.equal(ml({ preco: '29.99' }).preco, 29.99);
  assert.ok(ehPesca('Kit Anzóis e Iscas'));
  assert.ok(!ehPesca('Panela de arroz'));
  assert.throws(
    () => carregarConfig({ SIMULACAO: 'false', WOSCH_API_KEY: 'k', WOSCH_INSTANCIA: '1', GRUPO_JID: '5541999999999' }),
    /grupo/,
  );
  assert.throws(() => carregarConfig({ HOST: '0.0.0.0' }), /só escuta/);
});

const abrir = async (t, env = {}, agora) => {
  const cfg = carregarConfig(env),
    db = abrirBanco(':memory:'),
    a = new Agente(cfg, db, agora),
    s = criarPainel(cfg, db, a);
  await new Promise(k => s.listen(0, '127.0.0.1', k));
  t.after(() => s.close());
  const u = `http://127.0.0.1:${s.address().port}`;
  let cookie = '';
  const p = async (rota, corpo, h = {}, method = 'GET') => {
    const r = await fetch(u + rota, {
      redirect: 'manual',
      ...(corpo === undefined ? { method } : { method: 'POST', body: JSON.stringify(corpo) }),
      headers: { 'Content-Type': 'application/json', cookie, ...h },
    });
    const c = r.headers.get('set-cookie');
    if (c) cookie = c.split(';')[0];
    return {
      status: r.status,
      h: r.headers,
      j: r.headers.get('content-type')?.includes('json') ? await r.json() : await r.text(),
    };
  };
  return {
    cfg,
    db,
    a,
    p,
    sair: () => {
      cookie = '';
    },
  };
};

test('painel: trancado sem acesso, login, tentativas, troca de senha e saída', async t => {
  let agora = T0;
  const { db, p, sair } = await abrir(t, {}, () => agora);
  assert.equal((await p('/api/estado')).status, 401);
  assert.notEqual((await p('/api/entrar', { email: 'a@b.com', senha: '' })).status, 200);
  new Acesso(db, () => agora).definir('a@b.com', 'abc123');
  assert.doesNotMatch(JSON.stringify(db.prepare('SELECT * FROM estado').all()), /abc123/);
  assert.match((await p('/')).j, /Entre no seu painel/);
  const ok = await p('/api/entrar', { email: 'A@b.com', senha: 'abc123' }, { 'x-forwarded-proto': 'https' });
  assert.equal(ok.status, 200);
  assert.match(ok.h.get('set-cookie'), /HttpOnly; SameSite=Lax.*Secure/);
  assert.equal((await p('/api/estado')).j.senhaFraca, true);
  assert.equal((await p('/api/ofertas', {}, { 'Content-Type': 'text/plain' })).status, 415);
  assert.equal((await p('/api/ofertas', { link: 'https://meli.la/9', nome: 'Carretilha', preco: '149,90' })).status, 201);
  assert.equal((await p('/api/estado')).j.fila.length, 1);
  assert.equal((await p('/api/senha', { atual: 'abc123', nova: '1234567890' })).status, 422);
  assert.equal((await p('/api/senha', { atual: 'abc123', nova: 'molinete azul 77' })).status, 200);
  assert.equal((await p('/api/estado')).status, 401);
  sair();
  for (let i = 0; i < 5; i++) await p('/api/entrar', { email: 'a@b.com', senha: 'errada' });
  assert.equal((await p('/api/entrar', { email: 'a@b.com', senha: 'molinete azul 77' })).status, 429);
  agora += 16 * 60_000;
  assert.equal((await p('/api/entrar', { email: 'a@b.com', senha: 'molinete azul 77' })).status, 200);
  await p('/api/sair', {});
  assert.equal((await p('/api/estado')).status, 401);
});

test('números: só mexe nos do painel, escolhe grupo, testa e liga o envio real', async t => {
  const env = [];
  let st = 'qr';
  const w = await falso(t, (q, b) => {
    const p = q.url.replace('/api/v1', '').split('?')[0];
    assert.equal(q.headers['x-api-key'], 'k');
    if (p === '/instances')
      return q.method === 'POST'
        ? [201, { id: 7, status: 'logged_out' }]
        : [
            200,
            {
              data: [
                { id: 1, status: 'connected', phone: '55999' },
                { id: 7, status: st, phone: '55111', groups: 2, sent_today: 0 },
              ],
            },
          ];
    if (p === '/instances/7/connect') return [200, { status: 'qr', qr_png_base64: 'AAA' }];
    if (p === '/instances/7/groups') return [200, { data: [{ jid: '12@g.us', name: 'Grupo teste', participants: 3 }] }];
    if (p === '/instances/7/messages/text') {
      env.push(JSON.parse(b));
      return [200, { message_id: 'X' }];
    }
    return [404, { error: { message: 'não' } }];
  });
  const { a, p } = await abrir(t, { PAINEL_ABERTO: 'true', WOSCH_URL: w, WOSCH_API_KEY: 'k' }, () => T0);
  assert.equal((await p('/api/modo', { real: true })).status, 422); // sem grupo não liga
  const { instancia } = (await p('/api/numeros/criar', { nome: 'Pesca' })).j;
  assert.equal(instancia, 7);
  assert.equal((await p('/api/numeros/conectar', { instancia })).j.qr, 'AAA');
  for (const r of ['conectar', 'desconectar', 'remover', 'grupos'])
    assert.equal((await p('/api/numeros/' + r, { instancia: 1 })).status, 404);
  st = 'connected';
  assert.deepEqual(
    (await p('/api/numeros', {})).j.numeros.map(n => [n.instancia, n.status]),
    [[7, 'connected']],
  );
  assert.equal((await p('/api/destino', { instancia, grupo: '99@g.us' })).status, 422);
  assert.equal((await p('/api/destino', { instancia, grupo: '12@g.us' })).status, 200);
  a.guardar(ml());
  assert.equal(await a.enviarProxima(), 'simulada');
  assert.equal(env.length, 0);
  assert.equal((await p('/api/teste', {})).status, 200);
  assert.equal(env.length, 1);
  assert.equal((await p('/api/modo', { real: true })).status, 200);
  assert.equal((await p('/api/estado')).j.simulacao, false);
  a.db.prepare('DELETE FROM ofertas').run();
  a.guardar(ml());
  assert.equal(await a.enviarProxima(), 'enviada');
  assert.equal(env[1].to, '12@g.us');
});

test('ajustes e relatório: validam, valem na hora e somam', async t => {
  const { p, a } = await abrir(t, { PAINEL_ABERTO: 'true' }, () => T0),
    bom = { palavras: 'molinete, vara', intervaloMin: 60, maxPorDia: 5, horaInicio: 9, horaFim: 18 };
  assert.equal((await p('/api/ajustes', { ...bom, intervaloMin: 1 })).status, 422);
  assert.equal((await p('/api/ajustes', bom)).status, 200);
  assert.deepEqual(a.ajustes.palavras, ['molinete', 'vara']);
  assert.equal(a.ajustes.horaFim, 18);
  assert.equal(
    (await p('/api/resultados', { dia: '2026-12-27', loja: 'mercadolivre', cliques: 10, pedidos: 2, comissao: '1.234,56' }))
      .status,
    200,
  );
  assert.notEqual((await p('/api/resultados', { dia: '2026-12-27', loja: 'x', cliques: 1 })).status, 200);
  const r = (await p('/api/relatorio', { dias: 7 })).j;
  assert.deepEqual([r.porDia.length, r.cliques, r.pedidos, r.comissao], [7, 10, 2, 1234.56]);
});

test('conta do Mercado Livre: PKCE, retorno de uso único, renovação e vendas sem comprador', async t => {
  let agora = T0,
    cod,
    trocas = 0;
  const u = await falso(t, (q, b) => {
    const p = q.url.split('?')[0],
      f = new URLSearchParams(b);
    if (p === '/oauth/token') {
      trocas++;
      if (f.get('grant_type') === 'authorization_code')
        assert.equal(createHash('sha256').update(f.get('code_verifier')).digest('base64url'), cod);
      else assert.equal(f.get('refresh_token'), 'R');
      return [200, { access_token: 'T', refresh_token: 'R', expires_in: 21600, user_id: 5 }];
    }
    if (p === '/users/me') return [200, { id: 5, nickname: 'LOJA' }];
    if (p === '/orders/search') {
      assert.equal(new URL(q.url, 'http://x').searchParams.get('seller'), '5');
      return [
        200,
        {
          paging: { total: 2 },
          results: [
            {
              date_created: '2026-12-27T10:00:00-03:00',
              status: 'paid',
              total_amount: 80,
              buyer: { nickname: 'FULANO' },
              order_items: [{ item: { title: 'Vara' }, quantity: 2 }],
            },
            { date_created: '2026-12-27T10:00:00-03:00', status: 'cancelled', total_amount: 50 },
          ],
        },
      ];
    }
    return [404, {}];
  });
  const { p } = await abrir(t, { PAINEL_ABERTO: 'true', ML_URL: u, ML_APP_ID: '1', ML_SECRET: 's' }, () => agora);
  const url = new URL((await p('/api/ml/conectar', {})).j.url),
    s = url.searchParams.get('state');
  cod = url.searchParams.get('code_challenge');
  assert.match((await p(`/retorno?code=c&state=${s}`)).h.get('location'), /conta=ok/);
  assert.match((await p(`/retorno?code=c&state=${s}`)).h.get('location'), /conta=erro/);
  agora += 7 * 3_600_000;
  const [v] = await Promise.all([p('/api/ml/vendas', { dias: 7 }), p('/api/ml/vendas', { dias: 7 })]);
  assert.equal(trocas, 2);
  assert.deepEqual([v.j.pagas, v.j.valor, v.j.lista[0].produto], [1, 80, 'Vara']);
  assert.doesNotMatch(JSON.stringify(v.j), /FULANO/);
  assert.doesNotMatch(JSON.stringify((await p('/api/estado')).j), /"(acesso|renova)"/);
});

test('agente: aceita só link e preço que estão no texto colado', async () => {
  const colado =
    'Molinete Joyfox\nR$\n78\nR$\n49\n,\n92\nhttps://meli.la/ab1\nCarretilha\nR$ 1.299,90\nhttps://s.shopee.com.br/xy';
  const resp = {
    ofertas: [
      {
        link: 'https://meli.la/ab1',
        nome: 'Molinete Joyfox',
        preco: 49.92,
        preco_antes: 78,
        cupom: 'FALSO10',
        chamada: 'Bom para pesqueiro',
      },
      { link: 'https://s.shopee.com.br/xy', nome: 'Carretilha', preco: 1299.9, preco_antes: 1999, chamada: '90% melhor' },
      { link: 'https://meli.la/inventado', nome: 'X', preco: 49.92 },
      { link: 'https://meli.la/ab1', nome: 'Y', preco: 9.92 },
    ],
  };
  const { boas, recusadas } = await lerColado({}, colado, async () => 'ok ' + JSON.stringify(resp));
  assert.deepEqual(
    boas.map(o => [o.loja, o.preco, o.preco_antes, o.cupom, o.chamada]),
    [
      ['mercadolivre', 49.92, 78, null, 'Bom para pesqueiro'],
      ['shopee', 1299.9, null, null, null],
    ],
  );
  assert.equal(recusadas.length, 2);
  const pulou = await lerColado({}, 'Vara R$ 10 https://meli.la/v\nFone Bluetooth R$ 50 https://meli.la/f', async () =>
    JSON.stringify({ ofertas: [{ link: 'https://meli.la/v', nome: 'Vara de pesca', preco: 10 }] }),
  );
  assert.deepEqual(
    pulou.recusadas.map(x => x.nome),
    ['Fone Bluetooth'],
  );
  assert.throws(() => ml({ link: 'https://shopee.com.br/produto-i.1.2' }), /sem comissão/);
});

const fakeML = (t, st = {}) =>
  falso(t, (q, b) => {
    const p = q.url.split('?')[0];
    st.n = (st.n || 0) + 1;
    if (p === '/oauth/token') {
      assert.match(b, /grant_type=client_credentials/);
      return [200, { access_token: 'T', expires_in: 21600 }];
    }
    assert.equal(q.headers.authorization, 'Bearer T');
    if (p.includes('domain_discovery')) return [200, [{ category_id: 'MLB3896' }]];
    if (p.startsWith('/highlights'))
      return st.nega
        ? [403, {}]
        : [
            200,
            {
              content: [
                { id: 'MLB10', type: 'PRODUCT' },
                { id: 'MLB11', type: 'ITEM' },
                { id: 'MLB12', type: 'PRODUCT' },
              ],
            },
          ];
    if (p === '/products/MLB10') return [200, { name: 'Molinete Joyfox 4000' }];
    if (p === '/products/MLB12') return [200, { name: 'Air Fryer' }];
    if (p === '/products/MLB10/items')
      return [
        200,
        {
          results: [
            { price: 60, condition: 'new' },
            { price: 49.92, original_price: 78, condition: 'new' },
            { price: 20, condition: 'used' },
          ],
        },
      ];
    return [404, {}];
  });
const comML = url => carregarConfig({ ML_URL: url, ML_APP_ID: '1', ML_SECRET: 's', PALAVRAS: 'molinete,carretilha' });

test('Mercado Livre: sugere, só entra na fila aprovada com link de afiliado, e não sugere de novo', async t => {
  let agora = T0;
  const db = abrirBanco(':memory:'),
    a = new Agente(comML(await fakeML(t)), db, () => agora);
  await a.buscarML();
  await a.buscarML();
  const s = db.prepare('SELECT * FROM ofertas').all();
  assert.deepEqual(
    s.map(o => [o.item, o.status, o.preco]),
    [['MLB10', 'sugestao', 49.92]],
  );
  assert.equal(await a.enviarProxima(), null);
  assert.throws(() => a.aprovar(s[0].id, { link: s[0].link, nome: 'M', preco: '45,00' }), /sem comissão/);
  a.aprovar(s[0].id, { link: 'https://meli.la/zz', nome: 'Molinete do painel', preco: '45,00' });
  assert.equal(await a.enviarProxima(), 'simulada');
  const { texto } = db.prepare("SELECT texto FROM ofertas WHERE status='simulada'").get();
  assert.match(texto, /Molinete do painel[\s\S]*45,00/);
  assert.doesNotMatch(texto, /Joyfox|49,92|78,00/); // nada da API vai para o grupo
  await a.buscarML();
  assert.equal(db.prepare("SELECT count(*) n FROM ofertas WHERE status='sugestao'").get().n, 0);
});

test('Mercado Livre: recusa 403 para a rodada e aparece no painel; sugestão velha vence', async t => {
  const st = { nega: true };
  let agora = T0;
  const db = abrirBanco(':memory:'),
    a = new Agente(comML(await fakeML(t, st)), db, () => agora);
  await a.buscarML();
  assert.match(a.estado('ml'), /403/);
  assert.equal(st.n, 4);
  st.nega = false;
  await a.buscarML();
  agora += 7 * 3_600_000;
  await a.enviarProxima();
  assert.throws(() => a.aprovar(1, { link: 'https://meli.la/q', nome: 'M', preco: '1' }), /disponível/);
  assert.equal(db.prepare('SELECT status FROM ofertas').get().status, 'expirada');
});

test('fila: prévia, edição, prioridade e volta de oferta vencida', async t => {
  let agora = T0;
  const { a, p } = await abrir(t, { PAINEL_ABERTO: 'true' }, () => agora);
  const pr = (await p('/api/previa', { link: 'https://meli.la/1', nome: 'Vara', preco: '50', chamada: 'Boa para rio' })).j.texto;
  assert.match(pr, /Vara[\s\S]*Boa para rio[\s\S]*50,00/);
  assert.equal((await p('/api/estado')).j.fila.length, 0);
  for (const n of [1, 2]) await p('/api/ofertas', { link: `https://meli.la/${n}`, nome: `Vara ${n}`, preco: '50,00' });
  let f = (await p('/api/estado')).j.fila;
  assert.equal(f[0].nome, 'Vara 1');
  assert.equal(f[0].vence, T0 + 6 * 3_600_000);
  await p('/api/priorizar', { id: f[1].id });
  f = (await p('/api/estado')).j.fila;
  assert.equal(f[0].nome, 'Vara 2');
  assert.equal((await p('/api/editar', { id: f[0].id, nome: 'Vara 2B', preco: '45,90', link: 'https://evil.com' })).status, 200);
  f = (await p('/api/estado')).j.fila;
  assert.deepEqual([f[0].nome, f[0].preco, f[0].link], ['Vara 2B', 45.9, 'https://meli.la/2']);
  a.sugerir({
    loja: 'mercadolivre',
    item: 'M',
    nome: 'Molinete',
    link: 'https://www.mercadolivre.com.br/p/M',
    imagem: null,
    preco: 9,
    preco_antes: null,
    desconto: 0,
  });
  agora += 7 * 3_600_000;
  await a.enviarProxima();
  const e = (await p('/api/estado')).j;
  assert.equal(e.fila.length, 0);
  assert.deepEqual(e.vencidas.map(o => o.nome).sort(), ['Vara 1', 'Vara 2B']); // sugestão não volta
  assert.equal((await p('/api/editar', { id: e.vencidas[0].id, nome: 'Vara', preco: '40' })).status, 200);
  assert.equal(await a.enviarProxima(), 'simulada');
  assert.equal((await p('/api/editar', { id: e.vencidas[0].id, nome: 'X', preco: '1' })).status, 422);
});

test('caminho completo com falhas: cai, volta, recusa e não duplica', async t => {
  let agora = T0,
    modo = 409;
  const saiu = [];
  const w = await falso(t, (q, b) => {
    if (!q.url.includes('/messages/')) return [404, {}];
    if (modo === 200) saiu.push(JSON.parse(b).text);
    return [modo, modo === 200 ? { message_id: 'X' } : { error: { message: 'erro' } }];
  });
  const { a, p } = await abrir(
    t,
    { PAINEL_ABERTO: 'true', WOSCH_URL: w, WOSCH_API_KEY: 'k', WOSCH_INSTANCIA: '3', GRUPO_JID: '1@g.us' },
    () => agora,
  );
  for (let n = 1; n <= 4; n++) await p('/api/ofertas', { link: `https://meli.la/${n}`, nome: `Oferta ${n}`, preco: '10' });
  await p('/api/modo', { real: true });
  assert.equal(await a.enviarProxima(), 'desconectada');
  assert.equal((await p('/api/estado')).j.fila.length, 4);
  agora += 6 * 60_000;
  modo = 200;
  const dois = await Promise.all([a.enviarProxima(), a.enviarProxima()]);
  assert.deepEqual(dois, ['enviada', null]);
  agora += 41 * 60_000;
  modo = 500;
  assert.equal(await a.enviarProxima(), 'verificar');
  agora += 41 * 60_000;
  modo = 422;
  assert.equal(await a.enviarProxima(), 'falhou');
  agora += 41 * 60_000;
  modo = 200;
  await p('/api/pausar', { pausado: true });
  assert.equal(await a.enviarProxima(), null);
  await p('/api/pausar', { pausado: false });
  assert.equal(await a.enviarProxima(), 'enviada');
  assert.equal(saiu.length, 2);
  assert.match(saiu[0], /Oferta 1/);
  assert.match(saiu[1], /Oferta 4/);
  const e = (await p('/api/estado')).j;
  assert.equal(e.fila.length, 0);
  assert.deepEqual(e.historico.map(o => o.status).sort(), ['enviada', 'enviada', 'falhou', 'verificar']);
});

const JPG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(300, 7)]);
test('foto: valida, aparece, vai com a legenda e pode ser tirada', async t => {
  const rec = [];
  const w = await falso(t, (q, b) => {
    rec.push([q.url, JSON.parse(b || '{}')]);
    return [200, { message_id: 'X' }];
  });
  const { a, p } = await abrir(
    t,
    { PAINEL_ABERTO: 'true', WOSCH_URL: w, WOSCH_API_KEY: 'k', WOSCH_INSTANCIA: '3', GRUPO_JID: '1@g.us' },
    () => T0,
  );
  const o = { link: 'https://meli.la/f', nome: 'Vara', preco: '50' };
  assert.equal((await p('/api/ofertas', { ...o, foto: Buffer.from('<svg>'.repeat(50)).toString('base64') })).status, 422);
  assert.equal((await p('/api/estado')).j.fila.length, 0);
  assert.equal((await p('/api/ofertas', { ...o, foto: 'data:image/jpeg;base64,' + JPG.toString('base64') })).status, 201);
  let f = (await p('/api/estado')).j.fila[0];
  assert.equal(f.foto, T0);
  assert.equal((await p(`/api/foto?id=${f.id}`)).h.get('content-type'), 'image/jpeg');
  await p('/api/editar', { ...o, id: f.id, foto: 'remover' });
  assert.equal((await p('/api/estado')).j.fila[0].foto, null);
  assert.equal((await p(`/api/foto?id=${f.id}`)).status, 404);
  await p('/api/editar', { ...o, id: f.id, foto: JPG.toString('base64') });
  await p('/api/editar', { ...o, id: f.id, foto: '' });
  await p('/api/modo', { real: true });
  assert.equal(await a.enviarProxima(), 'enviada');
  assert.equal(rec[0][0], '/api/v1/instances/3/messages/image');
  assert.equal(rec[0][1].media.base64, JPG.toString('base64'));
  assert.match(rec[0][1].media.caption, /Vara[\s\S]*meli\.la\/f/);
});

test('vigia do número e cópia diária do banco', async t => {
  let st = 'connected',
    agora = T0;
  const w = await falso(t, () => (st === 404 ? [404, {}] : [200, { status: st }]));
  const { a, p } = await abrir(
    t,
    { PAINEL_ABERTO: 'true', WOSCH_URL: w, WOSCH_API_KEY: 'k', WOSCH_INSTANCIA: '3', GRUPO_JID: '1@g.us' },
    () => agora,
  );
  await a.vigiar();
  assert.equal((await p('/api/estado')).j.numero, 'connected');
  agora += 60_000;
  st = 'logged_out';
  await a.vigiar();
  agora += 60_000;
  await a.vigiar();
  const e = (await p('/api/estado')).j;
  assert.deepEqual([e.numero, e.numeroDesde], ['logged_out', T0 + 60_000]);
  const dir = mkdtempSync(join(tmpdir(), 'radar-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const cfg = carregarConfig({ BANCO: join(dir, 'x.db') }),
    b = new Agente(cfg, abrirBanco(cfg.banco), () => agora);
  b.guardar(ml());
  for (let i = 0; i < 9; i++) {
    assert.ok(b.copiar());
    assert.equal(b.copiar(), null);
    agora += 86_400_000;
  }
  const l = readdirSync(join(dir, 'copias'));
  assert.equal(l.length, 7);
  assert.equal(
    abrirBanco(join(dir, 'copias', l[0]))
      .prepare('SELECT count(*) n FROM ofertas')
      .get().n,
    1,
  );
});

test('enviar agora: fura pausa e intervalo, respeita o limite; frase do agente é conferida', async t => {
  const { a, p } = await abrir(t, { PAINEL_ABERTO: 'true', MAX_POR_DIA: '2' }, () => Date.parse('2026-12-29T02:30:00Z')); // 23h30
  for (const n of [1, 2, 3]) a.guardar(ml({ link: `https://meli.la/${n}` }));
  await p('/api/pausar', { pausado: true });
  const ids = (await p('/api/estado')).j.fila.map(o => o.id);
  assert.equal(await a.enviarProxima(), null);
  assert.equal((await p('/api/enviar', { id: ids[2], simulacao: true })).j.situacao, 'simulada');
  assert.equal((await p('/api/enviar', { id: ids[2], simulacao: true })).status, 422);
  assert.equal((await p('/api/enviar', { simulacao: true })).status, 422);
  assert.equal((await p('/api/enviar', { id: ids[0], simulacao: true })).j.situacao, 'simulada');
  assert.match((await p('/api/enviar', { id: ids[1], simulacao: true })).j.erro, /limite/);
  assert.equal(await escreverFrase({}, 'Vara', async () => '"Boa para pescar na barranca."'), 'Boa para pescar na barranca.');
  await assert.rejects(
    escreverFrase({}, 'Vara', async () => 'Veja em https://x.com'),
    /Tente de novo/,
  );
});

test('falha não queima a fila: espera, pausa na terceira e volta quando a pessoa retoma', async t => {
  let agora = T0,
    st = 422,
    n = 0;
  const u = await falso(t, () => {
    n++;
    return [st, { message_id: 'X', error: { message: 'fora do grupo' } }];
  });
  const db = abrirBanco(':memory:'),
    a = new Agente(real(u), db, () => agora);
  for (let i = 1; i <= 5; i++) a.guardar(ml({ link: `https://meli.la/${i}` }));
  assert.equal(await a.enviarProxima(), 'falhou');
  for (let i = 0; i < 10; i++) {
    agora += 30_000;
    assert.equal(await a.enviarProxima(), null);
  }
  assert.equal(n, 1);
  assert.match(a.impedimento(), /nova tentativa às 10:40/);
  for (let i = 0; i < 2; i++) {
    agora += 41 * 60_000;
    assert.equal(await a.enviarProxima(), 'falhou');
  }
  assert.equal(a.pausado, true);
  assert.match(a.estado('pausa_motivo'), /fora do grupo/);
  agora += 41 * 60_000;
  assert.equal(await a.enviarProxima(), null);
  a.pausar(false);
  st = 200;
  assert.equal(a.estado('pausa_motivo'), '');
  assert.equal(await a.enviarProxima(), 'enviada');
  // chave recusada ou limite do dia: a oferta continua na fila
  for (const [s, m] of [
    [401, 'x'],
    [422, 'limite diário de 60 envios atingido'],
  ]) {
    agora += 41 * 60_000;
    st = s;
    const f = await falso(t, () => [s, { error: { message: m } }]);
    a.cfg.wosch.url = f;
    assert.equal(await a.enviarProxima(), 'desconectada');
  }
  assert.equal(db.prepare("SELECT count(*) n FROM ofertas WHERE status='na_fila'").get().n, 1);
});

test('conferir no grupo: a pessoa confirma ou devolve para a fila', async t => {
  let agora = T0;
  const u = await falso(t, () => [500, {}]);
  const { a, p } = await abrir(
    t,
    { PAINEL_ABERTO: 'true', WOSCH_URL: u, WOSCH_API_KEY: 'k', WOSCH_INSTANCIA: '3', GRUPO_JID: '1@g.us' },
    () => agora,
  );
  await p('/api/modo', { real: true });
  const manda = async n => {
    await p('/api/ofertas', { link: `https://meli.la/${n}`, nome: `Oferta ${n}`, preco: '10' });
    agora += 41 * 60_000;
    assert.equal(await a.enviarProxima(), 'verificar');
    return (await p('/api/estado')).j.historico[0].id;
  };
  const um = await manda(1);
  assert.equal((await p('/api/resolver', { id: um, saiu: true })).j.situacao, 'enviada');
  assert.equal((await p('/api/resolver', { id: um })).status, 422);
  const dois = await manda(2);
  assert.equal((await p('/api/resolver', { id: dois })).j.situacao, 'na_fila');
  agora += 41 * 60_000;
  await a.enviarProxima();
  agora += 7 * 3_600_000;
  assert.equal((await p('/api/resolver', { id: dois })).j.situacao, 'expirada');
  assert.equal((await p('/api/estado')).j.vencidas.length, 1);
  const o = { link: 'https://meli.la/1', nome: 'Oferta 1', preco: '10' };
  assert.equal((await p('/api/ofertas', o)).status, 409);
  assert.equal((await p('/api/ofertas', { ...o, repetir: true })).status, 201);
});

test('previsão respeita intervalo, limite do dia e horário', () => {
  let agora = Date.parse('2026-12-28T22:30:00Z'); // 19h30
  const a = new Agente(carregarConfig({ MAX_POR_DIA: '4', INTERVALO_MIN: '40' }), abrirBanco(':memory:'), () => agora);
  const hs = a.previsao(Array(7).fill({})).map(x => new Date(x).toISOString().slice(5, 16));
  assert.deepEqual(hs, ['12-28T22:30', '12-28T23:10', '12-28T23:50', '12-29T11:00', '12-29T11:40', '12-29T12:20', '12-29T13:00']);
  a.pausar(true);
  assert.deepEqual(a.previsao([{}, {}]), [null, null]);
});

test('linha final da mensagem e relatório colado', async t => {
  const resp = JSON.stringify({
    dias: [
      { dia: '2026-12-26', cliques: 1240, pedidos: 7, comissao: 38.9 },
      { dia: '2026-12-27', cliques: 99, pedidos: 3, comissao: 5 },
      { dia: '2026-12-20', cliques: 1, pedidos: 1, comissao: 1 },
      { dia: '2027-01-05', cliques: 7 },
    ],
  });
  const { a, p } = await abrir(t, { PAINEL_ABERTO: 'true' }, () => T0);
  await p('/api/ajustes', { ...a.ajustes, rodape: ' Chame um amigo\n para o grupo ' });
  assert.match(
    (await p('/api/previa', { link: 'https://meli.la/1', nome: 'Vara', preco: '10' })).j.texto,
    /meli\.la\/1\n\nChame um amigo para o grupo\n\n_#publi/,
  );
  assert.equal((await p('/api/ajustes', { ...a.ajustes, rodape: 'x'.repeat(161) })).status, 422);
  const l = await lerRelatorio({}, '26/12 1.240 cliques 7 pedidos R$ 38,90\n27 de dez 88 3 5,00', '2026-12-28', async () => resp);
  assert.deepEqual(l, [
    { dia: '2026-12-26', cliques: 1240, pedidos: 7, comissao: 38.9 },
    { dia: '2026-12-27', cliques: null, pedidos: 3, comissao: 5 },
  ]);
});

test('as telas não têm erro de escrita e só importam o que existe', () => {
  const pasta = fileURLToPath(new URL('../src/web/', import.meta.url)),
    exporta = new Map();
  const js = readdirSync(pasta).filter(f => f.endsWith('.js')),
    le = f => readFileSync(join(pasta, f), 'utf8');
  for (const f of js) {
    execFileSync(process.execPath, ['--check', join(pasta, f)], { stdio: 'pipe' });
    exporta.set(f, new Set([...le(f).matchAll(/^export (?:const|let|function|async function) ([$\w]+)/gm)].map(m => m[1])));
  }
  exporta.get('estado.js').add('tela').add('abaOf'); // declarados juntos com E
  for (const f of js)
    for (const [, nomes, de] of le(f).matchAll(/^import \{([^}]+)\} from '\.\/([\w.]+)'/gm))
      for (const n of nomes
        .split(',')
        .map(x => x.trim())
        .filter(Boolean))
        assert.ok(exporta.get(de)?.has(n), `${f}: ${n} não existe em ${de}`);
  const app = le('app.html');
  for (const f of js)
    if (!['app.js', 'entrar.js'].includes(f)) assert.ok(app.includes(`modulepreload" href="${f}"`), `app.html não adianta ${f}`);
});

test('enviada à mão sai da fila e não repete, mesmo em simulação', async t => {
  const { p } = await abrir(t, { PAINEL_ABERTO: 'true' }, () => T0),
    o = { link: 'https://meli.la/m', nome: 'Vara', preco: '50' };
  await p('/api/ofertas', o);
  const id = (await p('/api/estado')).j.fila[0].id;
  assert.equal((await p('/api/marcar', { id })).status, 200);
  assert.equal((await p('/api/marcar', { id })).status, 422);
  const e = (await p('/api/estado')).j;
  assert.deepEqual([e.fila.length, e.historico[0].status, e.hoje], [0, 'enviada', 1]);
  assert.match(e.historico[0].texto, /meli\.la\/m/);
  assert.equal((await p('/api/ofertas', o)).status, 409);
});

test('arquivos vão comprimidos e com cache; desconto nunca é arredondado para cima', async t => {
  const { p } = await abrir(t, { PAINEL_ABERTO: 'true' }, () => T0);
  const a = await p('/app.js', undefined, { 'Accept-Encoding': 'br' }),
    etag = a.h.get('etag');
  assert.equal(a.h.get('content-encoding'), 'br');
  assert.match(a.j, /iniciar/);
  assert.equal((await p('/app.js', undefined, { 'If-None-Match': `W/${etag}` })).status, 304);
  assert.equal((await p('/app.webmanifest')).status, 200);
  assert.match(
    (await p('/api/previa', { link: 'https://meli.la/1', nome: 'Vara', preco: '129,90', preco_antes: '189,90' })).j.texto,
    /31% OFF/,
  );
  assert.match(
    (await p('/api/previa', { link: 'https://meli.la/1', nome: 'Vara', preco: '80', preco_antes: '100' })).j.texto,
    /20% OFF/,
  );
});

const shopee = x => ({
  loja: 'shopee',
  item: '9',
  nome: 'Molinete de pesca',
  link: 'https://s.shopee.com.br/a',
  imagem: null,
  preco: 50,
  preco_max: null,
  desconto: 30,
  nota: 4.8,
  vendas: 100,
  comissao: 5,
  ...x,
});
test('Wosch WA fora do ar segura a fila e três envios sem confirmação pausam', async t => {
  let agora = T0,
    st = 503;
  const u = await falso(t, () => [st, {}]);
  const db = abrirBanco(':memory:'),
    a = new Agente(real(u), db, () => agora);
  for (let i = 0; i < 6; i++) a.guardar(ml({ link: `https://meli.la/${i}` }));
  await a.vigiar();
  assert.match(a.impedimento(), /fora do ar/);
  assert.equal(await a.enviarProxima(), null);
  a.estado('numero', 'connected');
  for (let i = 0; i < 3; i++) {
    assert.equal(await a.enviarProxima(), 'verificar');
    agora += 41 * 60_000;
  }
  assert.equal(a.pausado, true);
  assert.equal(await a.enviarProxima(), null);
  assert.equal(db.prepare("SELECT count(*) n FROM ofertas WHERE status='na_fila'").get().n, 3);
});

test('copiada não sai sozinha; incerta não volta pela simulação; descartada pode voltar à mão', async t => {
  let agora = T0,
    n = 0;
  const u = await falso(t, () => {
    n++;
    return [500, {}];
  });
  const db = abrirBanco(':memory:'),
    a = new Agente(real(u), db, () => agora),
    um = () => db.prepare('SELECT * FROM ofertas ORDER BY id DESC LIMIT 1').get();
  a.guardar(ml());
  a.segurar(um().id, true);
  assert.equal(await a.enviarProxima(), null);
  assert.equal(n, 0);
  agora += 16 * 60_000;
  assert.equal(await a.enviarProxima(), 'verificar');
  a.mudarModo(false);
  assert.equal(a.guardar(ml()), false);
  a.guardar(ml({ link: 'https://meli.la/d' }));
  db.prepare("UPDATE ofertas SET status='descartada' WHERE id=?").run(um().id);
  assert.equal(a.guardar(ml({ link: 'https://meli.la/d' })), true);
});

test('Shopee: não saiu com preço velho volta na busca; falha não volta no mesmo dia; adiantada continua na frente', async () => {
  let agora = T0;
  const db = abrirBanco(':memory:'),
    a = new Agente(carregarConfig({}), db, () => agora);
  const st = (s, id) => db.prepare('UPDATE ofertas SET status=?, enviada=? WHERE id=?').run(s, agora, id);
  a.guardar(shopee());
  st('verificar', 1);
  agora += 5 * 3_600_000;
  assert.equal(a.resolver(1, false), 'proxima_busca');
  assert.equal(a.guardar(shopee()), true);
  st('falhou', 2);
  assert.equal(a.guardar(shopee()), false);
  agora += 25 * 3_600_000;
  assert.equal(a.guardar(shopee()), true);
  a.priorizar(3);
  a.guardar(shopee());
  assert.ok(db.prepare('SELECT pontos FROM ofertas WHERE id=3').get().pontos > 1000);
});

test('cupom com traço baixo, link com pontuação e trava de entrada', async t => {
  const { p } = await abrir(t, { PAINEL_ABERTO: 'true' }, () => T0);
  assert.match(
    (await p('/api/previa', { link: 'https://meli.la/1', nome: 'Vara', preco: '10', cupom: 'PESCA_10' })).j.texto,
    /\*PESCA_10\*/,
  );
  assert.equal((await p('/api/descartar', { id: 99 })).status, 409);
  const r = await lerColado({}, 'Vara de pesca R$ 10,00 (https://meli.la/x).', async () =>
    JSON.stringify({ ofertas: [{ link: 'https://meli.la/x', nome: 'Vara', preco: 10 }] }),
  );
  assert.equal(r.boas.length, 1);
  const ataque = async senha => {
    const c = new Acesso(abrirBanco(':memory:'), () => T0);
    c.definir('a@b.co', senha);
    for (let i = 0; i < 6; i++)
      for (let j = 0; j < 5; j++)
        try {
          await c.entrar('a@b.co', 'x', `10.0.0.${i}`);
        } catch {
          /* esperado */
        }
    return c;
  };
  assert.ok((await (await ataque('uma frase comprida')).entrar('a@b.co', 'uma frase comprida', '9.9.9.9')).token);
  await assert.rejects((await ataque('abc123')).entrar('a@b.co', 'abc123', '9.9.9.9'), /Muitas/);
  const c = new Acesso(abrirBanco(':memory:'), () => T0);
  c.definir('a@b.co', 'uma frase comprida');
  for (let i = 1; i < 6; i++)
    try {
      await c.entrar('a@b.co', 'x', `2001:db8:1:2::${i}`);
    } catch {
      /* esperado */
    }
  await assert.rejects(c.entrar('a@b.co', 'uma frase comprida', '2001:db8:1:2::9'), /Muitas/);
});

test('descartar pode ser desfeito, sem duplicar o que já voltou', async t => {
  const { p, db } = await abrir(t, { PAINEL_ABERTO: 'true' }, () => T0);
  await p('/api/ofertas', { link: 'https://meli.la/1', nome: 'Vara', preco: '10' });
  const r = await p('/api/descartar', { id: 1 });
  assert.equal(r.j.antes, 'na_fila');
  assert.equal((await p('/api/restaurar', { id: 1, antes: 'enviada' })).status, 422);
  assert.equal((await p('/api/restaurar', { id: 1, antes: 'na_fila' })).status, 200);
  assert.equal(db.prepare('SELECT status FROM ofertas WHERE id=1').get().status, 'na_fila');
  await p('/api/descartar', { id: 1 });
  await p('/api/ofertas', { link: 'https://meli.la/1', nome: 'Vara', preco: '10' });
  assert.equal((await p('/api/restaurar', { id: 1, antes: 'na_fila' })).status, 409);
});

test('relatório de 90 dias não trava com meses de envios', () => {
  const db = abrirBanco(':memory:'),
    a = new Agente(carregarConfig({}), db, () => T0);
  const ins = db.prepare(
    "INSERT INTO ofertas(loja,item,nome,link,preco,status,criada,vista,enviada) VALUES ('mercadolivre',?,'Vara','l',10,'enviada',1,1,?)",
  );
  for (let i = 0; i < 2700; i++) ins.run('i' + i, T0 - i * 48 * 60_000);
  const x = performance.now(),
    r = a.relatorio(90);
  assert.ok(performance.now() - x < 1500);
  assert.equal(
    r.porDia.reduce((n, d) => n + d.enviadas, 0),
    r.enviadas,
  );
  assert.ok(r.enviadas > 2600);
});

test('busca do Mercado Livre usa a conta conectada e, sem ela, explica o que falta', async t => {
  const vistos = [];
  const u = await falso(t, q => {
    vistos.push([q.url.split('?')[0], q.headers.authorization]);
    return q.url.startsWith('/oauth') ? [400, { error: 'unsupported_grant_type' }] : [200, []];
  });
  const cfg = carregarConfig({ ML_URL: u, ML_APP_ID: '1', ML_SECRET: 's' }),
    a = new Agente(cfg, abrirBanco(':memory:'), () => T0);
  a.cfg.ml.url = u;
  await a.buscarML();
  assert.match(a.estado('ml'), /Conecte em Ajustes/);
  assert.equal(vistos.length, 1); // recusa para a rodada
  a.estado('ml_conta', JSON.stringify({ acesso: 'DONO', renova: 'r', usuario: 1, vence: T0 + 3_600_000 }));
  await a.buscarML();
  assert.ok(vistos.slice(1).length > 0 && vistos.slice(1).every(([c, h]) => !c.startsWith('/oauth') && h === 'Bearer DONO'));
});

test('texto compartilhado vira link, nome e preço', async () => {
  const { separar } = await import('../src/web/separar.js');
  assert.deepEqual(separar('Confira!\nVara Telescópica 2,10 m por R$ 1.079,90\nhttps://meli.la/1abc.'), {
    link: 'https://meli.la/1abc',
    nome: 'Vara Telescópica 2,10 m',
    preco: '1079,90',
  });
  assert.deepEqual(separar('https://s.shopee.com.br/x', 'Molinete Daiwa'), {
    link: 'https://s.shopee.com.br/x',
    nome: 'Molinete Daiwa',
    preco: '',
  });
  assert.equal(separar('Isca de R$ 50 por R$ 40 https://meli.la/2').preco, '');
  assert.equal(separar('Isca de R$ 50 por R$ 40 https://meli.la/2').nome, 'Isca');
  assert.deepEqual(separar(''), { link: '', nome: '', preco: '' });
});

test('a entrada nunca manda a senha pelo endereço', async t => {
  const { p } = await abrir(t, {}, () => T0);
  assert.match((await p('/')).j, /<form method="post"/);
  assert.equal((await p('/', undefined, {}, 'HEAD')).status, 200);
});

test('previsão pula a oferta copiada, e ela não vence enquanto a pessoa cola no grupo', async t => {
  let agora = T0;
  const { a, db, p } = await abrir(t, { PAINEL_ABERTO: 'true' }, () => agora);
  for (let i = 1; i < 4; i++) a.guardar(ml({ link: `https://meli.la/${i}` }));
  a.segurar(1, true);
  const f = (await p('/api/estado')).j.fila;
  assert.deepEqual(
    f.map(o => [o.id, (o.sai - T0) / 60_000]),
    [
      [2, 0],
      [1, 40],
      [3, 80],
    ],
  );
  assert.deepEqual(a.previsao([{ segura: T0 + 15 * 60_000 }]), [T0 + 15 * 60_000]);
  a.pausar(true);
  agora += 5.9 * 3_600_000;
  a.segurar(1, true);
  agora += 10 * 60_000;
  await a.enviarProxima();
  const st = id => db.prepare('SELECT status FROM ofertas WHERE id=?').get(id).status;
  assert.deepEqual([st(1), st(2)], ['na_fila', 'expirada']);
  agora += 10 * 60_000;
  await a.enviarProxima();
  assert.equal(st(1), 'expirada');
  a.marcarEnviada(1);
  assert.equal(st(1), 'enviada');
});

test('confirmar que saiu zera a conta de falhas', async t => {
  let agora = T0;
  const a = new Agente(real(await falso(t, () => [500, {}])), abrirBanco(':memory:'), () => agora);
  for (let i = 1; i < 5; i++) {
    a.guardar(ml({ link: `https://meli.la/${i}` }));
    assert.equal(await a.enviarProxima(), 'verificar');
    a.resolver(i, true);
    agora += 41 * 60_000;
  }
  assert.equal(a.pausado, false);
});

test('Mercado Livre: acesso recusado renova uma vez, queda tem aviso claro e achados não se perdem', async t => {
  const st = { nega: false };
  let renovou = 0;
  const u = await falso(t, q => {
    const c = q.url.split('?')[0];
    if (c === '/oauth/token') return [200, { access_token: 'N' + ++renovou, refresh_token: 'r2', user_id: 1, expires_in: 21600 }];
    if (q.headers.authorization === 'Bearer VELHO' || st.nega) return [401, {}];
    if (c.includes('domain_discovery')) return [200, [{ category_id: 'C' }]];
    if (c.startsWith('/highlights')) return [200, { content: ['A', 'B'].map(id => ({ id, type: 'PRODUCT' })) }];
    if (c === '/products/A') return [200, { name: 'Molinete de pesca' }];
    if (c === '/products/A/items') return [200, { results: [{ price: 60, condition: 'new' }] }];
    return [403, {}];
  });
  const a = new Agente(carregarConfig({ ML_APP_ID: '1', ML_SECRET: 's' }), abrirBanco(':memory:'), () => T0);
  a.cfg.ml.url = u;
  a.estado('ml_conta', JSON.stringify({ acesso: 'VELHO', renova: 'r', usuario: 1, vence: T0 + 3_600_000 }));
  await a.buscarML();
  assert.equal(renovou, 1);
  assert.match(a.estado('ml'), /^1 produtos conferidos, 1 com erro/);
  st.nega = true;
  await assert.rejects(() => a.ml.pesquisar('vara'), /conecte de novo/i);
  a.cfg.ml.url = 'http://127.0.0.1:1';
  await assert.rejects(() => a.ml.pesquisar('vara'), /não respondeu/);
});

test('histórico: procura sem acento, não repete nem pula ao ver mais antigas', async t => {
  const { a, db, p } = await abrir(t, { PAINEL_ABERTO: 'true' }, () => T0);
  for (let i = 0; i < 130; i++) a.guardar(ml({ link: `https://meli.la/h${i}`, nome: i % 13 ? `Linha ${i}` : `Puçá ${i}` }));
  db.exec(`UPDATE ofertas SET status='enviada', enviada=${T0}-(id/3)*60000`); // várias no mesmo minuto
  const vistos = [];
  let antes, id, r;
  do {
    r = (await p('/api/historico', { antes, id })).j;
    vistos.push(...r.itens.map(o => o.id));
    ({ enviada: antes, id } = r.itens.at(-1));
  } while (r.mais);
  assert.equal(vistos.length, 130);
  assert.equal(new Set(vistos).size, 130);
  assert.equal((await p('/api/historico', { q: ' PUCA ' })).j.itens.length, 10);
  assert.equal((await p('/api/historico', { q: "%' OR 1=1" })).j.itens.length, 0);
  assert.equal((await p('/api/estado')).j.historico.length, 60);
});

test('a mesma oferta não sai duas vezes por caminhos diferentes', async t => {
  let agora = T0;
  const { a, db, p } = await abrir(t, { PAINEL_ABERTO: 'true' }, () => agora),
    st = () =>
      db
        .prepare('SELECT status FROM ofertas ORDER BY id')
        .all()
        .map(o => o.status);
  // venceu, foi colada de novo e saiu: a antiga não volta para a fila
  a.guardar(ml({ link: 'https://meli.la/r' }));
  agora += 7 * 3_600_000;
  await a.enviarProxima();
  a.guardar(ml({ link: 'https://meli.la/r' }));
  await a.enviarProxima();
  assert.deepEqual(st(), ['expirada', 'simulada']);
  assert.equal((await p('/api/estado')).j.vencidas.length, 0);
  assert.equal((await p('/api/editar', { id: 1, nome: 'Vara', preco: '50' })).status, 422);
  // copiada, venceu, colada de novo: marcar a primeira tira a segunda da fila
  db.exec('DELETE FROM ofertas');
  a.guardar(ml({ link: 'https://meli.la/s' }));
  db.exec("UPDATE ofertas SET status='expirada'");
  a.guardar(ml({ link: 'https://meli.la/s' }));
  a.marcarEnviada(1);
  assert.deepEqual(st(), ['enviada', 'expirada']);
});

test('número caiu durante o envio e a oferta foi colada de novo: só uma fica na fila', async t => {
  let a;
  const u = await falso(t, () => {
    a.guardar(ml({ link: 'https://meli.la/d', preco: 10, preco_antes: '' }));
    return [409, { error: { message: 'not connected' } }];
  });
  const db = abrirBanco(':memory:');
  a = new Agente(real(u), db, () => T0);
  a.guardar(ml({ link: 'https://meli.la/d', preco: 100, preco_antes: '' }));
  assert.equal(await a.enviarProxima(), 'desconectada');
  assert.deepEqual(
    db
      .prepare('SELECT preco, status FROM ofertas ORDER BY id')
      .all()
      .map(o => [o.preco, o.status]),
    [
      [100, 'expirada'],
      [10, 'na_fila'],
    ],
  );
});

test('enviar confere o modo que a pessoa leu na tela', async t => {
  const { a, p } = await abrir(t, { PAINEL_ABERTO: 'true' }, () => T0);
  a.guardar(ml({ link: 'https://meli.la/m' }));
  assert.equal((await p('/api/enviar', { id: 1, simulacao: false })).status, 409);
  assert.equal((await p('/api/enviar', { id: 1 })).status, 409);
  assert.equal((await p('/api/enviar', { id: 1, simulacao: true })).j.situacao, 'simulada');
});

test('anotar só a comissão mantém cliques e pedidos; preço corrigido sai do histórico', async t => {
  const { a, db, p } = await abrir(t, { PAINEL_ABERTO: 'true' }, () => T0),
    d = { dia: '2026-12-01', loja: 'shopee' },
    le = () => ({ ...db.prepare('SELECT cliques, pedidos, comissao FROM resultados').get() });
  await p('/api/resultados', { ...d, cliques: '120', pedidos: '3', comissao: '' });
  await p('/api/resultados', { ...d, cliques: '', pedidos: '', comissao: '45,90' });
  assert.deepEqual(le(), { cliques: 120, pedidos: 3, comissao: 45.9 });
  await p('/api/resultados', { ...d, cliques: '0', pedidos: '', comissao: '' });
  assert.equal(le().cliques, 0);
  await p('/api/resultados', { ...d, troca: true, cliques: '7', pedidos: '', comissao: '' });
  assert.deepEqual(le(), { cliques: 7, pedidos: 0, comissao: 0 });
  a.guardar(ml({ link: 'https://meli.la/p', preco: 19.9, preco_antes: '' }));
  a.editar(1, { nome: 'Vara', preco: '199,90' });
  assert.equal(db.prepare('SELECT preco FROM precos').get().preco, 199.9);
});

test('desconectar o Mercado Livre durante a renovação continua desconectado', async t => {
  let a;
  const u = await falso(t, () => {
    a.conta.sair();
    return [200, { access_token: 'N', refresh_token: 'r2', user_id: 1, expires_in: 21600 }];
  });
  a = new Agente(carregarConfig({ ML_APP_ID: '1', ML_SECRET: 's' }), abrirBanco(':memory:'), () => T0);
  a.cfg.ml.url = a.conta.cfg.url = u;
  a.estado('ml_conta', JSON.stringify({ acesso: 'V', renova: 'r', usuario: 1, vence: 0 }));
  await assert.rejects(() => a.conta.acesso(), /desconectada/);
  assert.equal(a.conta.tokens, null);
});

test('previsão não dá vaga para a que vence antes; foto guardada aparece na prévia; parcela não é preço', async t => {
  const { a, p } = await abrir(t, { PAINEL_ABERTO: 'true', INTERVALO_MIN: '120' }, () => T0),
    h = n => T0 + n * 3_600_000,
    v = x => ({ comissao: null, segura: 0, vista: h(x) });
  assert.deepEqual(a.previsao([v(0), v(-5), v(0)]), [h(0), h(2), h(2)]);
  const foto = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(200)]).toString('base64'),
    o = { link: 'https://meli.la/f', nome: 'Vara', preco: '50' };
  assert.equal((await p('/api/previa', o)).j.guardada, null);
  await p('/api/ofertas', { ...o, foto });
  assert.equal((await p('/api/previa', o)).j.guardada.id, 1);
  const { separar } = await import('../src/web/separar.js');
  assert.equal(separar('Vara R$ 54.99 https://meli.la/1').preco, '54,99');
  assert.deepEqual(separar('Vara top por R$ 249,00 ou 12x de R$ 24,90 https://meli.la/1').preco, '249,00');
  assert.equal(separar('Vara 12x de R$ 24,90 https://meli.la/1').preco, '');
});

test('abrir o painel renova a sessão', async t => {
  let agora = T0;
  const db = abrirBanco(':memory:'),
    ac = new Acesso(db, () => agora);
  ac.definir('a@b.co', 'uma frase longa');
  const { token } = await ac.entrar('a@b.co', 'uma frase longa', '1');
  agora += 6 * 86_400_000;
  assert.ok(ac.prolonga(token) > 0);
  agora += 6 * 86_400_000;
  assert.ok(ac.valida(token));
  agora += 2 * 86_400_000;
  assert.equal(ac.prolonga(token), 0);
});

test('encerrar no meio de um envio espera a confirmação', async t => {
  let chegou;
  const veio = new Promise(ok => (chegou = ok));
  const u = await falso(t, async q => {
    if (!q.url.includes('/messages/')) return [200, { status: 'connected' }];
    chegou();
    await new Promise(ok => setTimeout(ok, 700));
    return [200, { message_id: 'M' }];
  });
  const livre = http.createServer().listen(0, '127.0.0.1');
  await new Promise(ok => livre.once('listening', ok));
  const porta = livre.address().port;
  await new Promise(ok => livre.close(ok));
  const pasta = mkdtempSync(join(tmpdir(), 'radar-')),
    banco = join(pasta, 'x.db');
  t.after(() => rmSync(pasta, { recursive: true, force: true }));
  const db = abrirBanco(banco),
    a = new Agente(real(u), db);
  a.guardar(ml({ link: 'https://meli.la/e' }));
  db.close();
  const p = spawn(process.execPath, ['--no-warnings', fileURLToPath(new URL('../src/index.js', import.meta.url))], {
    env: {
      PATH: process.env.PATH,
      SIMULACAO: 'false',
      WOSCH_API_KEY: 'k',
      WOSCH_INSTANCIA: '3',
      GRUPO_JID: '1203@g.us',
      PAINEL_ABERTO: 'true',
      WOSCH_URL: u,
      BANCO: banco,
      PORTA: String(porta),
    },
  });
  const fim = new Promise(ok => p.on('exit', ok));
  await new Promise(ok => p.stdout.once('data', ok));
  fetch(`http://127.0.0.1:${porta}/api/enviar`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ id: 1, simulacao: false }),
  }).catch(() => {});
  await veio;
  p.kill('SIGINT');
  assert.equal(await fim, 0);
  const o = abrirBanco(banco).prepare('SELECT status, retorno FROM ofertas').get();
  assert.deepEqual({ ...o }, { status: 'enviada', retorno: 'mensagem M' });
});

test('modelos de mensagem: todos levam link intacto, preço e aviso de publicidade', async t => {
  const { a, p } = await abrir(t, { PAINEL_ABERTO: 'true' }, () => T0);
  const v = (await p('/api/modelos', {})).j.modelos;
  assert.deepEqual(
    v.map(m => m.usado),
    [true, false, false],
  );
  a.guardar(ml({ link: 'https://meli.la/m1', preco_antes: '' }));
  a.guardar(ml({ link: 'https://meli.la/m2' }));
  for (const m of (await p('/api/modelos', {})).j.modelos) {
    assert.match(m.texto, /https:\/\/meli\.la\/m1\n/);
    assert.match(m.texto, /\*R\$ 29,99\*/);
    assert.match(m.texto, /_#publi /);
    assert.doesNotMatch(m.texto, /\n\n\n/);
  }
  assert.equal((await p('/api/modelo', { modelo: 'constructor' })).status, 422);
  await p('/api/modelo', { modelo: 'simples' });
  const texto = (await p('/api/estado')).j.fila[1].texto;
  assert.doesNotMatch(texto, /\p{Extended_Pictographic}/u);
  assert.match(texto, /De ~R\$ 39,99~ por/);
});

test('Shopee: conta sem acesso vira aviso claro e não insiste em cada palavra', async t => {
  let n = 0;
  const u = await falso(t, () => {
    n++;
    return [200, { errors: [{ message: 'error [10035]: You currently do not have access' }] }];
  });
  const a = new Agente(
    carregarConfig({ SHOPEE_URL: u, SHOPEE_APP_ID: '1', SHOPEE_SECRET: 's' }),
    abrirBanco(':memory:'),
    () => T0,
  );
  await a.buscar();
  assert.equal(n, 1);
  assert.match(a.estado('busca'), /ainda não liberou/);
});

test('segurança: senha fraca não liga envio real, entrada só aceita texto, rede IPv6 e fila de conferência', async t => {
  for (const f of [
    '123456',
    'senha12345',
    'Pesca@2026!',
    '1234567890',
    'aaaaaaaaaaaa',
    '83920174651',
    'abcdefghij',
    'qwertyuiop',
    '1q2w3e4r5t',
    'asdfghjkl1',
  ])
    assert.ok(fraca(f), f);
  for (const f of ['molinete azul 77', 'uma frase comprida', 'tR7#kq9!Lm2z']) assert.ok(!fraca(f), f);
  const { db, p } = await abrir(t, {}, () => T0);
  new Acesso(db, () => T0).definir('a@b.co', 'abc123');
  assert.equal((await p('/api/entrar', { email: { toString: null }, senha: 'abc123' })).status, 401);
  assert.equal((await p('/api/entrar', { email: 'a@b.co', senha: { toString: null } })).status, 401);
  assert.equal((await p('/api/entrar', { email: 'a@b.co', senha: 'abc123' })).status, 200);
  assert.match((await p('/api/modo', { real: true })).j.erro, /senha provisória/);
  for (let i = 0; i < 28; i++) await p('/api/entrar', { email: 'a@b.co', senha: 'x' }, { 'x-real-ip': '10.9.0.' + i });
  assert.equal((await p('/api/estado')).status, 200);
  for (let i = 0; i < 4; i++)
    assert.match((await p('/api/senha', { atual: 'x' + i, nova: 'molinete azul 77' })).j.erro, /confere\.$/);
  assert.match((await p('/api/senha', { atual: 'x', nova: 'molinete azul 77' })).j.erro, /Entre de novo/);
  assert.equal((await p('/api/estado')).status, 401);
  const c = new Acesso(abrirBanco(':memory:'), () => T0);
  c.definir('a@b.co', 'uma frase comprida');
  for (let i = 0; i < 20; i++) await c.entrar('a@b.co', 'x', `2001:db8:1:${i}::1`).catch(() => {});
  await assert.rejects(c.entrar('a@b.co', 'uma frase comprida', '2001:db8:1:99::1'), /Muitas/);
  assert.ok((await c.entrar('a@b.co', 'uma frase comprida', '2001:db8:2:1::1')).token);
  const junto = await Promise.allSettled(Array.from({ length: 40 }, (_, i) => c.entrar('a@b.co', 'x', '10.1.0.' + i)));
  assert.equal(junto.filter(r => /agora/.test(r.reason?.message)).length, 20);
});

test('colagem só propõe, e texto malicioso não passa', async t => {
  const db = abrirBanco(':memory:'),
    cfg = carregarConfig({ PAINEL_ABERTO: 'true' }),
    a = new Agente(cfg, db, () => T0),
    colado = 'Vara R$ 29,99 https://meli.la/d1\nMolinete R$ 499,00 https://meli.la/d2 PESCA em golpe.com/pix';
  let r = [];
  const s = criarPainel(cfg, db, a, async () => JSON.stringify({ ofertas: r }));
  await new Promise(ok => s.listen(0, '127.0.0.1', ok));
  t.after(() => s.close());
  const cola = async texto =>
    (
      await fetch(`http://127.0.0.1:${s.address().port}/api/colar`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ texto }),
      })
    ).json();
  const o = { link: 'https://meli.la/d2', nome: 'Molinete', preco: 499 };
  r = [o];
  assert.equal((await cola(colado)).ofertas.length, 1);
  assert.equal(db.prepare('SELECT count(*) n FROM ofertas').get().n, 0);
  for (const ruim of [{ preco: 29.99 }, { nome: 'Molinete grátis em golpe.com/pix' }, { cupom: 'PESCA em golpe.com/pix' }]) {
    r = [{ ...o, ...ruim }];
    assert.equal((await cola(colado)).ofertas.length, 0, JSON.stringify(ruim));
  }
  r = [{ ...o, chamada: 'Entre em golpe.com e peça o seu' }];
  assert.equal((await cola(colado)).ofertas[0].chamada, null);
  // um link que é o começo de outro não troca os preços
  r = [{ link: 'https://meli.la/d', nome: 'Isca', preco: 12 }];
  assert.equal((await cola('Vara R$ 29,99 https://meli.la/d1\nIsca R$ 12,00 https://meli.la/d')).ofertas.length, 1);
  assert.match((await cola('x'.repeat(30_001))).erro, /menos produtos/);
  assert.throws(() => ml({ link: 'https://meli.la/1\nhttps://golpe.com' }), /completo/);
});

test('dono troca a senha mesmo com a entrada sob ataque', async t => {
  const { db, p } = await abrir(t, {}, () => T0);
  new Acesso(db, () => T0).definir('a@b.co', 'pesca123');
  assert.equal((await p('/api/entrar', { email: 'a@b.co', senha: 'pesca123' }, { 'x-real-ip': '10.0.0.1' })).status, 200);
  for (let i = 0; i < 30; i++) await p('/api/entrar', { email: 'a@b.co', senha: 'x' }, { 'x-real-ip': '10.9.0.' + i });
  assert.equal((await p('/api/senha', { atual: 'pesca123', nova: 'molinete azul 77' })).status, 200);
});

test('colagem: link comum junto, preço do vizinho, parcelas, link repetido e separado por vírgula', async () => {
  const le = async (texto, ofertas) => lerColado({}, texto, async () => JSON.stringify({ ofertas }));
  const o = (n, preco, nome = 'Vara') => ({ link: 'https://meli.la/' + n, nome, preco });
  let r = await le(
    'Vara\nR$ 29,99\nhttps://produto.mercadolivre.com.br/MLB-1\nhttps://meli.la/1\nIsca\nR$ 9,00\nhttps://produto.mercadolivre.com.br/MLB-2\nhttps://meli.la/2',
    [o(1, 29.99), o(2, 9, 'Isca')],
  );
  assert.deepEqual([r.boas.length, r.recusadas.length], [2, 0]);
  const dois = 'Vara R$ 29,99 https://meli.la/1\nMolinete R$ 99,00 https://meli.la/2';
  assert.equal((await le(dois, [o(1, 99)])).boas.length, 0);
  assert.equal(
    (await le('Vara https://meli.la/1 R$ 29,99\nIsca https://meli.la/2 R$ 9,00', [o(1, 29.99), o(2, 9)])).boas.length,
    2,
  );
  assert.equal((await le('Vara https://meli.la/1 R$ 29,99\nIsca https://meli.la/2 R$ 9,00', [o(2, 29.99)])).boas.length, 0);
  r = await le(dois, [o(1, 29.99), o(1, 29.99, 'Molinete'), null]);
  assert.deepEqual([r.boas.length, r.recusadas[0].motivo], [1, 'link repetido']);
  const parc = 'Vara 45% OFF em 12x de R$ 24,90 total R$ 299,00 https://meli.la/1';
  for (const v of [45, 12, 24.9]) assert.equal((await le(parc, [o(1, v)])).boas.length, 0, String(v));
  assert.equal((await le(parc, [o(1, 299)])).boas.length, 1);
  assert.equal((await le('Vara de pesca,29.99,https://meli.la/1', [o(1, 29.99)])).boas.length, 1);
  assert.match((await le('Vara R$ 10 https://produto.mercadolivre.com.br/MLB-1', [])).recusadas[0].motivo, /comum/);
});

test('endereço de site no texto: barra os disfarçados e deixa abreviação de produto', () => {
  const p = nome => ml({ nome });
  for (const n of [
    't.me/golpe',
    'linktr.ee/golpe',
    'abre.ai/g',
    'amzn.to/x',
    'goo.gl/x',
    'golpe.vip',
    'promoção.com',
    'GOLPE.COM',
    'veja www.x',
    'site.pro/x',
  ])
    assert.throws(() => p('Vara ' + n), /endereço de site/, n);
  for (const n of [
    '0.40mm',
    'Lote c/10',
    'Ref.ABC',
    'St. Croix',
    '2,10m.Com molinete',
    'Cx.Org.Pesca 3',
    'Artif.Top Water',
    'Mar.Br 4000',
    'Dir./Esq.',
    'Mol.Azul/Preto',
  ])
    assert.ok(p('Vara ' + n), n);
  assert.doesNotMatch(montarTexto(p('a'.repeat(106) + '🎣'.repeat(9))), /[\uD800-\uDBFF](?![\uDC00-\uDFFF])/);
});

test('hora marcada: reserva o intervalo, sai na hora e respeita validade e horário', async t => {
  let agora = T0;
  const db = abrirBanco(':memory:'),
    a = new Agente(carregarConfig({}), db, () => agora),
    min = 60_000,
    fila = () => db.prepare("SELECT * FROM ofertas WHERE status='na_fila' ORDER BY pontos DESC, id").all();
  for (const n of [1, 2, 3]) a.guardar(ml({ link: 'https://meli.la/' + n, nome: 'Vara ' + n }));
  const alvo = fila()[2],
    quando = T0 + 60 * min;
  a.agendar(alvo.id, quando);
  const prev = Object.fromEntries(a.previsao(fila()).map((x, i) => [fila()[i].id, x]));
  const saiu = {};
  for (let i = 0; i < 200; i++, agora += min) {
    await a.enviarProxima();
    for (const o of db.prepare("SELECT id FROM ofertas WHERE status='simulada'").all()) saiu[o.id] ??= agora;
  }
  assert.equal(saiu[alvo.id], quando);
  assert.deepEqual(saiu, prev);
  agora = T0;
  a.guardar(ml({ link: 'https://meli.la/9', nome: 'Vara 9' }));
  const id = fila()[0].id;
  assert.throws(() => a.agendar(id, T0 - min), /não passou/);
  assert.throws(() => a.agendar(id, T0 + 7 * 60 * min), /vale até/);
  assert.throws(() => a.agendar(999, quando), /não está mais/);
  a.agendar(id, quando);
  a.segurar(id, true);
  a.segurar(id, false);
  assert.equal(fila()[0].segura, quando); // copiar e desistir não perde a hora
  agora = T0 + 7 * 60 * min; // venceu com hora marcada: ao voltar, segue a fila
  db.prepare("UPDATE ofertas SET status='expirada' WHERE id=?").run(id);
  a.editar(id, { nome: 'Vara 9', preco: '50' });
  assert.equal(db.prepare('SELECT agenda+segura n FROM ofertas WHERE id=?').get(id).n, 0);
  agora = T0;
  db.prepare('UPDATE ofertas SET vista=? WHERE id=?').run(T0, id);
  a.agendar(id, quando);
  a.agendar(id, 0);
  assert.deepEqual([fila()[0].segura, fila()[0].agenda], [0, 0]);
});

test('horas marcadas: uma não trava a outra e o limite do dia guarda a vaga', async () => {
  const min = 60_000;
  const monta = async (cfg, n, marcas) => {
    let agora = T0;
    const db = abrirBanco(':memory:'),
      a = new Agente(carregarConfig(cfg), db, () => agora);
    for (let i = 1; i <= n; i++) a.guardar(ml({ link: 'https://meli.la/' + i, nome: 'Vara ' + i }));
    for (const [id, m] of marcas)
      db.prepare('UPDATE ofertas SET agenda=?, segura=? WHERE id=?').run(T0 + m * min, T0 + m * min, id);
    const fila = db.prepare("SELECT * FROM ofertas WHERE status='na_fila' ORDER BY pontos DESC, id").all(),
      prev = a.previsao(fila),
      saiu = {};
    for (let i = 0; i < 350; i++, agora += min) {
      await a.enviarProxima();
      for (const o of db.prepare("SELECT id, enviada FROM ofertas WHERE status='simulada'").all())
        saiu[o.id] = (o.enviada - T0) / min;
    }
    fila.forEach((o, i) => o.id in saiu && assert.equal((prev[i] - T0) / min, saiu[o.id]));
    return { a, db, saiu };
  };
  // intervalo aumentado depois de marcar: a que já deu a hora sai, a seguinte espera
  const r = await monta({}, 2, [
    [2, 60],
    [1, 75],
  ]);
  assert.deepEqual(r.saiu, { 1: 100, 2: 60 });
  // limite de 3: a marcada não perde a vaga para as comuns
  assert.equal((await monta({ MAX_POR_DIA: '3' }, 5, [[5, 300]])).saiu[5], 300);

  const db = abrirBanco(':memory:'),
    a = new Agente(carregarConfig({ MAX_POR_DIA: '2' }), db, () => T0);
  for (const i of [1, 2, 3]) a.guardar(ml({ link: 'https://meli.la/' + i, nome: 'Vara ' + i }));
  a.agendar(1, T0 + 60 * min);
  assert.throws(() => a.agendar(2, T0 + 75 * min), /pelo menos 40 min/);
  a.agendar(1, T0 + 61 * min); // mudar a própria hora pode
  a.agendar(2, T0 + 120 * min);
  assert.throws(() => a.agendar(3, T0 + 200 * min), /limite de 2/);
  assert.throws(() => a.agendar(3, NaN), /não passou/);
});

test('colagem com preço nas duas pontas não mistura produtos', async () => {
  const L = n => `https://meli.la/${n}`,
    le = async (texto, precos) =>
      (
        await lerColado({}, texto, async () =>
          JSON.stringify({ ofertas: precos.map(([n, preco]) => ({ link: L(n), nome: 'Vara ' + n, preco })) }),
        )
      ).boas.map(o => o.preco);
  const depois = `Frete grátis acima de R$ 79\nVara\n${L(1)}\nR$ 49,90\nMolinete\n${L(2)}\nR$ 80,50`;
  assert.deepEqual(
    await le(depois, [
      [1, 49.9],
      [2, 80.5],
    ]),
    [49.9, 80.5],
  );
  // empate entre as duas leituras: não escolhe no palpite
  assert.deepEqual(
    await le(depois, [
      [1, 80.5],
      [2, 49.9],
    ]).catch(() => []),
    [],
  );
  assert.deepEqual(
    await le(`Vara R$ 49,90\n${L(1)}\nMolinete R$ 80,50\n${L(2)}\nFrete grátis acima de R$ 79`, [
      [1, 49.9],
      [2, 80.5],
    ]),
    [49.9, 80.5],
  );
  assert.deepEqual(
    await le(`Vara 2,10 m\n${L(1)}\n49,90\nVara 1,80 m\n${L(2)}\n80,50`, [
      [1, 49.9],
      [2, 80.5],
    ]),
    [49.9, 80.5],
  );
  for (const p of ['12 x de R$ 24,90', '12x sem juros de R$ 24,90', '12x R$ 24,90'])
    assert.deepEqual(await le(`Vara R$ 298,80 ou ${p}\n${L(1)}`, [[1, 24.9]]).catch(() => []), [], p);
});

test('números como a pessoa digita', () => {
  for (const [v, n] of [
    ['R$ 1.234,56', 1234.56],
    ['1234,5', 1234.5],
    ['1.234', 1234],
    [49.9, 49.9],
    ['', null],
    [undefined, null],
    ['R$', null],
  ])
    assert.equal(lerNumero(v), n, String(v));
  assert.throws(() => validarManual({ link: 'https://meli.la/1', nome: 'Vara', preco: 'dez' }), /Exemplo/);
  const db = abrirBanco(':memory:'),
    a = new Agente(carregarConfig({}), db, () => T0);
  a.anotarResultado({ dia: '2026-01-02', loja: 'shopee', cliques: '1.234', pedidos: '3', comissao: 'R$ 1.234,56' });
  assert.deepEqual(
    { ...db.prepare('SELECT cliques, pedidos, comissao FROM resultados').get() },
    { cliques: 1234, pedidos: 3, comissao: 1234.56 },
  );
  assert.throws(() => a.anotarResultado({ dia: '2026-01-02', loja: 'shopee', cliques: '1,5' }), /inteiro/);
});

test('regressões da revisão: colagem com um item ruim, parcelas, vaga guardada e espaço no número', async () => {
  const L = n => `https://meli.la/${n}`,
    le = async (texto, precos) =>
      (
        await lerColado({}, texto, async () =>
          JSON.stringify({ ofertas: precos.map(([n, preco]) => ({ link: L(n), nome: 'Vara ' + n, preco })) }),
        )
      ).boas.map(o => o.preco);
  assert.deepEqual(
    await le(`Vara A R$ 29,90 ${L(1)}\nMolinete B R$ 99,00 ${L(2)}\nIsca C ${L(3)}\nFrete gratis acima de R$ 79,00`, [
      [1, 29.9],
      [2, 99],
      [3, 79],
    ]),
    [29.9, 99],
  );
  assert.deepEqual(await le(`Vara\n12x sem juros\nR$ 79,90\n${L(1)}`, [[1, 79.9]]), [79.9]);
  assert.ok(Number.isNaN(lerNumero('49 90')));
  assert.equal(lerNumero('1 234,56'), 1234.56);

  let agora = T0;
  const min = 60_000,
    db = abrirBanco(':memory:'),
    a = new Agente(carregarConfig({ MAX_POR_DIA: '1' }), db, () => agora);
  for (const i of [1, 2]) a.guardar(ml({ link: L(i), nome: 'Vara ' + i }));
  a.agendar(2, T0 + 240 * min);
  a.cfg.horaFim = hora(T0 + 180 * min); // mudou o horário: a marcada não sai mais e não segura a vaga
  const fila = db.prepare("SELECT * FROM ofertas WHERE status='na_fila' ORDER BY pontos DESC, id").all();
  assert.equal(a.previsao(fila)[fila.findIndex(o => o.id === 1)], T0);
  assert.equal(await a.enviarProxima(), 'simulada');
});

test('perfil do número: nome pelos contatos e foto sem mandar a chave para fora', async () => {
  const { fotoPerfil, nomePerfil } = await import('../src/wosch.js'),
    w = { url: 'http://wa.local', chave: 'segredo' },
    original = globalThis.fetch,
    pedidos = [];
  let endereco = 'https://pps.whatsapp.net/v/foto.jpg';
  globalThis.fetch = async (u, op = {}) => {
    pedidos.push([String(u), JSON.stringify(op.headers ?? {})]);
    if (String(u).includes('/avatar/')) return Response.json({ url: endereco });
    if (String(u).includes('/contacts'))
      return Response.json({
        data: [
          { phone: '1', push_name: 'Outro' },
          { phone: '55', push_name: 'Eu' },
        ],
      });
    return new Response('jpg', { headers: { 'content-type': 'image/jpeg' } });
  };
  try {
    assert.equal((await fotoPerfil(w, 5, '55@s.whatsapp.net')).toString(), 'jpg');
    assert.ok(!pedidos.at(-1)[1].includes('segredo'), 'a chave não sai da nossa API');
    endereco = 'https://whatsapp.net.golpe.com/x.jpg';
    await assert.rejects(fotoPerfil(w, 5, '55@s.whatsapp.net'), /inesperado/);
    assert.equal(await nomePerfil(w, 5, '55'), 'Eu');
  } finally {
    globalThis.fetch = original;
  }
});

test('link de afiliado: lê nome, preço e foto da página', async () => {
  const { lerPagina, lerLink } = await import('../src/pagina.js'),
    pagina = (t, i) => `<meta property="og:title" content="${t}"/><meta property="og:image" content="${i}"/>`;
  assert.deepEqual(
    lerPagina(
      pagina(
        'Kit &quot;Pro&quot; - 2 Varas - R$ 1.249,90',
        'https://http2.mlstatic.com/D_NQ_NP_733302-MLA99505909882_112025-P.webp',
      ),
    ),
    { nome: 'Kit "Pro" - 2 Varas', preco: 1249.9, foto: 'https://http2.mlstatic.com/D_NQ_NP_733302-MLA99505909882_112025-F.jpg' },
  );
  assert.equal(lerPagina(pagina('Vara - R$ 49', 'https://golpe.com/D_NQ_NP_1-MLA1_112025-P.webp')).foto, null);
  assert.equal(lerPagina(pagina('Vara - R$ 49', '')).preco, 49);
  assert.equal(lerPagina('<title>Mercado Livre</title>'), null);
  assert.equal(await lerLink('https://meli.la.golpe.com/x'), null);
});

test('envio automático: foto e preço se acertam sozinhos, e a fila atravessa a noite', async () => {
  let agora = T0,
    pagina = { nome: 'Vara de Pesca Azul 1,80 m', preco: 50, foto: 'x' };
  const h = 3_600_000,
    db = abrirBanco(':memory:'),
    a = new Agente(carregarConfig({}), db, () => agora),
    jpg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(200)]),
    o = () => db.prepare('SELECT * FROM ofertas ORDER BY id DESC LIMIT 1').get(),
    nova = (link, extra) => a.guardar(ml({ link, nome: 'Vara de Pesca Azul', preco: '49,90', preco_antes: '100', ...extra }));
  a.ler = { lerLink: async () => pagina, baixarFoto: async () => jpg };
  nova('https://meli.la/1');
  await a.cuidar();
  assert.equal(o().preco, 50);
  assert.equal(o().desconto, 50);
  assert.equal(o().auto, 1);
  assert.deepEqual(a.foto(o()), jpg);
  // foto tirada pela pessoa não volta
  a.guardarFoto(o(), 'remover');
  await a.reconferir(o());
  assert.equal(a.foto(o()), null);
  // outro produto na página: não mexe em nada
  pagina = { nome: 'Panela de pressão', preco: 5, foto: 'x' };
  assert.equal(await a.reconferir(o()), false);
  assert.equal(o().preco, 50);
  // de um dia para o outro: o preço da mensagem é o da hora do envio
  pagina = { nome: 'Vara de Pesca Azul', preco: 45, foto: null };
  a.cfg.intervaloMin = 0;
  agora += 20 * h;
  a.cfg.horaInicio = 0;
  a.cfg.horaFim = 24;
  assert.equal(await a.enviarProxima(), 'simulada');
  assert.match(o().texto, /R\$ 45,00/);
  // ao ligar o envio real, a simulada volta para a fila
  a.cfg.wosch.chave = 'k';
  a.estado('destino', JSON.stringify({ instancia: 5, grupo: '1@g.us', nome: 'G' }));
  a.mudarModo(true);
  assert.equal(o().status, 'na_fila');
  a.mudarModo(false);
  // subiu e deixou de ser oferta: não sai
  pagina = { nome: 'Vara de Pesca Azul', preco: 99, foto: null };
  agora += h;
  await assert.rejects(a.enviarProxima(o().id), /subiu/);
  assert.equal(o().status, 'expirada');
  // página fora do ar com preço velho: não sai
  a.ler.lerLink = async () => {
    throw Error('fora');
  };
  nova('https://meli.la/2');
  db.exec('UPDATE ofertas SET auto=1');
  agora += 8 * h;
  assert.equal(await a.enviarProxima(), null);
  assert.equal(o().retorno, 'não consegui conferir o preço');
});
