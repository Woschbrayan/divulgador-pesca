import { h, ic, rs, dm } from './base.js';

export const foto = o => {
  const c = h('div', { className: 'foto' });
  if (!o.imagem) {
    c.append(ic('peixe'));
    return c;
  }
  const i = h('img', { src: o.imagem, alt: '', loading: 'lazy' });
  i.onerror = () => c.replaceChildren(ic('peixe'));
  c.append(i);
  return c;
};
export const preco = o =>
  h(
    'div',
    { className: 'preco' },
    h('b', {}, o.preco ? rs(o.preco) : 'Sem preço'),
    o.preco_antes ? h('s', {}, rs(o.preco_antes)) : null,
    o.desconto >= 1 ? h('span', { className: 'selo ok' }, `${Math.floor(o.desconto + 1e-6)}% off`) : null,
  );

export const zap = t =>
  h(
    'div',
    { className: 'zap' },
    ...t
      .split(/(\*[^*\n]+\*|~[^~\n]+~|(?<![\w/])_[^\n]+_(?=\n|$))/)
      .map(x => (x.length > 2 && /^([*~_]).*\1$/.test(x) ? h({ '*': 'b', '~': 's', _: 'i' }[x[0]], {}, x.slice(1, -1)) : x)),
  );
export const situ = o => {
  const [t, c] = {
    enviada: ['Enviada', 'ok'],
    simulada: ['Simulada', 'az'],
    falhou: ['Falhou', 'er'],
    verificar: ['Confira no grupo', 'at'],
    enviando: ['Enviando', ''],
  }[o.status] || [o.status, ''];
  return h('span', { className: 'selo ' + c }, t);
};
export const br = v => (v == null ? '' : Number(v).toFixed(2).replace('.', ','));
export function planilha(r) {
  const t = [
    ['Dia', 'Ofertas enviadas', 'Ofertas simuladas', 'Cliques', 'Pedidos', 'Comissão (R$)'],
    ...r.porDia.map(d => {
      const x = r.resultados.filter(y => y.dia === d.dia),
        s = k => x.reduce((a, y) => a + y[k], 0);
      return [d.dia.split('-').reverse().join('/'), d.enviadas, d.simuladas, s('cliques'), s('pedidos'), br(d.comissao)];
    }),
  ];
  const a = h('a', {
    href: URL.createObjectURL(new Blob(['\ufeff' + t.map(l => l.join(';')).join('\r\n')], { type: 'text/csv;charset=utf-8' })),
    download: `radar-${r.porDia[0].dia}-a-${r.porDia.at(-1).dia}.csv`,
  });
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}
export function barras(d, f) {
  const max = Math.max(...d.map(x => x[1]));
  if (!max) return h('p', { style: 'padding:40px 0;text-align:center' }, 'Sem dados neste período.');
  const W = 560,
    H = 210,
    base = 182,
    x0 = 4,
    passo = (W - 8) / d.length,
    L = Math.min(34, passo - 2),
    alto = v => (v / max) * 150,
    ns = 'http://www.w3.org/2000/svg',
    s = (t, a) => {
      const e = document.createElementNS(ns, t);
      for (const k in a) e.setAttribute(k, a[k]);
      return e;
    };
  const g = s('svg', {
      viewBox: `0 0 ${W} ${H}`,
      role: 'img',
      'aria-label': 'Gráfico de barras por dia. Os valores estão na tabela abaixo.',
    }),
    dica = h('div', { className: 'dica', hidden: true }),
    cx = h('div', { className: 'graf' }, g, dica);
  for (const k of [0, 0.5, 1]) g.append(s('line', { class: 'guia', x1: 0, x2: W, y1: base - 150 * k, y2: base - 150 * k }));
  const tx = (x, y, t, a) => {
    const e = s('text', { class: 'eixo', x, y, 'text-anchor': a });
    e.textContent = t;
    g.append(e);
  };
  tx(0, base - 156, f(max), 'start');
  const cada = Math.ceil(d.length / 7);
  d.forEach(([dia, v], i) => {
    const x = x0 + i * passo + (passo - L) / 2,
      al = Math.max(v ? 3 : 0, alto(v)),
      r = Math.min(4, L / 2, al),
      q = s('g', { tabindex: -1 });
    q.append(s('rect', { x: x0 + i * passo, y: 20, width: passo, height: base - 20, fill: 'transparent' }));
    if (al)
      q.append(
        s('path', { class: 'bar', d: `M${x} ${base}v${-(al - r)}q0 ${-r} ${r} ${-r}h${L - 2 * r}q${r} 0 ${r} ${r}v${al - r}z` }),
      );
    const on = () => {
      dica.textContent = `${dm(dia)}: ${f(v)}`;
      dica.hidden = false;
      dica.style.left = Math.min(88, Math.max(12, ((x + L / 2) / W) * 100)) + '%';
    };
    q.onmouseenter = on;
    q.onfocus = on;
    q.onmouseleave = q.onblur = () => {
      dica.hidden = true;
    };
    g.append(q);
    if (i % cada === 0) tx(x + L / 2, 203, dm(dia), 'middle');
  });
  return h(
    'div',
    {},
    cx,
    h(
      'details',
      {},
      h('summary', {}, 'Ver em tabela'),
      h(
        'table',
        {},
        h(
          'tbody',
          {},
          ...d.filter(x => x[1]).map(([a, b]) => h('tr', {}, h('td', {}, dm(a)), h('td', { className: 'dir' }, f(b)))),
        ),
      ),
    ),
  );
}
