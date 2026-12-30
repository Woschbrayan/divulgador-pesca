import { h, rs, nu, dm, lojas, api, avisar, botao, campo, form, env, vazio, topo, cartao, manterFoco, numerao } from './base.js';
import { planilha, barras, br } from './pecas.js';
import { vendas, colarRelatorio } from './relatorios.js';
import { E, tela, mostrar, focarAba } from './estado.js';

let dias = 30;
const PRIMEIROS = 10;

// Só faz sentido comparar quando as duas lojas têm anotação no período.
function porLoja(resultados) {
  const l = Object.keys(lojas)
    .map(loja => {
      const v = resultados.filter(x => x.loja === loja),
        soma = k => v.reduce((s, x) => s + x[k], 0);
      return { loja, dias: v.length, cliques: soma('cliques'), pedidos: soma('pedidos'), comissao: soma('comissao') };
    })
    .filter(x => x.dias);
  if (l.length < 2) return '';
  const maior = Math.max(...l.map(x => x.comissao)) || 1;
  return cartao(
    'Qual loja rende mais',
    h(
      'div',
      { className: 'g2 comparar' },
      ...l
        .sort((a, b) => b.comissao - a.comissao)
        .map(x =>
          h(
            'div',
            {},
            h('div', { className: 'par' }, h('h3', {}, lojas[x.loja]), h('b', {}, rs(x.comissao))),
            h('div', { className: 'trilho' }, h('i', { style: `width:${Math.max(1, (x.comissao / maior) * 100)}%` })),
            h(
              'span',
              { className: 'leve' },
              `${nu(x.cliques)} cliques, ${nu(x.pedidos)} pedidos${x.cliques ? `, ${rs((x.comissao / x.cliques) * 100)} a cada 100 cliques` : ''}`,
            ),
          ),
        ),
    ),
  );
}

