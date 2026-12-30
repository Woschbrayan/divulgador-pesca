import { h, api, avisar, botao, campo, form, env, topo, cartao, manterFoco } from './base.js';
import { zap } from './pecas.js';
import { E, ler } from './estado.js';

// Escolha visual: cada opção é a própria mensagem.
function modelos() {
  const c = h(
    'div',
    { className: 'modelos', role: 'radiogroup', 'aria-label': 'Modelo da mensagem' },
    h('div', { className: 'roda' }),
  );
  const pinta = l =>
    c.replaceChildren(
      ...l.map(m =>
        h(
          'label',
          { className: 'modelo' },
          h(
            'span',
            { className: 'nome' },
            h('input', {
              type: 'radio',
              name: 'modelo',
              value: m.id,
              defaultChecked: m.usado,
              onchange: async () => {
                try {
                  await api('modelo', { modelo: m.id });
                  avisar(`Modelo ${m.nome} em uso.`);
                  await ler();
                } catch (e) {
                  avisar(e.message, true);
                  carrega();
                }
              },
            }),
            m.nome,
          ),
          zap(m.texto),
        ),
      ),
    );
  const carrega = () =>
    api('modelos', {}).then(
      r => manterFoco(c, () => pinta(r.modelos)),
      e => manterFoco(c, () => c.replaceChildren(h('p', { className: 'msg er' }, e.message), botao('Tentar de novo', carrega))),
    );
  carrega();
  return { cartao: cartao('Modelo da mensagem', c), carrega };
}

export function ajustes() {
  const a = E.ajustes,
    l = E.liga,
    m = modelos();
  return [
    topo('Ajustes', 'Do seu jeito'),
    m.cartao,
    h(
      'div',
      { className: 'g2' },
      h(
        'div',
        { className: 'pilha' },
        cartao(
          'Busca e ritmo',
          form(
            async d => {
              await api('ajustes', d);
              m.carrega(); // a linha final aparece na prévia
              await ler();
              return 'Ajustes salvos.';
            },
            campo(
              'O que procurar, separado por vírgula',
              'palavras',
              { todo: true, value: a.palavras.join(', '), rows: 3, required: true },
              'textarea',
            ),
            campo('Minutos entre envios', 'intervaloMin', {
              type: 'number',
              min: 10,
              max: 720,
              value: a.intervaloMin,
              required: true,
            }),
            campo('Máximo por dia', 'maxPorDia', { type: 'number', min: 1, max: 30, value: a.maxPorDia, required: true }),
            campo('Começa às (hora)', 'horaInicio', { type: 'number', min: 0, max: 23, value: a.horaInicio, required: true }),
            campo('Termina às (hora)', 'horaFim', { type: 'number', min: 1, max: 24, value: a.horaFim, required: true }),
            campo('Linha final das mensagens (opcional)', 'rodape', {
              todo: true,
              maxLength: 160,
              value: a.rodape,
              placeholder: 'Ex.: Chame um amigo pescador para o grupo',
            }),
            env('Salvar ajustes'),
          ),
        ),
        E.email
          ? cartao(
              h('h2', { id: 'senha' }, 'Trocar a senha'),
              form(
                async (d, f) => {
                  await api('senha', d);
                  f.reset();
                  setTimeout(() => location.reload(), 1200);
                  return 'Senha trocada. Entre de novo.';
                },
                campo('Senha atual', 'atual', { type: 'password', autocomplete: 'current-password', required: true }),
                campo('Nova senha', 'nova', {
                  type: 'password',
                  autocomplete: 'new-password',
                  minLength: 10,
                  required: true,
                }),
                h('p', { className: 'leve todo' }, 'Pelo menos 10 caracteres. Três palavras que só você juntaria já servem.'),
                h(
                  'label',
                  { className: 'ver todo' },
                  h('input', {
                    type: 'checkbox',
                    onchange: e => {
                      const f = e.target.form;
                      f.atual.type = f.nova.type = e.target.checked ? 'text' : 'password';
                    },
                  }),
                  'Mostrar senhas',
                ),
                env('Trocar senha'),
              ),
            )
          : '',
      ),
      h(
        'div',
        { className: 'pilha' },
        cartao(
          [
            'Conta do Mercado Livre',
            h('span', { className: 'selo ' + (E.conta ? 'ok' : '') }, E.conta ? 'Conectada' : 'Desconectada'),
          ],
          h(
            'p',
            {},
            E.conta
              ? `Conectada como ${E.conta.apelido || 'sua conta'}. As vendas aparecem em Relatórios.`
              : l.ml
                ? 'Conecte para liberar a pesquisa, as sugestões e as vendas da sua conta em Relatórios.'
                : 'O aplicativo está em análise. A conexão libera quando as chaves entrarem no servidor.',
          ),
          h(
            'div',
            { className: 'acoes', style: 'margin-top:16px' },
            E.conta
              ? botao('Desconectar', async () => {
                  await api('ml/sair', {});
                  await ler('tudo');
                })
              : l.ml
                ? botao(
                    'Conectar conta',
                    async () => {
                      location.assign((await api('ml/conectar', {})).url);
                    },
                    { c: '' },
                  )
                : null,
          ),
        ),
        cartao(
          'Ligações do servidor',
          h(
            'ul',
            { className: 'passos' },
            ...[
              ['Mercado Livre', l.ml, E.ml],
              ['Wosch WA', l.wosch, l.wosch ? 'Chave configurada' : 'Sem chave'],
              ['Shopee', l.shopee, E.busca],
            ].map(([t, ok, p]) =>
              h(
                'li',
                {},
                h('div', {}, h('h3', {}, t), h('span', { className: 'leve' }, p || '')),
                h('span', { className: 'selo ' + (ok ? 'ok' : 'at') }, ok ? 'Pronta' : 'Falta a chave'),
              ),
            ),
          ),
        ),
      ),
    ),
  ];
}
