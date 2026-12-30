import { h, api, avisar, botao, cartao, quando, rs, vazio } from './base.js';
import { situ } from './pecas.js';
import { acaoHist, urlFoto } from './ofertas.js';
import { E } from './estado.js';

let busca = '',
  antigas = [], // carregadas por "Ver mais antigas" ou pela busca
  acabou = false,
  vez = 0;

const linha = o =>
  h(
    'tr',
    { 'data-id': o.id },
    h('td', {}, quando(o.enviada)),
    h(
      'td',
      { title: o.texto || '' },
      h('div', { className: 'comfoto' }, o.foto ? h('img', { src: urlFoto(o), alt: '', loading: 'lazy' }) : null, o.nome),
    ),
    h('td', {}, rs(o.preco)),
    h(
      'td',
      {},
      situ(o),
      !['simulada', 'enviada'].includes(o.status) && o.retorno ? h('div', { className: 'leve' }, o.retorno) : null,
    ),
    h('td', { className: 'dir' }, acaoHist(o)),
  );

export function historico() {
  if (!E.historico.length) return vazio('clip', 'Nada enviado ainda', 'Cada mensagem que sair aparece aqui, com o resultado.');
  const corpo = h('tbody'),
    nada = h('p', { className: 'leve', role: 'status' }),
    tabela = h(
      'div',
      { className: 'rola' },
      h(
        'table',
        { className: 'hist' },
        h('thead', {}, h('tr', {}, ...['Quando', 'Oferta', 'Preço', 'Situação', ''].map(x => h('th', {}, x)))),
        corpo,
      ),
    );
  const lista = () => (busca ? antigas : [...E.historico, ...antigas]);
  const pinta = () => {
    const l = lista();
    corpo.replaceChildren(...l.map(linha));
    tabela.hidden = !l.length;
    nada.textContent = l.length ? '' : `Nenhuma oferta com “${busca}”.`;
    mais.hidden = !l.length || acabou || l.length < 60;
  };
  // começa de novo (busca) ou continua de onde a lista parou
  const puxa = async zera => {
    const eu = ++vez,
      ult = zera ? null : lista().at(-1);
    const r = await api('historico', { q: busca, antes: ult?.enviada, id: ult?.id });
    if (eu !== vez) return; // já digitaram outra coisa
    antigas = zera ? r.itens : [...antigas, ...r.itens];
    acabou = !r.mais;
    pinta();
  };
  const mais = botao('Ver mais antigas', () => puxa(false));
  let espera;
  const campo = h('input', {
    type: 'search',
    placeholder: 'Procurar pelo nome do produto',
    'aria-label': 'Procurar no histórico',
    defaultValue: busca,
    maxLength: 80,
    oninput: () => {
      clearTimeout(espera);
      espera = setTimeout(() => {
        busca = campo.value.trim();
        campo.defaultValue = campo.value; // não conta como formulário em edição
        antigas = [];
        acabou = false;
        vez++;
        if (busca) puxa(true).catch(e => avisar(e.message, true));
        else pinta();
      }, 250);
    },
  });
  if (busca && antigas.length) pinta();
  if (busca) puxa(true).catch(() => {});
  else pinta();
  return cartao(null, h('div', { className: 'procura' }, campo), tabela, nada, h('div', { className: 'mais' }, mais));
}
