// Abre o painel num Chrome sem janela e percorre as telas: npm run test:tela
// Banco na memória e Wosch WA falsa. Nada sai da máquina.
import assert from 'node:assert/strict';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { carregarConfig } from '../src/config.js';
import { abrirBanco } from '../src/db.js';
import { Agente } from '../src/agente.js';
import { Acesso } from '../src/acesso.js';
import { criarPainel } from '../src/painel.js';
import { validarManual } from '../src/ofertas.js';

const chrome = [
  process.env.CHROME,
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
].find(c => c && existsSync(c));
if (!chrome) {
  console.log('Chrome não encontrado. Defina CHROME=/caminho.');
  process.exit(1);
}
const ouvir = s => new Promise(ok => s.listen(0, '127.0.0.1', () => ok(`http://127.0.0.1:${s.address().port}`)));
const espera = ms => new Promise(ok => setTimeout(ok, ms));

let situacao = 'connected';
const wosch = http.createServer((q, r) => {
  r.setHeader('content-type', 'application/json');
  r.end(
    JSON.stringify(
      q.url.endsWith('/instances') ? { data: [{ id: 5, name: 'x', status: situacao, groups: 1 }] } : { status: situacao },
    ),
  );
});
const cfg = carregarConfig({ WOSCH_URL: await ouvir(wosch), WOSCH_API_KEY: 'k', ML_APP_ID: '1', ML_SECRET: 's' });
cfg.ml.url = cfg.wosch.url;
const db = abrirBanco(':memory:'),
  agente = new Agente(cfg, db);
new Acesso(db).definir('teste@exemplo.com', 'uma frase comprida');
db.prepare('INSERT INTO numeros VALUES (5,?,1)').run('Ofertas');
for (let i = 0; i < 6; i++)
  agente.guardar(
    validarManual({
      link: `https://meli.la/${i}`,
      nome: `Vara de pesca número ${i} com nome bem comprido`,
      preco: '1.299,90',
      preco_antes: '1.899,90',
    }),
  );
await agente.enviarProxima(); // simulada: preenche o histórico
agente.estado(
  'ml_conta',
  JSON.stringify({ acesso: 'a', renova: 'r', usuario: 1, apelido: 'LOJA', vence: Date.now() + 3_600_000 }),
);
const colado =
  'Vara Colada R$ 29,99 https://meli.la/col1\nMolinete Colado R$ 99,00 https://meli.la/col2\nPanela https://meli.la/col3';
const agenteFalso = async () =>
  JSON.stringify({
    ofertas: [
      { link: 'https://meli.la/col1', nome: 'Vara Colada', preco: 29.99 },
      { link: 'https://meli.la/col2', nome: 'Molinete Colado', preco: 99 },
    ],
  });
const painel = criarPainel(cfg, db, agente, agenteFalso),
  base = await ouvir(painel);

