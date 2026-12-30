export const $ = s => document.querySelector(s);
export const h = (t, p = {}, ...f) => {
  const e = document.createElement(t);
  for (const [k, v] of Object.entries(p ?? {})) {
    if (v == null || v === false) continue;
    if (k in e && k !== 'list') e[k] = v;
    else e.setAttribute(k, v);
  }
  e.append(...f.flat(9).filter(x => x != null && x !== false));
  return e;
};
export const D = {
  inicio: 'M3 3h7v7H3zM14 3h7v7h-7zM14 14h7v7h-7zM3 14h7v7H3z',
  busca: 'M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16zM21 21l-4.3-4.3',
  ofertas: 'M12 2 2 7l10 5 10-5zM2 12l10 5 10-5M2 17l10 5 10-5',
  zap: 'M21 11.5a8.4 8.4 0 0 1-12.2 7.6L3 21l1.9-5.7A8.4 8.4 0 1 1 21 11.5z',
  graf: 'M4 20V10M10 20V4M16 20v-7M22 20H2',
  ajuste: 'M4 6h10M18 6h2M4 12h2M10 12h10M4 18h8M16 18h4M16 4v4M8 10v4M14 16v4',
  ok: 'M20 6 9 17l-5-5',
  mais: 'M12 5v14M5 12h14',
  seta: 'M7 17 17 7M8 7h9v9',
  pausa: 'M9 5v14M15 5v14',
  play: 'M7 4l13 8-13 8z',
  gira: 'M21 12a9 9 0 1 1-2.6-6.4M21 3v6h-6',
  alerta: 'M12 8v5M12 16.5v.1M10.3 3.9 2 18a2 2 0 0 0 1.7 3h16.6a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z',
  peixe: 'M2 12c4-6 10-7 15-2l5-4v12l-5-4c-5 5-11 4-15-2zM7 11v.1',
  cima: 'M12 19V5M5 12l7-7 7 7',
  copia: 'M9 9h11v11H9zM5 15H4V4h11v1',
  relogio: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM12 7v5l3 2',
  lapis: 'M4 20h4L19 9l-4-4L4 16zM13 7l4 4',
  lixo: 'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13',
  clip: 'M9 4h6v3H9zM7 5H5v16h14V5h-2',
};
export const ic = n => {
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'),
    p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  s.setAttribute('viewBox', '0 0 24 24');
  s.setAttribute('aria-hidden', 'true');
  p.setAttribute('d', D[n]);
  s.append(p);
  return s;
};
export const rs = v => Number(v).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
export const nu = v => Number(v).toLocaleString('pt-BR');
// Tudo no horário de Brasília, como no servidor, mesmo que o aparelho esteja em outro fuso.
const BR = 3 * 36e5,
  nDia = v => Math.floor((new Date(v) - BR) / 864e5),
  diasDaqui = v => nDia(v) - nDia(Date.now()),
  timeZone = 'America/Sao_Paulo';
export const inicioDoDia = () => nDia(Date.now()) * 864e5 + BR;
export const relogio = v => new Date(v).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', timeZone });
export const quando = v => {
  const dia =
    { 0: 'hoje', '-1': 'ontem' }[diasDaqui(v)] ??
    new Date(v).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', timeZone });
  return `${dia}, ${relogio(v)}`;
};
export const dm = d => d.slice(8) + '/' + d.slice(5, 7);
export const horario = v => ({ 0: '', 1: 'amanhã, ' })[diasDaqui(v)]?.concat(relogio(v)) ?? quando(v);
export const lojas = { mercadolivre: 'Mercado Livre', shopee: 'Shopee' };
export async function api(c, d) {
  const r = await fetch(
    'api/' + c,
    d === undefined ? {} : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(d) },
  ).catch(() => {
    throw Error('Sem conexão com o painel. Confira a internet e tente de novo.');
  });
  if (r.status === 401) {
    location.reload();
    throw Error('Entre de novo.');
  }
  // resposta que não é do painel (servidor caído, página de login do Wi-Fi) nunca conta como sucesso
  const j = await r.json().catch(() => null);
  if (!r.ok || !j) throw Error(j?.erro || 'O painel não respondeu. Tente de novo.');
  return j;
}
const elAviso = $('#aviso');
let tAviso;
export const avisar = (m, er, desfaz) => {
  const a = elAviso,
    casa = $('#janela').open ? $('#janela') : document.body;
  if (a.parentNode !== casa) casa.append(a);
  a.textContent = m;
  if (desfaz) {
    const b = h('button', { type: 'button' }, 'Desfazer');
    b.onclick = () => {
      a.className = '';
      if (a.contains(document.activeElement)) $('#tela').focus({ preventScroll: true });
      desfaz().catch(e => avisar(e.message, true));
    };
    a.append(b);
  }
  a.className = 'on' + (er ? ' er' : '');
  clearTimeout(tAviso);
  tAviso = setTimeout(() => (a.className = ''), desfaz ? 8000 : 4500);
};
// Esc ou Voltar com algo digitado: avisa em vez de jogar fora. Insistindo, o navegador fecha.
const aoAbrir = new WeakMap(),
  campos = () => [...$('#janela').querySelectorAll('input:not([type=search]),textarea')],
  valor = i => (i.type === 'checkbox' || i.type === 'radio' ? i.checked : i.value);