export function relatorios() {
  const c = h('div', { className: 'pilha' }, h('div', { className: 'roda' }));
  let todas = false;
  const carrega = async () => {
    try {
      const r = await api('relatorio', { dias }),
        hoje = r.porDia.at(-1).dia,
        feitos = r.enviadas || !E.simulacao ? 'enviadas' : 'simuladas';
      manterFoco(c, () =>
        c.replaceChildren(
          h(
            'div',
            { className: 'g4', style: 'margin:0' },
            ...[
              ['Ofertas enviadas', nu(r.enviadas), r.simuladas ? `mais ${nu(r.simuladas)} em simulação` : 'no período'],
              ['Cliques', nu(r.cliques), 'que você anotou'],
              [
                'Pedidos',
                nu(r.pedidos),
                r.cliques ? `${((r.pedidos / r.cliques) * 100).toFixed(1).replace('.', ',')}% dos cliques` : 'que você anotou',
              ],
              ['Comissão', rs(r.comissao), 'que você anotou'],
            ].map(([a, b, d]) =>
              cartao(null, h('span', { className: 'leve' }, a), numerao(b), h('span', { className: 'leve' }, d)),
            ),
          ),
          h(
            'div',
            { className: 'g2' },
            cartao(
              feitos === 'simuladas' ? 'Ofertas simuladas por dia' : 'Ofertas enviadas por dia',
              barras(
                r.porDia.map(d => [d.dia, d[feitos]]),
                nu,
              ),
            ),
            cartao(
              'Comissão por dia',
              barras(
                r.porDia.map(d => [d.dia, d.comissao]),
                rs,
              ),
            ),
          ),
          h(
            'div',
            { className: 'g2' },
            cartao(
              'Anotar resultado do dia',
              h(
                'p',
                { className: 'leve', style: 'margin:-8px 0 14px' },
                'Copie os números do seu painel de afiliado. Eles não chegam sozinhos.',
              ),
              h(
                'div',
                { className: 'acoes', style: 'margin-bottom:18px' },
                botao('Colar relatório inteiro', () => colarRelatorio(carrega), { i: 'clip' }),
              ),
              form(
                async d => {
                  await api('resultados', d);
                  await carrega();
                  avisar('Resultado salvo.');
                },
                campo('Dia', 'dia', { type: 'date', value: hoje, max: hoje, required: true }),
                h(
                  'label',
                  {},
                  'Loja',
                  h('select', { name: 'loja' }, ...Object.entries(lojas).map(([v, t]) => h('option', { value: v }, t))),
                ),
                h(
                  'div',
                  { className: 'todo tres' },
                  campo('Cliques', 'cliques', { inputMode: 'numeric' }),
                  campo('Pedidos', 'pedidos', { inputMode: 'numeric' }),
                  campo('Comissão R$', 'comissao', { inputMode: 'decimal', placeholder: '0,00' }),
                ),
                h('p', { className: 'leve todo' }, 'Se o dia já tem anotação, o campo vazio mantém o valor.'),
                env('Salvar'),
              ),
            ),
            cartao(
              ['Preços que caíram', h('span', { className: 'leve' }, `${nu(r.acompanhados)} produtos acompanhados`)],
              r.quedas.length
                ? h(
                    'ul',
                    { className: 'passos' },
                    ...r.quedas.map(q =>
                      h(
                        'li',
                        {},
                        h(
                          'div',
                          {},
                          h('h3', {}, q.nome),
                          h('span', { className: 'leve' }, `De ${rs(q.maior)} para ${rs(q.preco)}`),
                        ),
                        h('span', { className: 'selo ok' }, `${Math.round(q.queda)}% menor`),
                      ),
                    ),
                  )
                : h('p', {}, 'As quedas aparecem depois de alguns dias acompanhando os mesmos produtos.'),
            ),
          ),
          porLoja(r.resultados),
          r.resultados.length
            ? cartao(
                'Resultados anotados',
                h(
                  'div',
                  { className: 'rola' },
                  h(
                    'table',
                    {},
                    h(
                      'thead',
                      {},
                      h(
                        'tr',
                        {},
                        h('th', {}, 'Dia'),
                        h('th', { className: 'colloja' }, 'Loja'),
                        ...['Cliques', 'Pedidos', 'Comissão'].map(x => h('th', { className: 'dir' }, x)),
                        h('th', {}),
                      ),
                    ),
                    h(
                      'tbody',
                      {},
                      ...r.resultados.map((x, i) =>
                        h(
                          'tr',
                          { hidden: !todas && i >= PRIMEIROS },
                          h('td', {}, dm(x.dia), h('span', { className: 'leve solojacel' }, lojas[x.loja])),
                          h('td', { className: 'colloja' }, lojas[x.loja]),
                          h('td', { className: 'dir' }, nu(x.cliques)),
                          h('td', { className: 'dir' }, nu(x.pedidos)),
                          h('td', { className: 'dir' }, rs(x.comissao)),
                          h(
                            'td',
                            { className: 'dir' },
                            (b => {
                              b.setAttribute('aria-label', `Apagar ${dm(x.dia)}, ${lojas[x.loja]}`);
                              b.title = 'Apagar';
                              return b;
                            })(
                              botao(
                                '',
                                async () => {
                                  await api('resultados/apagar', { dia: x.dia, loja: x.loja });
                                  await carrega();
                                  avisar('Anotação apagada.', false, async () => {
                                    await api('resultados', { ...x, comissao: br(x.comissao) });
                                    if (c.isConnected) await carrega();
                                    else if (tela === 'relatorios') mostrar(); // trocou de período enquanto isso
                                  });
                                },
                                { c: 'sec so', i: 'lixo' },
                              ),
                            ),
                          ),
                        ),
                      ),
                    ),
                  ),
                ),
                !todas && r.resultados.length > PRIMEIROS
                  ? h(
                      'div',
                      { className: 'mais' },
                      botao(`Ver todas as ${nu(r.resultados.length)} anotações`, b => {
                        todas = true;
                        for (const t of b.closest('section').querySelectorAll('tr[hidden]')) t.hidden = false;
                        b.parentElement.remove();
                      }),
                    )
                  : null,
              )
            : '',
          vendas(dias),
        ),
      );
    } catch (e) {
      manterFoco(c, () =>
        c.replaceChildren(vazio('alerta', 'Não deu para montar o relatório', e.message, botao('Tentar de novo', carrega))),
      );
    }
  };
  carrega();
  return [
    topo(
      'Relatórios',
      'Resultados',
      null,
      botao('Baixar planilha', async () => planilha(await api('relatorio', { dias }))),
    ),
    h(
      'div',
      { className: 'abas' },
      ...[7, 30, 90].map(n =>
        h(
          'button',
          {
            'aria-pressed': String(n === dias),
            onclick: () => {
              dias = n;
              mostrar();
              focarAba();
            },
          },
          `${n} dias`,
        ),
      ),
    ),
    c,
  ];
}