const perfil = mkdtempSync(join(tmpdir(), 'radar-tela-'));
const p = spawn(
  chrome,
  ['--headless=new', '--hide-scrollbars', '--remote-debugging-port=0', '--no-first-run', `--user-data-dir=${perfil}`, 'about:blank'],
  {
    stdio: ['ignore', 'ignore', 'pipe'],
  },
);
let falhou = false;
try {
  const porta = await new Promise((ok, nao) => {
    let t = '';
    p.stderr.on('data', d => {
      t += d;
      const m = t.match(/ws:\/\/127\.0\.0\.1:(\d+)/);
      if (m) ok(m[1]);
    });
    setTimeout(() => nao(new Error('o Chrome não abriu')), 20_000).unref();
  });
  const alvo = (await (await fetch(`http://127.0.0.1:${porta}/json`)).json()).find(x => x.type === 'page');
  const ws = new WebSocket(alvo.webSocketDebuggerUrl);
  await new Promise(ok => (ws.onopen = ok));
  let n = 0;
  const pedidos = new Map(),
    erros = [];
  ws.onmessage = ({ data }) => {
    const m = JSON.parse(data);
    if (m.id) pedidos.get(m.id)?.(m.result ?? { erro: m.error });
    if (m.method === 'Runtime.exceptionThrown')
      erros.push(m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text);
  };
  const cdp = (method, params = {}) =>
    new Promise(ok => (pedidos.set(++n, ok), ws.send(JSON.stringify({ id: n, method, params }))));
  const js = async expression => {
    const r = await cdp('Runtime.evaluate', {
      expression: `(async()=>{${expression}})()`,
      awaitPromise: true,
      returnByValue: true,
    });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? 'erro na página');
    return r.result?.value;
  };
  const ate = async (cond, oque) => {
    for (let i = 0; i < 200; i++, await espera(30)) if (await js(`return !!(${cond})`).catch(() => false)) return;
    throw new Error(`não aconteceu: ${oque}`);
  };
  await cdp('Runtime.enable');
  await cdp('Page.enable');
  await cdp('Page.navigate', { url: base + '/' });
  await ate(`document.readyState==='complete' && document.querySelector('#f')`, 'tela de entrada');
  await js(
    `const f=document.querySelector('#f');f.email.value='teste@exemplo.com';f.senha.value='uma frase comprida';f.requestSubmit()`,
  );
  await ate(`document.querySelector('#tela h1')`, 'entrar no painel');

  // visíveis na página e contraste mínimo de leitura (WCAG AA) sobre fundo liso
  await js(`
    window.ve = q => [...document.querySelectorAll(q)].filter(e => e.offsetParent);
    const cor = c => { const m = c.match(/[\\d.]+/g)?.map(Number); return m && { r: m.slice(0, 3), a: m[3] ?? 1 }; };
    const luz = r => r.map(v => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)).reduce((s, v, i) => s + v * [0.2126, 0.7152, 0.0722][i], 0);
    window.apagados = () => ve('#tela *, nav *').filter(e => [...e.childNodes].some(n => n.nodeType === 3 && n.data.trim())).flatMap(e => {
      const est = getComputedStyle(e);
      let f = e;
      for (; f; f = f.parentElement) { const g = getComputedStyle(f); if (g.backgroundImage !== 'none') return []; if (cor(g.backgroundColor)?.a === 1) break; }
      const a = luz(cor(est.color)?.r ?? [0, 0, 0]), b = luz(f ? cor(getComputedStyle(f).backgroundColor).r : [255, 255, 255]);
      const c = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05), grande = parseFloat(est.fontSize) >= 24;
      return c < (grande ? 3 : 4.5) ? [e.textContent.trim().slice(0, 30) + ' ' + c.toFixed(1)] : [];
    });`);

  for (const [largura, altura] of [
    [1920, 1080],
    [320, 640],
    [375, 812],
    [768, 1024],
    [900, 1000],
    [1280, 850],
  ]) {
    await cdp('Emulation.setDeviceMetricsOverride', {
      width: largura,
      height: altura,
      deviceScaleFactor: 1,
      mobile: largura < 768,
    });
    for (const tela of [
      'inicio',
      'pesquisar',
      'ofertas/sug',
      'ofertas/fila',
      'ofertas/nova',
      'ofertas/hist',
      'whatsapp',
      'relatorios',
      'ajustes',
    ]) {
      await js(`location.hash='${tela}'`);
      await ate(`document.querySelector('#tela h1')&&!document.querySelector('#tela .roda')`, `${tela} em ${largura}px`);
      await espera(40);
      const r =
        await js(`return {larg:document.documentElement.scrollWidth,h1:document.querySelectorAll('#tela h1').length,roda:!!document.querySelector('#tela .roda'),
        falha:document.querySelector('#tela').innerText.includes('Não deu'),mudos:[...document.querySelectorAll('button,a,input:not([type=hidden]):not([hidden]),select,textarea')].filter(e=>e.offsetParent&&!(e.textContent.trim()||e.ariaLabel||e.title||e.labels?.length)).length,
        zoom:innerWidth<800?ve('input:not([type=checkbox]):not([type=file]),select,textarea').filter(e=>parseFloat(getComputedStyle(e).fontSize)<16).map(e=>e.name):[],
        dedo:innerWidth<800?ve('#tela button,nav a,.abas a').filter(e=>e.getBoundingClientRect().height<36).map(e=>e.textContent.trim()):[],
        apagado:apagados()}`);
      assert.deepEqual(
        r,
        { larg: largura, h1: 1, roda: false, falha: false, mudos: 0, zoom: [], dedo: [], apagado: [] },
        `${tela} em ${largura}px`,
      );
    }
  }
  const clica = t =>
    js(
      `const b=[...document.querySelectorAll('dialog[open] button, #tela button, #aviso button')].find(b=>b.textContent.trim()==='${t}'&&!b.disabled);if(!b)throw Error('sem o botão ${t}');b.click()`,
    );
  const aviso = t => ate(`document.querySelector('#aviso').textContent.includes('${t}')`, t);
  const fila = () => db.prepare("SELECT count(*) n FROM ofertas WHERE status='na_fila'").get().n;
  await js(`location.hash='ofertas/fila'`);
  await ate(`document.querySelectorAll('.prod').length===5`, 'fila com 5');
  await clica('Descartar');
  await aviso('Oferta descartada');
  assert.equal(fila(), 4);
  await clica('Desfazer');
  await ate(`document.querySelectorAll('.prod').length===5`, 'desfazer');
  await clica('Editar');
  await ate(`document.querySelector('dialog[open] .zap')`, 'prévia ao editar');
  await js(
    `document.querySelector('dialog[open] form').preco.value='999,00';document.querySelector('dialog[open] form').requestSubmit()`,
  );
  await aviso('Oferta na fila');
  assert.ok(db.prepare("SELECT 1 FROM ofertas WHERE preco=999 AND status='na_fila'").get());
  await js(`location.hash='ofertas/nova'`);
  await ate(`document.querySelector('form.lado')`, 'formulário');
  await js(
    `const f=document.querySelector('form.lado');f.link.value='https://meli.la/nova';f.nome.value='Isca';f.preco.value='10';f.requestSubmit()`,
  );
  await ate(`document.querySelector('form.lado').link.value===''`, 'oferta adicionada');
  assert.equal(fila(), 6);
  await js(`location.hash='ajustes'`);
  await ate(`document.querySelector('[name=rodape]')`, 'ajustes');
  await js(`const f=document.querySelector('[name=rodape]').form;f.rodape.value='Boa pescaria';f.requestSubmit()`);
  await ate(`document.querySelector('.msg').textContent==='Ajustes salvos.'`, 'salvar ajustes');
  // atualização automática: foco e mensagem aberta seguem a oferta, não a posição
  await js(`location.hash='ofertas/fila'`);
  await ate(`document.querySelectorAll('.prod').length===6`, 'fila com 6');
  const ids = await js(`return [...document.querySelectorAll('.prod')].map(a=>a.dataset.id)`);
  await js(
    `const c=document.querySelector('[data-id="${ids[3]}"]');c.querySelector('details').open=true;[...c.querySelectorAll('button')].find(b=>b.textContent==='Descartar').focus()`,
  );
  db.prepare("UPDATE ofertas SET status='enviada', enviada=? WHERE id=?").run(Date.now(), Number(ids[1]));
  await js(`dispatchEvent(new Event('online'))`);
  await ate(`document.querySelectorAll('.prod').length===5`, 'atualizar sozinha');
  assert.deepEqual(
    await js(
      `return [document.activeElement.closest('[data-id]')?.dataset.id,document.activeElement.textContent,[...document.querySelectorAll('.prod details[open]')].map(d=>d.closest('[data-id]').dataset.id).join()]`,
    ),
    [ids[3], 'Descartar', ids[3]],
  );
  // aviso continua visível depois que a confirmação fecha
  await clica('Simular agora');
  await ate(`document.querySelector('dialog[open]')`, 'confirmação');
  await clica('Simular');
  await aviso('Simulada');
  await ate(
    `!document.querySelector('dialog[open]')&&document.querySelector('#aviso').getBoundingClientRect().width>50`,
    'aviso visível',
  );
  // desfazer não apaga o que está sendo digitado
  await clica('Descartar');
  await aviso('Oferta descartada');
  await js(`location.hash='ofertas/nova'`);
  await ate(`document.querySelector('form.lado')`, 'formulário');
  await js(`document.querySelector('form.lado').nome.value='Digitando'`);
  const antes = fila();
  await clica('Desfazer');
  for (let i = 0; i < 30 && fila() === antes; i++) await espera(50);
  await espera(300);
  assert.equal(fila(), antes + 1);
  assert.equal(await js(`return document.querySelector('form.lado').nome.value`), 'Digitando');
  // rede lenta: o que termina depois não mexe na janela nem na lista de agora
  await js(
    `window.atraso={};const f=fetch;window.fetch=async(u,o)=>{const r=await f(u,o);const k=Object.keys(atraso).find(k=>String(u).includes(k));if(k){const ms=atraso[k];delete atraso[k];await new Promise(k=>setTimeout(k,ms))}return r}`,
  );
  await js(`location.hash='ofertas/fila'`);
  await ate(`document.querySelectorAll('.prod').length>2`, 'fila');
  await js(`atraso['api/enviar']=1200`);
  await clica('Simular agora');
  await ate(`document.querySelector('dialog[open]')`, 'confirmação');
  await clica('Simular');
  await js(`document.querySelector('#janela').close()`); // tecla Esc
  await clica('Editar');
  await ate(`document.querySelector('dialog form.lado')`, 'janela de edição');
  await js(`document.querySelector('dialog form.lado').nome.value='Digitando 2'`);
  await aviso('Simulada');
  await espera(300);
  assert.equal(await js(`return document.querySelector('dialog[open] form.lado')?.nome.value`), 'Digitando 2');
  // Voltar do celular fecha a janela
  await js(`location.hash='ofertas/sug'`);
  await ate(`!document.querySelector('dialog[open]')`, 'fechar ao trocar de tela');
  await js(`location.hash='ofertas/fila'`);
  await espera(300);
  // resposta atrasada não traz de volta o que foi descartado
  const cartoes = await js(
    `atraso['api/estado']=900;dispatchEvent(new Event('online'));return document.querySelectorAll('.prod').length`,
  );
  await espera(150);
  await clica('Descartar');
  await ate(`document.querySelectorAll('.prod').length===${cartoes - 1}`, 'descartar');
  await espera(1100);
  assert.equal(await js(`return document.querySelectorAll('.prod').length`), cartoes - 1);

  // colar vários: nada entra na fila sem conferir, e erro em um não perde os outros
  await js(`location.hash='ofertas/nova'`);
  await ate(`document.querySelector('[name=texto]')`, 'colar vários');
  const antesColar = fila();
  await js(`const c=document.querySelector('[name=texto]');c.value=${JSON.stringify(colado)};c.form.requestSubmit()`);
  await ate(`document.querySelectorAll('dialog[open] .conf').length===2`, 'conferência da colagem');
  assert.equal(fila(), antesColar);
  assert.ok(
    await js(
      `const d=document.querySelector('#janela');return d.innerText.includes('1 ficou de fora')&&d.scrollWidth<=d.clientWidth`,
    ),
  );
  await js(`document.querySelectorAll('.conf')[1].preco.value=''`);
  await clica('Pôr na fila');
  await ate(`document.querySelector('dialog[open] .conf .msg').textContent.includes('preço')`, 'erro no lugar certo');
  assert.equal(fila(), antesColar + 1);
  await js(`document.querySelector('.conf').preco.value='99'`);
  await clica('Pôr na fila');
  await ate(`!document.querySelector('dialog[open]')`, 'fechar a conferência');
  assert.equal(fila(), antesColar + 2);

  // pesquisa sem a API: abre na loja com o termo certo
  cfg.ml.appId = '';
  await js(`location.hash='inicio'`);
  await js(`dispatchEvent(new Event('online'))`);
  await espera(400);
  await js(`location.hash='pesquisar'`);
  await ate(`document.querySelector('.atalhos button')`, 'pesquisas rápidas');
  await js(`const f=document.querySelector('form.busca');f.q.value='Vara & Isca';f.requestSubmit()`);
  await ate(`document.querySelectorAll('.lojas a[target=_blank]').length===2`, 'abrir nas lojas');
  assert.match(await js(`return document.querySelector('.lojas a').href`), /mercadolivre\.com\.br\/vara-%26-isca$/);
  cfg.ml.appId = '1';

  // vencidas: conferir todas de uma vez, só as marcadas voltam
  const venc = db.prepare(
    "INSERT INTO ofertas (loja,item,nome,link,preco,status,criada,vista) VALUES ('mercadolivre',?,?,?,40,'expirada',1,?)",
  );
  for (const n of ['v1', 'v2'])
    venc.run('https://meli.la/' + n, 'Vencida ' + n, 'https://meli.la/' + n, Date.now() - 8 * 3_600_000);
  await js(`location.hash='inicio'`);
  await js(`dispatchEvent(new Event('online'))`);
  await espera(400);
  await js(`location.hash='ofertas/fila'`);
  const antesVenc = fila();
  await clica('Conferir todas');
  await ate(`document.querySelectorAll('dialog[open] .conf').length>=2`, 'conferir vencidas');
  assert.equal(await js(`return document.querySelectorAll('.conf input[type=checkbox]:checked').length`), 0);
  await js(`document.querySelector('.conf input[type=checkbox]').click()`);
  await clica('Pôr na fila');
  await ate(`!document.querySelector('dialog[open]')`, 'fechar vencidas');
  assert.equal(fila(), antesVenc + 1);

  // marcar a hora de uma oferta
  await js(`location.hash='ofertas/fila'`);
  await ate(`document.querySelectorAll('.prod').length>2`, 'fila');
  await clica('Marcar');
  await ate(`document.querySelector('dialog[open] [name=hora]')?.value`, 'escolher hora');
  await js(`document.querySelector('#janela').close()`);

  // salvar a linha final atualiza as prévias, e tocar no link da tela atual leva de novo
  await js(`location.hash='ajustes/senha'`);
  await ate(`document.querySelectorAll('.modelo .zap').length===3`, 'modelos');
  await js(`const f=document.querySelector('[name=rodape]').form;f.rodape.value='Linha nova aqui';f.requestSubmit()`);
  await ate(
    `[...document.querySelectorAll('.modelo .zap')].every(z=>z.innerText.includes('Linha nova aqui'))`,
    'prévia com a linha nova',
  );
  await js(
    `scrollTo(0,0);document.activeElement.blur();const a=document.createElement('a');a.href='#ajustes/senha';document.querySelector('#tela').append(a);a.click()`,
  );
  await ate(`document.activeElement?.name==='atual'`, 'voltar para a troca de senha');

  // relatório: compara as lojas e encurta a tabela, sem cortar a lixeira no celular
  const nota = db.prepare('INSERT OR REPLACE INTO resultados VALUES (?,?,?,?,?)');
  for (let i = 1; i <= 14; i++)
    nota.run(
      new Date(Date.now() - i * 86_400_000).toISOString().slice(0, 10),
      i % 2 ? 'shopee' : 'mercadolivre',
      100 + i,
      i,
      1234.5,
    );
  await cdp('Emulation.setDeviceMetricsOverride', { width: 375, height: 812, deviceScaleFactor: 1, mobile: true });
  await js(`location.hash='inicio'`);
  await js(`location.hash='relatorios'`);
  await ate(`document.querySelectorAll('.comparar .trilho').length===2`, 'comparar lojas');
  assert.equal(await js(`return ve('.rola tbody tr').length`), 10);
  assert.ok(
    await js(`return (e=>e.scrollWidth<=e.clientWidth+1)(document.querySelector('.colloja').closest('.rola'))`),
    'tabela cortada no celular ' +
      (await js(
        `return document.querySelector('.colloja').closest('.rola').scrollWidth+'/'+document.querySelector('.colloja').closest('.rola').clientWidth`,
      )),
  );
  await js(`document.querySelector('.mais button').click()`);
  await ate(`ve('.rola tbody tr').length>=14`, 'ver todas');

  // senha provisória: em vez do envio real, o atalho para trocar a senha
  const acesso = agente.estado('acesso');
  agente.estado('acesso', JSON.stringify({ ...JSON.parse(acesso), fraca: true }));
  agente.estado('destino', JSON.stringify({ instancia: 1, grupo: '1@g.us', nome: 'Grupo' }));
  await js(`location.hash='inicio'`);
  await js(`dispatchEvent(new Event('online'))`);
  await ate(`document.querySelector('#tela .guia a[href="#ajustes/senha"]')`, 'passo da senha');
  await js(`location.hash='whatsapp'`);
  await ate(`[...document.querySelectorAll('#tela button')].some(b=>b.textContent.includes('Ligar envio'))`, 'botão de ligar');
  await clica('Ligar envio automático');
  await ate(`document.querySelector('#janela [name=nova]')`, 'troca da senha junto');
  await js(`document.querySelector('#janela').close()`);
  // nada conectado ainda: a tela mostra só o botão de conectar, inteiro, em qualquer tamanho
  const tinha = agente.estado('destino');
  agente.estado('destino', 'null');
  situacao = 'disconnected';
  for (const largura of [320, 375, 768, 1280]) {
    await cdp('Emulation.setDeviceMetricsOverride', { width: largura, height: 800, deviceScaleFactor: 1, mobile: largura < 700 });
    await js(`location.hash='pesquisar'`);
    await js(`dispatchEvent(new Event('online'))`);
    await espera(120);
    await js(`location.hash='whatsapp'`);
    await ate(`document.querySelector('.conecte button')`, 'botão de conectar o WhatsApp');
    const b = await js(
      `const r=document.querySelector('.conecte button').getBoundingClientRect();return [r.left,r.right,r.bottom]`,
    );
    assert.ok(b[0] >= 0 && b[1] <= largura && b[2] <= 800, `botão de conectar fora da tela em ${largura}px`);
    assert.ok(await js(`return document.documentElement.scrollWidth<=innerWidth`), `sobra para o lado em ${largura}px`);
  }
  situacao = 'connected';
  agente.estado('destino', tinha);
  await cdp('Emulation.setDeviceMetricsOverride', { width: 1280, height: 850, deviceScaleFactor: 1, mobile: false });
  await js(`location.hash='pesquisar'`);
  await js(`dispatchEvent(new Event('online'))`);
  await espera(120);
  await js(`location.hash='whatsapp'`);
  await ate(`document.querySelector('#tela').innerText.includes('Grupo')`, 'destino de volta');

  // o destino mudou por fora (outro aparelho): a tela acompanha sozinha
  const destino = agente.estado('destino');
  agente.estado('destino', JSON.stringify({ instancia: 1, grupo: '2@g.us', nome: 'Outro grupo' }));
  await js(`dispatchEvent(new Event('online'))`);
  await ate(`document.querySelector('#tela').innerText.includes('Outro grupo')`, 'destino trocado por fora');
  agente.estado('destino', destino);
  agente.estado('acesso', acesso);

  // nome sem espaço e valor alto não estouram a tela
  const longo = 'VaraTelescopicaCarbono'.repeat(4);
  db.prepare(
    "INSERT INTO ofertas (loja,item,nome,link,preco,status,criada,vista,enviada,texto) VALUES ('mercadolivre','https://meli.la/lg1',?,'https://meli.la/lg1',12345.67,'expirada',1,?,NULL,NULL),('mercadolivre','https://meli.la/lg2',?,'https://meli.la/lg2',12345.67,'verificar',1,1,?,'t')",
  ).run(longo, Date.now() - 7 * 3_600_000, longo, Date.now());
  agente.estado('destino', JSON.stringify({ instancia: 1, grupo: '1@g.us', nome: longo }));
  nota.run(new Date(Date.now() - 86_400_000).toISOString().slice(0, 10), 'shopee', 999, 9, 172839.38);
  for (const largura of [320, 375, 768, 1061, 1280]) {
    await cdp('Emulation.setDeviceMetricsOverride', { width: largura, height: 800, deviceScaleFactor: 1, mobile: largura < 800 });
    for (const tela of ['inicio', 'ofertas/fila', 'ofertas/hist', 'relatorios', 'whatsapp']) {
      await js(`location.hash='pesquisar'`);
      await js(`dispatchEvent(new Event('online'))`);
      await espera(60);
      await js(`location.hash='${tela}'`);
      await ate(`document.querySelector('#tela h1')&&!document.querySelector('#tela .roda')`, `${tela} com nome longo`);
      assert.deepEqual(
        await js(
          `return [document.documentElement.scrollWidth,...ve('.num').filter(e=>e.scrollWidth>e.clientWidth+1).map(e=>e.textContent),...ve('.hist').filter(e=>innerWidth<=640&&e.scrollWidth>e.parentElement.clientWidth+1).map(()=>'hist')]`,
        ),
        [largura],
        `${tela} em ${largura}px com nome longo`,
      );
    }
  }
  // motivo comprido ao lado do nome, no celular: o nome continua legível
  db.prepare(
    "UPDATE ofertas SET nome='Molinete Marine Sports Laser', retorno='A Wosch WA demorou demais para responder' WHERE item='https://meli.la/lg2'",
  ).run();
  for (const largura of [320, 375]) {
    await cdp('Emulation.setDeviceMetricsOverride', { width: largura, height: 800, deviceScaleFactor: 1, mobile: true });
    await js(`location.hash='pesquisar'`);
    await js(`dispatchEvent(new Event('online'))`);
    await espera(80);
    await js(`location.hash='ofertas/hist'`);
    await ate(`document.querySelector('.hist')?.innerText.includes('demorou demais')`, 'motivo no histórico');
    assert.ok(
      await js(`return ve('.hist td:nth-child(2)').every(e=>e.getBoundingClientRect().width>=100)`),
      `nome espremido no histórico em ${largura}px`,
    );
    assert.ok(
      await js(`return (e=>e.scrollWidth<=e.parentElement.clientWidth+1)(document.querySelector('.hist'))`),
      `histórico cortado em ${largura}px`,
    );
  }
  await cdp('Emulation.setDeviceMetricsOverride', { width: 1280, height: 850, deviceScaleFactor: 1, mobile: false });

  // a hora sugerida para a segunda oferta precisa ser aceita mesmo com a primeira já marcada
  const naFila = db.prepare("SELECT id FROM ofertas WHERE status='na_fila' LIMIT 2").all();
  if (naFila.length === 2) {
    const h = n =>
      Number(new Date(n).toLocaleTimeString('pt-BR', { hour: '2-digit', timeZone: 'America/Sao_Paulo' }).slice(0, 2));
    const livre = Math.ceil((Date.now() + 300_000) / 18e5) * 18e5;
    if (h(livre) >= cfg.horaInicio && h(livre + 3 * 18e5) < cfg.horaFim) {
      db.prepare('UPDATE ofertas SET agenda=?,segura=? WHERE id=?').run(livre, livre, naFila[0].id);
      await js(`location.hash='pesquisar'`);
      await js(`dispatchEvent(new Event('online'))`);
      await espera(150);
      await js(`location.hash='ofertas/fila'`);
      await js(
        `[...document.querySelectorAll('[data-id="${naFila[1].id}"] button')].find(b=>b.textContent.trim()==='Marcar').click()`,
      );
      await ate(`document.querySelector('#janela [name=hora]')`, 'janela de marcar');
      await js(`document.querySelector('#janela form').requestSubmit()`);
      await ate(`!document.querySelector('#janela').open`, 'hora sugerida aceita');
    }
  }

  // Esc: com texto digitado avisa, sem nada digitado fecha
  const esc = async () => {
    // sem um clique de verdade antes, o Chrome não deixa a página segurar o Esc
    for (const type of ['mousePressed', 'mouseReleased'])
      await cdp('Input.dispatchMouseEvent', { type, x: 640, y: 5, button: 'left', clickCount: 1 });
    for (const type of ['keyDown', 'keyUp'])
      await cdp('Input.dispatchKeyEvent', { type, key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    await espera(80);
    return js(`return document.querySelector('#janela').open`);
  };
  await js(`location.hash='ofertas/fila'`);
  await ate(`[...document.querySelectorAll('#tela button')].some(b=>b.textContent.trim()==='Editar')`, 'fila para editar');
  const abre = `[...document.querySelectorAll('#tela button')].find(b=>b.textContent.trim()==='Editar').click()`;
  await js(abre);
  await ate(`document.querySelector('#janela [name=nome]')`, 'editar');
  assert.equal(await esc(), false, 'Esc fecha quando nada mudou');
  await js(abre);
  await ate(`document.querySelector('#janela [name=nome]')`, 'editar de novo');
  await js(`document.querySelector('#janela [name=nome]').value='Outro nome'`);
  assert.equal(await esc(), true, 'Esc com texto digitado não fecha');
  await js(`document.querySelector('#janela').close()`);

  // colagem: fechar sem confirmar não perde o texto; aviso apagado não recebe teclado; aba troca sem perder o foco
  await js(`location.hash='ofertas/nova'`);
  await ate(`document.querySelector('[name=texto]')`, 'tela de colar');
  await js(`const f=document.querySelector('[name=texto]').form;f.texto.value=${JSON.stringify(colado)};f.requestSubmit()`);
  await ate(`document.querySelector('#janela').open`, 'conferir colagem');
  assert.match(await js(`return document.querySelector('#janela').ariaLabel`), /Confira/);
  await js(`document.querySelector('#janela').close()`);
  assert.equal(await js(`return document.querySelector('[name=texto]').value`), colado);
  await js(`document.querySelector('[name=texto]').value=''`);
  assert.equal(
    await js(
      `const a=document.querySelector('#aviso');a.className='';return new Promise(ok=>setTimeout(()=>ok(getComputedStyle(a).visibility),400))`,
    ),
    'hidden',
  );
  await js(`const b=[...document.querySelectorAll('.abas button')].at(-1);b.focus();b.click()`);
  await ate(`document.activeElement.matches('.abas [aria-pressed=true]')`, 'foco na aba');

  // histórico: procurar e ver mais antigas
  const hist = db.prepare(
    "INSERT INTO ofertas (loja,item,nome,link,preco,status,criada,vista,enviada,texto) VALUES ('mercadolivre',?,?,'https://meli.la/z',10,'enviada',1,1,?,'t')",
  );
  for (let i = 1; i <= 90; i++) hist.run('z' + i, i === 88 ? 'Caniço raro' : 'Antiga ' + i, Date.now() - i * 3_600_000);
  await js(`location.hash='inicio'`);
  await js(`dispatchEvent(new Event('online'))`);
  await espera(400);
  await js(`location.hash='ofertas/hist'`);
  await ate(`document.querySelectorAll('.hist tbody tr').length===60`, 'histórico com 60');
  await clica('Ver mais antigas');
  await ate(`document.querySelectorAll('.hist tbody tr').length>90`, 'mais antigas');
  await js(`const c=document.querySelector('.procura input');c.value='canico';c.dispatchEvent(new Event('input'))`);
  await ate(`document.querySelectorAll('.hist tbody tr').length===1`, 'procurar no histórico');
  await js(`const c=document.querySelector('.procura input');c.value='nada disso';c.dispatchEvent(new Event('input'))`);
  await ate(`document.querySelector('#tela').innerText.includes('Nenhuma oferta com')`, 'busca vazia');
  assert.deepEqual(erros, []);
  console.log('Telas conferidas em 6 tamanhos. Tudo certo.');
} catch (e) {
  falhou = true;
  console.error(e.message);
} finally {
  p.kill();
  await new Promise(ok => (p.exitCode !== null || p.signalCode ? ok() : p.once('exit', ok)));
  try {
    rmSync(perfil, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  } catch {
    // no Linux o Chrome ainda pode estar gravando; a pasta temporária não muda o resultado
  }
  process.exit(falhou ? 1 : 0);
}
