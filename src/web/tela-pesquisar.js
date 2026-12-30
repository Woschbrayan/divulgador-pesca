import { h, ic, rs, api, avisar, botao, vazio, topo, link } from './base.js';
import { foto, preco } from './pecas.js';
import { E, ler } from './estado.js';

let achados = null;
let termo = '';
let pedido = 0;

// Sem a API liberada, a pesquisa abre na própria loja. O link de afiliado a pessoa gera lá.
const nasLojas = q => {
  const loja = (nome, u) => link(`Ver no ${nome}`.replace('no Shopee', 'na Shopee'), u, 'b sec', 'seta');
  const passo = (n, t, p) =>
    h(
      'li',
      {},
      h('span', { className: 'marcaok falta' }, String(n)),
      h('div', {}, h('h3', {}, t), h('span', { className: 'leve' }, p)),
    );
  return h(
    'section',
    { className: 'cartao lojas' },
    h('h2', {}, `Procure "${q}" na loja`),
    h(
      'div',
      { className: 'acoes' },
      loja(
        'Mercado Livre',
        'https://lista.mercadolivre.com.br/' + encodeURIComponent(q.trim().toLowerCase().replace(/\s+/g, '-')),
      ),
      loja('Shopee', 'https://shopee.com.br/search?keyword=' + encodeURIComponent(q.trim())),
    ),
    h(
      'ol',
      { className: 'passos' },
      passo(1, 'Escolha o produto', 'Confira nota, vendas e se o preço está bom mesmo.'),
      passo(2, 'Gere o link no painel de afiliado', 'O link comum da loja não paga comissão.'),
      passo(3, 'Cole aqui', 'Dá para conferir a mensagem antes de colocar na fila.'),
    ),
    link('Adicionar oferta', '#ofertas/nova', 'b'),
  );
};

export function pesquisar() {
  const res = h('div', {}),
    mostra = () =>
      res.replaceChildren(
        achados == null
          ? vazio(
              'busca',
              'O que vamos pescar hoje?',
              E.liga.ml
                ? 'Pesquise um produto para ver o preço e separar o que vale divulgar.'
                : 'Os preços aparecem aqui quando o Mercado Livre aprovar o aplicativo. Até lá, a pesquisa abre direto na loja.',
            )
          : !achados.length
            ? vazio('peixe', 'Nada encontrado', 'Tente um nome mais simples, como molinete ou vara.')
            : h(
                'div',
                { className: 'cartoes' },
                ...achados.map(o =>
                  h(
                    'article',
                    { className: 'cartao prod' },
                    foto(o),
                    h('h3', {}, o.nome),
                    preco(o),
                    o.menor && o.menor < o.preco ? h('span', { className: 'leve' }, `Menor que já vimos: ${rs(o.menor)}`) : null,
                    h(
                      'div',
                      { className: 'fim' },
                      h(
                        'div',
                        { className: 'dupla' },
                        link('Ver', o.link, 'b sec', 'seta'),
                        o.preco
                          ? botao(
                              'Separar',
                              async () => {
                                await api('separar', { item: o.item });
                                avisar('Separado em Ofertas.');
                                await ler();
                              },
                              { c: '' },
                            )
                          : null,
                      ),
                    ),
                  ),
                ),
              ),
      );
  const f = h(
    'form',
    { className: 'busca', role: 'search' },
    h(
      'label',
      {},
      h('input', {
        name: 'q',
        type: 'search',
        placeholder: 'Molinete, vara, isca artificial...',
        value: termo,
        'aria-label': 'Pesquisar produto',
        required: true,
        minLength: 2,
        maxLength: 80,
      }),
    ),
    h('button', { className: 'b' }, ic('busca'), 'Pesquisar'),
  );
  f.onsubmit = async ev => {
    ev.preventDefault();
    const b = f.querySelector('button');
    const eu = ++pedido;
    termo = f.q.value;
    if (!E.liga.ml) return res.replaceChildren(nasLojas(termo));
    b.disabled = true;
    res.replaceChildren(h('div', { className: 'roda' }));
    try {
      const { produtos } = await api('pesquisar', { q: termo });
      if (eu !== pedido) return; // já pediu outra
      achados = produtos;
      mostra();
    } catch (e) {
      if (eu !== pedido) return;
      achados = null;
      res.replaceChildren(vazio('alerta', 'Não deu para pesquisar', e.message));
    }
    b.disabled = false;
  };
  const atalhos = h(
    'div',
    { className: 'atalhos', role: 'group', 'aria-label': 'Pesquisas rápidas' },
    ...E.ajustes.palavras.slice(0, 8).map(p =>
      botao(p, () => {
        f.q.value = p;
        f.requestSubmit();
      }),
    ),
  );
  if (!E.liga.ml && termo) res.replaceChildren(nasLojas(termo));
  else mostra();
  return [topo('Pesquisar', 'Encontre produtos', 'Preços do catálogo do Mercado Livre, só para sua consulta.'), f, atalhos, res];
}
