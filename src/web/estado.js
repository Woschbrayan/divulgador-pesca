import { $, h, ic, quando, api, botao, link, fechar } from './base.js';
import { telas } from './telas.js';
import { ligar } from './numeros.js';

export const TELAS = {
  inicio: ['Início', 'inicio'],
  pesquisar: ['Pesquisar', 'busca'],
  ofertas: ['Ofertas', 'ofertas'],
  whatsapp: ['WhatsApp', 'zap'],
  relatorios: ['Relatórios', 'graf'],
  ajustes: ['Ajustes', 'ajuste'],
};
export let E,
  tela = 'inicio',
  abaOf = 'sug';
function menu() {
  const n = E.sugestoes.length + E.naFila,
    foco = document.activeElement?.closest?.('#nav a')?.getAttribute('href');
  $('#nav').replaceChildren(
    ...Object.entries(TELAS).map(([k, [t, i]]) =>
      h(
        'a',
        { href: '#' + k, 'aria-current': k === tela ? 'page' : null },
        ic(i),
        t,
        k === 'ofertas' && n ? h('i', {}, n) : null,
      ),
    ),
  );
  if (foco) $(`#nav a[href="${foco}"]`)?.focus({ preventScroll: true });
}
function faixas() {
  const f = [];
  // no Início o passo a passo já pede; nas outras telas só onde a senha importa
  if (E.senhaFraca && (tela === 'ajustes' || (tela === 'whatsapp' && E.destino)))
    f.push(
      h(
        'div',
        { className: 'faixa verm' },
        ic('alerta'),
        h('span', {}, 'Senha provisória e fácil de adivinhar. Troque antes de ligar o envio real.'),
        link('Trocar', '#ajustes/senha', ''),
      ),
    );
  if (E.destino && E.numero && E.numero !== 'connected')
    f.push(
      h(
        'div',
        { className: 'faixa verm', role: 'alert' },
        ic('alerta'),
        h(
          'span',
          {},
          E.numero === 'fora'
            ? 'A Wosch WA não respondeu. As ofertas esperam na fila.'
            : `O número do grupo está desconectado${E.numeroDesde ? ` desde ${quando(E.numeroDesde)}` : ''}. As ofertas esperam na fila.`,
        ),
        link('Ver número', '#whatsapp', ''),
      ),
    );
  if (E.pausado && E.pausaMotivo)
    f.push(
      h(
        'div',
        { className: 'faixa verm', role: 'alert' },
        ic('alerta'),
        h('span', {}, `Envio pausado: ${E.pausaMotivo}`),
        botao('Retomar', async () => {
          await api('pausar', { pausado: false });
          await ler(true);
        }),
      ),
    );
  if (E.simulacao && tela === 'ofertas')
    f.push(
      h(
        'div',
        { className: 'faixa azul' },
        ic('alerta'),
        h('span', {}, 'Envio desligado: as ofertas estão só simulando, nada vai para o grupo.'),
        E.destino ? botao('Ligar envio automático', ligar, { c: '' }) : link('Conectar WhatsApp', '#whatsapp', ''),
      ),
    );
  return f;
}
let pedido = 0,
  aplicado = 0,
  desenhado = '',
  noMenu = '';
// O que faz a tela atual precisar ser redesenhada sozinha. As outras só mudam quando a pessoa mexe.
const retrato = () =>
  ['inicio', 'ofertas'].includes(tela)
    ? JSON.stringify(E)
    : tela === 'whatsapp'
      ? JSON.stringify([E.destino, E.simulacao, E.senhaFraca, E.liga])
      : '';
export function mostrar() {
  menu();
  $('#tela').replaceChildren(...faixas(), ...telas[tela]());
  desenhado = retrato();
}
const editando = () =>
  !!$('#tela [name=foto]')?.value || [...$('#tela').querySelectorAll('input,textarea')].some(i => i.value !== i.defaultValue);
const ocupada = () =>
  $('#janela').open ||
  editando() ||
  ($('#tela').contains(document.activeElement) && document.activeElement.matches('input,textarea,select'));
// Só redesenha se algo mudou. Foco e mensagem aberta seguem a oferta, nunca a posição na lista:
// senão um Enter cairia no botão de outra oferta.
const avisos = () => {
  const velhas = [...$('#tela').querySelectorAll(':scope > .faixa')],
    novas = faixas();
  if (velhas.map(f => f.textContent).join() === novas.map(f => f.textContent).join()) return;
  velhas.forEach(f => f.remove());
  $('#tela').prepend(...novas);
};
export async function ler(forca) {
  const eu = ++pedido,
    novo = await api('estado');
  if (eu > aplicado) {
    // resposta atrasada não passa por cima de uma mais nova
    aplicado = eu;
    E = novo;
  }
  const agora = JSON.stringify(E);
  if (agora !== noMenu) menu();
  noMenu = agora;
  if (forca === true && editando()) {
    return avisos(); // tem texto digitado: troca só os avisos do topo
  }
  if (!forca && (retrato() === desenhado || ocupada())) return avisos();
  const T = $('#tela'),
    ativo = document.activeElement,
    dentro = T.contains(ativo) && ativo !== T,
    dono = e => e.closest('[data-id]')?.dataset.id,
    id = dentro ? dono(ativo) : null,
    y = scrollY,
    abertos = [...T.querySelectorAll('details[open]')].map(dono);
  mostrar();
  scrollTo(0, y);
  T.querySelectorAll('details').forEach(d => {
    if (dono(d) && abertos.includes(dono(d))) d.open = true;
  });
  if (dentro) {
    const mesmo = [...T.querySelectorAll('a,button,summary')].find(b => dono(b) === id && b.textContent === ativo.textContent);
    (mesmo ?? T).focus({ preventScroll: true });
  }
}
export const focarAba = () => ($('#tela .abas [aria-pressed="true"]') ?? $('#tela')).focus({ preventScroll: true });
export function rota() {
  const [t, a] = location.hash.slice(1).split('/');
  if ($('#janela').open) fechar(); // Voltar do celular ou link dentro da janela
  tela = TELAS[t] ? t : 'inicio';
  if (tela === 'ofertas')
    abaOf = ['sug', 'fila', 'nova', 'hist'].includes(a) ? a : E.sugestoes.length ? 'sug' : E.naFila ? 'fila' : 'nova';
  const dentro = $('#tela').contains(document.activeElement);
  mostrar();
  scrollTo(0, 0);
  if (dentro) focarAba();
  if (tela === 'ajustes' && a === 'senha') {
    const f = $('#senha')?.closest('section');
    f?.scrollIntoView({ block: 'center' });
    f?.querySelector('input')?.focus({ preventScroll: true });
  }
}
export const iniciar = async () => {
  E = await api('estado');
  addEventListener('hashchange', rota);
  // link para onde a pessoa já está: o endereço não muda, então leva de novo
  addEventListener('click', e => {
    if (e.target.closest?.('a[href^="#"]')?.getAttribute('href') === location.hash) rota();
  });
  rota();
};
