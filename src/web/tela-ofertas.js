import {
  h,
  ic,
  rs,
  quando,
  horario,
  lojas,
  api,
  avisar,
  botao,
  ferr,
  campo,
  form,
  env,
  vazio,
  topo,
  cartao,
  link,
  confirmar,
} from './base.js';
import { foto, preco, zap } from './pecas.js';
import { urlFoto, formOferta, copiar, editar, divulgar, conferirColadas, marcar } from './ofertas.js';
import { historico } from './historico.js';
import { E, ler, abaOf } from './estado.js';

export function ofertas() {
  const abas = {
    ...(E.liga.ml || E.sugestoes.length || abaOf === 'sug' ? { sug: `Sugestões (${E.sugestoes.length})` } : {}),
    fila: `Fila (${E.naFila})`,
    nova: 'Adicionar',
    hist: 'Histórico',
  };
  const descarta = async o => {
    const { antes } = await api('descartar', { id: o.id });
    await ler(true);
    avisar('Oferta descartada.', false, async () => {
      await api('restaurar', { id: o.id, antes });
      await ler(true);
    });
  };
  // enviar agora empurra a marcada que viria logo depois
  const atrasa = o => {
    const m = E.fila.find(x => x.id !== o.id && x.agenda > Date.now() && x.agenda < Date.now() + E.ajustes.intervaloMin * 60_000);
    return m ? ` A marcada para ${horario(m.agenda)} vai atrasar para respeitar o intervalo.` : '';
  };
  const tira = o => botao('Descartar', () => descarta(o));
  const mensagem = o => [
    o.foto ? h('img', { className: 'zapfoto', src: urlFoto(o), alt: '', loading: 'lazy' }) : null,
    zap(o.texto),
  ];
  const corpo = {
    sug: () =>
      E.sugestoes.length
        ? h(
            'div',
            { className: 'cartoes' },
            ...E.sugestoes.map(o =>
              h(
                'article',
                { className: 'cartao prod', 'data-id': o.id, 'aria-label': o.nome },
                foto(o),
                h('h3', {}, o.nome),
                preco(o),
                !(o.desconto >= 1) && o.pontos >= 1
                  ? h('span', { className: 'leve' }, `${Math.round(o.pontos)}% abaixo do que vínhamos vendo`)
                  : null,
                h(
                  'div',
                  { className: 'fim' },
                  link('Ver no Mercado Livre', o.link, 'b sec', 'seta'),
                  h(
                    'div',
                    { className: 'dupla' },
                    tira(o),
                    botao('Divulgar', () => divulgar(o), { c: '' }),
                  ),
                ),
              ),
            ),
          )
        : vazio(
            'peixe',
            'Nenhuma sugestão agora',
            E.liga.ml
              ? 'O agente procura de novo a cada duas horas.'
              : 'A busca automática começa quando o Mercado Livre aprovar o aplicativo. Até lá, cole as ofertas do seu painel de afiliado.',
            E.liga.ml
              ? botao(
                  'Buscar agora',
                  async () => {
                    await api('buscar', {});
                    await ler(true);
                  },
                  { c: '', i: 'gira' },
                )
              : link('Colar ofertas', '#ofertas/nova', 'b'),
          ),
    fila: () =>
      h(
        'div',
        { className: 'pilha' },
        E.naFila > E.fila.length
          ? h('p', { className: 'leve' }, `Mostrando as ${E.fila.length} primeiras de ${E.naFila}.`)
          : null,
        E.fila.length
          ? h(
              'div',
              { className: 'cartoes' },
              ...E.fila.map((o, i) =>
                h(
                  'article',
                  { className: 'cartao prod' + (i ? '' : ' primeira'), 'data-id': o.id, 'aria-label': o.nome },
                  h(
                    'div',
                    { className: 'preco' },
                    h('span', { className: 'selo ' + (i ? '' : 'az') }, i ? `${i + 1}ª da fila` : 'Próxima'),
                    h(
                      'span',
                      { className: 'leve' },
                      o.agenda > Date.now() && o.segura === o.agenda
                        ? `Marcada para ${horario(o.agenda)}${o.sai > o.agenda + 60_000 ? `, deve sair às ${horario(o.sai)}` : ''}`
                        : o.segura > Date.now()
                          ? `Copiada, parada até ${horario(o.segura)}`
                          : o.sai > o.vence
                            ? 'Não sai a tempo'
                            : o.sai
                              ? `Sai por volta de ${horario(o.sai)}`
                              : E.pausado
                                ? 'Pausada'
                                : 'Em espera',
                    ),
                  ),
                  o.sai > o.vence
                    ? h(
                        'p',
                        { className: 'nota at' },
                        `O preço vale até ${horario(o.vence)} e ela vence antes de sair. Adiante ou envie agora.`,
                      )
                    : h(
                        'span',
                        { className: 'leve' },
                        o.auto
                          ? `${lojas[o.loja]}, preço conferido ${quando(o.vista)}`
                          : `${lojas[o.loja]}, preço vale até ${horario(o.vence)}`,
                      ),
                  ...(i
                    ? [
                        h(
                          'div',
                          { className: 'resumo' },
                          o.foto ? h('img', { src: urlFoto(o), alt: '', loading: 'lazy' }) : ic('peixe'),
                          h('div', {}, h('h3', {}, o.nome), preco(o)),
                        ),
                        h('details', {}, h('summary', {}, 'Ver mensagem'), ...mensagem(o)),
                      ]
                    : [h('h3', { className: 'sovoz' }, o.nome), h('div', { className: 'msgp' }, ...mensagem(o))]),
                  h(
                    'div',
                    { className: 'fim' },
                    h(
                      'div',
                      {},
                      botao(
                        E.simulacao ? 'Simular agora' : 'Enviar agora',
                        (_, simulacao = E.simulacao) =>
                          confirmar(
                            simulacao ? 'Simular esta oferta?' : 'Enviar agora?',
                            E.simulacao
                              ? `${o.nome} vai para o histórico como simulada. Nada sai no WhatsApp.${atrasa(o)}`
                              : `${o.nome} vai já para o grupo ${E.destino?.nome ?? ''}, sem esperar o intervalo.${atrasa(o)}`,
                            E.simulacao ? 'Simular' : 'Enviar',
                            async () => {
                              const { situacao } = await api('enviar', { id: o.id, simulacao });
                              const m = {
                                enviada: 'Oferta enviada.',
                                simulada: 'Simulada. Veja em Histórico.',
                                desconectada: 'O número está desconectado. A oferta continua na fila.',
                                verificar: 'Sem confirmação. Confira no grupo.',
                                falhou: 'O envio falhou. Veja o motivo em Histórico.',
                              }[situacao];
                              avisar(m, !['enviada', 'simulada'].includes(situacao));
                              await ler(true);
                            },
                          ),
                        { c: i ? 'sec' : '' },
                      ),
                    ),
                    h(
                      'div',
                      { className: 'ferr' },
                      i
                        ? ferr('Adiantar', 'cima', async () => {
                            await api('priorizar', { id: o.id });
                            await ler(true);
                            avisar(
                              E.fila[0]?.id === o.id ? 'Agora é a próxima.' : 'Adiantada. Antes dela sai a que tem hora marcada.',
                            );
                          })
                        : null,
                      ferr('Marcar', 'relogio', () => marcar(o)),
                      ferr('Copiar', 'copia', () => copiar(o)),
                      o.comissao == null ? ferr('Editar', 'lapis', () => editar(o)) : null,
                      ferr('Descartar', 'lixo', () => descarta(o)),
                    ),
                  ),
                ),
              ),
            )
          : vazio(
              'ofertas',
              'A fila está vazia',
              'Aprove uma sugestão ou adicione ofertas.',
              link('Adicionar ofertas', '#ofertas/nova', 'b'),
            ),
        E.vencidas.length
          ? cartao(
              [
                'Venceram sem sair',
                E.vencidas.length > 1 ? botao('Conferir todas', () => conferirColadas({ ofertas: E.vencidas })) : '',
              ],
              h('p', { className: 'leve' }, 'O preço subiu ou ficou velho. Confira e devolva para a fila.'),
              h(
                'ul',
                { className: 'passos' },
                ...E.vencidas.map(o =>
                  h(
                    'li',
                    { 'data-id': o.id },
                    h(
                      'div',
                      {},
                      h('h3', {}, o.nome),
                      h(
                        'span',
                        { className: 'leve' },
                        `${rs(o.preco)}, preço visto ${quando(o.vista)}${o.retorno ? `. Motivo: ${o.retorno}` : ''}`,
                      ),
                    ),
                    tira(o),
                    botao('Conferir', () => editar(o)),
                  ),
                ),
              ),
            )
          : null,
      ),
    nova: () =>
      h(
        'div',
        { className: 'pilha' },
        cartao(
          ['Cole tudo de uma vez', h('span', { className: 'selo az' }, 'Agente')],
          form(
            async (d, f, m) => {
              m.textContent = 'O agente está lendo. Pode levar um minuto.';
              const r = await api('colar', d);
              m.textContent = '';
              if (!r.ofertas.length && !r.recusadas.length) throw Error('Não achei produto de pesca com link e preço.');
              conferirColadas(r, () => f.texto.value === d.texto && f.reset()); // o texto só some depois que as ofertas entram na fila
              return '';
            },
            campo(
              'Produtos copiados do seu painel de afiliado, com preço e link de cada um',
              'texto',
              { todo: true, required: true, rows: 5, placeholder: 'Vara Telescópica 2,10 m\nR$ 79,90\nhttps://meli.la/...' },
              'textarea',
            ),
            h(
              'div',
              { className: 'acoes todo' },
              env('Montar ofertas', 'clip'),
              link('Abrir painel de afiliado', 'https://www.mercadolivre.com.br/afiliados/hub', 'b sec', 'seta'),
            ),
          ),
        ),
        cartao(
          'Ou preencha uma oferta',
          formOferta(
            async (d, f) => {
              await api('ofertas', d);
              // a pessoa já começou a próxima enquanto esta ia: não apaga
              if (JSON.stringify(Object.fromEntries(new FormData(f))) === JSON.stringify(d)) f.reset();
              await ler();
              avisar('Oferta na fila.');
            },
            {},
            [env('Colocar na fila', 'mais')],
          ),
        ),
      ),
    hist: historico,
  };
  return [
    topo('Ofertas', 'Ofertas do grupo', 'Elas saem sozinhas no grupo, com foto e o preço conferido na hora.'),
    h(
      'div',
      { className: 'abas' },
      ...Object.entries(abas).map(([k, t]) =>
        h(
          'button',
          {
            'aria-pressed': String(k === abaOf),
            onclick: () => {
              location.hash = 'ofertas/' + k;
            },
          },
          t,
        ),
      ),
    ),
    corpo[abaOf](),
  ];
}
