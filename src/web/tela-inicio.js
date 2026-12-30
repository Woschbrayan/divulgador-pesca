import { h, ic, rs, nu, quando, horario, api, botao, vazio, topo, cartao, link, numerao } from './base.js';
import { zap, situ } from './pecas.js';
import { urlFoto } from './ofertas.js';
import { E, ler } from './estado.js';

export function inicio() {
  const l = E.liga,
    prox = E.fila[0],
    saudacao = (n => (n < 12 ? 'Bom dia' : n < 18 ? 'Boa tarde' : 'Boa noite'))(new Date().getHours());
  const guia = [
      [
        !!E.destino,
        'Conectar seu WhatsApp e escolher o grupo',
        'Leia o QR code com o celular do número que vai divulgar.',
        'Conectar WhatsApp',
        '#whatsapp',
      ],
      [
        !!(E.fila.length || E.historico.length),
        'Colocar a primeira oferta na fila',
        'Cole o link de afiliado, o nome e o preço.',
        'Adicionar oferta',
        '#ofertas/nova',
      ],
      [!E.senhaFraca, 'Trocar a senha provisória', 'O envio real só liga com uma senha forte.', 'Trocar senha', '#ajustes/senha'],
      [!E.simulacao, 'Ligar o envio real', 'Antes disso, tudo fica em simulação.', 'Ver envio', '#whatsapp'],
    ],
    feitos = guia.filter(x => x[0]).length,
    atual = guia.findIndex(x => !x[0]);
  const fonte = (ok, t, p) =>
    h(
      'li',
      {},
      h('span', { className: 'marcaok' + (ok ? '' : ' falta') }, ic(ok ? 'ok' : 'mais')),
      h('div', {}, h('h3', {}, t), h('span', { className: 'leve' }, p)),
      ok ? h('span', { className: 'selo ok' }, 'Ligado') : link('Ver', '#ajustes', ''),
    );
  const dir = E.fila.length > 1 || E.historico.length,
    fontes = () =>
      cartao(
        'De onde vêm as ofertas',
        h(
          'ul',
          { className: 'passos' },
          fonte(true, 'Colagem', 'Copie do painel de afiliado e o agente monta.'),
          fonte(l.ml, 'Mercado Livre', l.ml ? E.ml || 'Primeira busca em andamento' : 'Esperando a aprovação do aplicativo.'),
          fonte(l.shopee, 'Shopee', l.shopee ? E.busca || 'Primeira busca em andamento' : 'Opcional. Falta a chave da Open API.'),
        ),
      );
  // até quando a fila dura; com a lista cortada em 50 não dá para saber
  const ult = E.naFila === E.fila.length && E.fila.filter(o => o.sai && o.sai <= o.vence).at(-1)?.sai,
    ate = ult ? (ult - Date.now() < 90_000 ? 'agora' : (x => (/^\d\d:/.test(x) ? 'às ' : '') + x)(horario(ult))) : null;
  return [
    topo(
      'Visão geral',
      `${saudacao}!`,
      `Agora: ${E.espera || (prox ? (prox.sai > Date.now() + 90_000 ? `a próxima oferta sai às ${horario(prox.sai)}` : 'a próxima oferta sai em instantes') : 'esperando ofertas na fila')}.`,
      botao(
        E.pausado ? 'Retomar' : 'Pausar',
        async () => {
          await api('pausar', { pausado: !E.pausado });
          await ler(true);
        },
        { i: E.pausado ? 'play' : 'pausa' },
      ),
      link('Adicionar ofertas', '#ofertas/nova', 'b'),
    ),
    atual < 0
      ? null
      : h(
          'section',
          { className: 'guia' },
          h(
            'div',
            { className: 'gtopo' },
            h(
              'div',
              {},
              h(
                'h2',
                {},
                feitos
                  ? `Falta${4 - feitos > 1 ? 'm' : ''} ${4 - feitos} passo${4 - feitos > 1 ? 's' : ''} para as ofertas saírem`
                  : 'Quatro passos para as ofertas saírem',
              ),
              h('span', {}, `${feitos} de 4 prontos`),
            ),
            h(
              'div',
              {
                className: 'barra',
                role: 'progressbar',
                'aria-valuemin': 0,
                'aria-valuemax': 4,
                'aria-valuenow': feitos,
                'aria-label': 'Passos prontos',
              },
              h('i', { style: `width:${feitos * 25}%` }),
            ),
          ),
          h(
            'ol',
            {},
            ...guia.map(([ok, t, p, b, u], i) =>
              h(
                'li',
                { className: ok ? 'feito' : i === atual ? 'atual' : null },
                h('span', { className: 'n' }, ok ? ic('ok') : i + 1),
                h('div', {}, h('h3', {}, t), i === atual ? h('p', {}, p) : null),
                ok ? null : link(b, u, i === atual ? 'b' : 'sutil'),
              ),
            ),
          ),
        ),
    h(
      'div',
      { className: 'g4' },
      ...[
        ['Sugestões', nu(E.sugestoes.length), 'para você avaliar', '#ofertas/sug'],
        ['Na fila', nu(E.naFila), ate ? `a última sai ${ate}` : 'prontas para sair', '#ofertas/fila'],
        [
          E.simulacao ? 'Simuladas hoje' : 'Enviadas hoje',
          h('span', {}, nu(E.hoje), h('small', {}, ` de ${E.ajustes.maxPorDia}`)),
          `a cada ${E.ajustes.intervaloMin} min, das ${E.ajustes.horaInicio}h às ${E.ajustes.horaFim}h`,
          '#ofertas/hist',
        ],
        [
          'Comissão em 7 dias',
          rs(E.semana.comissao),
          `${nu(E.semana.pedidos)} ${E.semana.pedidos === 1 ? 'pedido' : 'pedidos'}`,
          '#relatorios',
        ],
      ].map(([a, b, c, u]) =>
        h(
          'a',
          { className: 'cartao clica', href: u },
          h('span', { className: 'leve' }, a),
          numerao(b),
          h('span', { className: 'leve' }, c),
        ),
      ),
    ),
    h(
      'div',
      { className: 'g2' },
      h(
        'div',
        { className: 'pilha' },
        cartao(
          ['Próxima mensagem', prox?.sai ? h('span', { className: 'selo az' }, horario(prox.sai)) : null].filter(Boolean),
          prox
            ? h('div', {}, prox.foto ? h('img', { className: 'zapfoto', src: urlFoto(prox), alt: '' }) : null, zap(prox.texto))
            : vazio(
                'ofertas',
                'A fila está vazia',
                'Aprove uma sugestão ou cole ofertas do seu painel de afiliado.',
                link('Ir para ofertas', '#ofertas'),
              ),
        ),
        dir ? fontes() : null,
      ),
      h(
        'div',
        { className: 'pilha' },
        E.fila.length > 1
          ? cartao(
              ['Depois dela', link('Ver fila', '#ofertas/fila', '')],
              h(
                'ul',
                { className: 'agenda' },
                ...E.fila
                  .slice(1, 6)
                  .map(o =>
                    h(
                      'li',
                      {},
                      h('time', {}, o.sai > o.vence ? 'Sem vaga' : o.sai ? horario(o.sai) : E.pausado ? 'Pausada' : 'Em espera'),
                      h('span', {}, o.nome),
                      o.sai > o.vence ? h('span', { className: 'selo at' }, 'Vence antes') : h('b', {}, rs(o.preco)),
                    ),
                  ),
              ),
            )
          : null,
        E.historico.length
          ? cartao(
              ['Últimas mensagens', link('Ver histórico', '#ofertas/hist', '')],
              h(
                'ul',
                { className: 'agenda' },
                ...E.historico
                  .slice(0, 4)
                  .map(o => h('li', {}, h('time', {}, quando(o.enviada)), h('span', {}, o.nome), situ(o))),
              ),
            )
          : null,
        dir ? null : fontes(),
      ),
    ),
  ].filter(Boolean);
}
