import { h, rs, nu, quando, dm, lojas, api, avisar, botao, campo, form, env, cartao, janela, fechar, numerao } from './base.js';
import { br } from './pecas.js';
import { E } from './estado.js';

export function vendas(dias) {
  const c = cartao(
    'Vendas da sua conta',
    E.conta
      ? h('div', { className: 'roda' })
      : h(
          'p',
          {},
          'Conecte sua conta do Mercado Livre em Ajustes para ver aqui o que você vendeu. São as vendas da sua loja; as comissões de afiliado são anotadas acima.',
        ),
  );
  if (E.conta)
    api('ml/vendas', { dias })
      .then(v =>
        c.lastChild.replaceWith(
          h(
            'div',
            {},
            numerao(rs(v.valor)),
            h(
              'p',
              {},
              `${nu(v.pagas)} vendas pagas${v.lidas < v.total ? ` nas ${nu(v.lidas)} mais recentes de ${nu(v.total)}` : ''}.`,
            ),
            v.lista.length
              ? h(
                  'div',
                  { className: 'rola' },
                  h(
                    'table',
                    {},
                    h('thead', {}, h('tr', {}, ...['Quando', 'Produto', 'Qtd.', 'Valor', 'Situação'].map(x => h('th', {}, x)))),
                    h(
                      'tbody',
                      {},
                      ...v.lista.map(x =>
                        h(
                          'tr',
                          {},
                          h('td', {}, quando(x.data)),
                          h('td', {}, x.produto),
                          h('td', {}, nu(x.quantidade)),
                          h('td', {}, rs(x.valor)),
                          h(
                            'td',
                            {},
                            h(
                              'span',
                              { className: 'selo ' + (x.situacao === 'paid' ? 'ok' : '') },
                              {
                                paid: 'Paga',
                                cancelled: 'Cancelada',
                                confirmed: 'Confirmada',
                                payment_required: 'Aguardando pagamento',
                              }[x.situacao] || x.situacao,
                            ),
                          ),
                        ),
                      ),
                    ),
                  ),
                )
              : null,
          ),
        ),
      )
      .catch(e => c.lastChild.replaceWith(h('p', { className: 'msg er' }, e.message)));
  return c;
}
export function colarRelatorio(depois) {
  janela(
    h('h2', {}, 'Colar relatório'),
    h(
      'p',
      { style: 'margin-bottom:14px' },
      'Copie a tabela por dia do seu painel de afiliado e cole aqui. O agente separa os números e você confere antes de salvar.',
    ),
    form(
      async (d, f, m) => {
        m.textContent = 'O agente está lendo. Pode levar um minuto.';
        const { linhas } = await api('resultados/ler', d),
          n = (l, k) =>
            h('input', {
              name: k,
              inputMode: k === 'comissao' ? 'decimal' : 'numeric',
              value: k === 'comissao' ? br(l[k]) : (l[k] ?? ''),
              'aria-label': `${k === 'comissao' ? 'Comissão' : k === 'pedidos' ? 'Pedidos' : 'Cliques'} em ${dm(l.dia)}`,
            });
        if (!f.isConnected) return ''; // cancelou enquanto o agente lia
        const trs = linhas.map(l =>
          h('tr', {}, h('td', {}, dm(l.dia)), ...['cliques', 'pedidos', 'comissao'].map(k => h('td', {}, n(l, k)))),
        );
        janela(
          h('h2', {}, `Confira ${linhas.length === 1 ? 'o dia' : `os ${linhas.length} dias`}`),
          h('p', {}, `${lojas[d.loja]}. Campo vazio conta como zero. Dias já anotados serão substituídos.`),
          h(
            'div',
            { className: 'rola tabcampos' },
            h(
              'table',
              {},
              h('thead', {}, h('tr', {}, ...['Dia', 'Cliques', 'Pedidos', 'Comissão'].map(x => h('th', {}, x)))),
              h('tbody', {}, ...trs),
            ),
          ),
          h(
            'div',
            { className: 'acoes' },
            botao(
              'Salvar tudo',
              async b => {
                for (const [i, l] of linhas.entries()) {
                  const v = Object.fromEntries([...trs[i].querySelectorAll('input')].map(x => [x.name, x.value]));
                  try {
                    await api('resultados', { ...v, troca: true, dia: l.dia, loja: d.loja });
                  } catch (e) {
                    throw Error(`${dm(l.dia)}: ${e.message}`);
                  }
                }
                fechar(b);
                avisar('Resultados salvos.');
                await depois();
              },
              { c: '' },
            ),
            botao('Cancelar', fechar),
          ),
        );
      },
      h(
        'label',
        { className: 'todo' },
        'Loja',
        h('select', { name: 'loja' }, ...Object.entries(lojas).map(([v, t]) => h('option', { value: v }, t))),
      ),
      campo('Relatório copiado', 'texto', { todo: true, required: true, rows: 8 }, 'textarea'),
      h('div', { className: 'acoes todo', style: 'margin:0' }, env('Ler relatório', 'clip'), botao('Cancelar', fechar)),
    ),
  );
}