$('#janela').addEventListener('cancel', e => {
  const mudou = campos().some(i => valor(i) !== aoAbrir.get(i));
  if (!mudou || !e.cancelable) return;
  e.preventDefault();
  avisar('Você mudou algo aqui. Salve ou use o botão de fechar.', true);
});
// a janela fechou: o aviso continua visível na página
$('#janela').addEventListener('close', () => {
  if ($('#janela').open) return; // já abriram outra: este aviso de fechamento chega depois
  document.body.append(elAviso);
  $('#janela').replaceChildren(); // o que terminar depois sabe que a janela dele não existe mais
});
export const botao = (txt, f, o = {}) => {
  const b = h('button', { type: 'button', className: 'b ' + (o.c ?? 'sec') }, o.i && ic(o.i), txt);
  // aria-disabled em vez de disabled: assim o teclado não perde o lugar
  b.onclick = async () => {
    if (b.ariaDisabled === 'true') return;
    b.ariaDisabled = b.ariaBusy = 'true';
    try {
      await f(b);
    } catch (e) {
      avisar(e.message, true);
    }
    b.ariaDisabled = b.ariaBusy = null;
  };
  return b;
};
export const ferr = (t, i, f) => {
  const b = botao(t, f, { c: 'mini-b', i });
  b.classList.remove('b');
  return b;
};
export const campo = (t, name, p = {}, el = 'input') =>
  h('label', { className: p.todo ? 'todo' : null }, t, h(el, { name, ...p, todo: null }));
export const form = (envia, ...f) => {
  const m = h('p', { className: 'msg todo', role: 'status' }),
    x = h('form', { className: 'form' }, ...f, m);
  x.onsubmit = async ev => {
    ev.preventDefault();
    const b = x.querySelector('button:not([type=button])');
    if (b.ariaDisabled === 'true') return;
    b.ariaDisabled = b.ariaBusy = 'true';
    m.className = 'msg todo';
    m.textContent = '';
    const demora = setTimeout(() => (m.textContent ||= 'Aguarde...'), 1200);
    try {
      await x.elements.foto?.pronta; // foto ainda sendo reduzida
      m.textContent = (await envia(Object.fromEntries(new FormData(x)), x, m)) || '';
    } catch (e) {
      m.className = 'msg er todo';
      m.textContent = e.message;
      if (!x.isConnected) avisar(e.message, true);
    }
    clearTimeout(demora);
    b.ariaDisabled = b.ariaBusy = null;
  };
  return x;
};
export const env = (t, i) => h('button', { className: 'b' }, i && ic(i), t);
// Troca um pedaço da tela sem o teclado perder o lugar.
const nomeDe = e => e.ariaLabel || e.textContent;
export const manterFoco = (raiz, troca) => {
  const a = document.activeElement,
    dentro = raiz.contains(a) && a !== raiz,
    n = nomeDe(a);
  troca();
  if (dentro && !a.isConnected)
    ([...raiz.querySelectorAll('a,button,summary')].find(b => nomeDe(b) === n) ?? $('#tela')).focus({ preventScroll: true });
};
// Número grande de cartão. Valor comprido encolhe para caber.
export const numerao = v => {
  const x = h('div', { className: 'num' }, v);
  x.style.setProperty('--letras', x.textContent.length);
  return x;
};
export const vazio = (i, t, p, b) => h('div', { className: 'vazio' }, ic(i), h('h2', {}, t), h('p', {}, p), b);
export const topo = (olho, t, p, ...a) =>
  h(
    'div',
    { className: 'topo' },
    h('div', {}, h('span', { className: 'olho' }, olho), h('h1', {}, t), p && h('p', {}, p)),
    a.length ? h('div', { className: 'acoes' }, a) : null,
  );
export const cartao = (t, ...f) =>
  h(
    'section',
    { className: 'cartao' },
    t &&
      h(
        'header',
        {},
        ...[t]
          .flat()
          .filter(Boolean)
          .map(x => (typeof x === 'string' ? h('h2', {}, x) : x)),
      ),
    ...f,
  );
export const link = (t, u, c = 'b sec', i) =>
  h(
    'a',
    { href: u, className: c, ...(u.startsWith('http') ? { target: '_blank', rel: 'noopener noreferrer' } : {}) },
    t,
    i && ic(i),
  );
export const janela = (...f) => {
  const d = $('#janela'),
    trocou = d.open;
  d.classList.toggle('larga', f.includes('larga'));
  d.replaceChildren(...f.filter(x => x && x !== 'larga'));
  for (const i of campos()) aoAbrir.set(i, valor(i));
  d.ariaLabel = d.querySelector('h2')?.textContent;
  if (!d.open) d.showModal();
  else if (trocou) [...d.querySelectorAll('summary,button,a')].find(e => e.getClientRects().length)?.focus(); // o conteúdo mudou: o teclado não fica perdido
  return d;
};
// com um elemento, só fecha se ele ainda estiver na janela: uma ação lenta não fecha a janela de outra
export const fechar = e => (!e || $('#janela').contains(e)) && $('#janela').close();
export const confirmar = (t, p, ok, f, perigo) =>
  janela(
    h('h2', {}, t),
    h('p', {}, p),
    h(
      'div',
      { className: 'acoes' },
      botao(
        ok,
        async b => {
          b.nextSibling.ariaDisabled = 'true'; // já foi: cancelar não desfaz
          try {
            await f();
            fechar(b);
          } finally {
            if (b.nextSibling) b.nextSibling.ariaDisabled = null;
          }
        },
        { c: perigo ? 'sec perigo' : '' },
      ),
      botao('Cancelar', fechar),
    ),
  );
