import { h, ic, api, avisar, botao, vazio, topo, cartao, confirmar } from './base.js';
import { numero, novoNumero, parear, ligar } from './numeros.js';
import { copiarTexto } from './ofertas.js';
import { E, ler } from './estado.js';

const DESCRICAO = `Ofertas de pesca escolhidas todo dia: varas, molinetes, iscas e acessórios.

Os links são de afiliado: podemos receber comissão, e você não paga nada a mais por isso.

Preço e cupom mudam sem aviso. Confira na loja antes de comprar.

Para parar de receber, é só sair do grupo.`;

const dicas = (t, l) =>
  cartao(t, h('ul', { className: 'dicas' }, ...l.map(([b, x]) => h('li', {}, ic('ok'), h('span', {}, h('b', {}, b), ' ', x)))));

// Enquanto nada está conectado, a tela tem um assunto só: conectar.
const comeco = n =>
  h(
    'section',
    { className: 'cartao conecte' },
    h('span', { className: 'icone' }, ic('zap')),
    h('h2', {}, 'Conecte seu WhatsApp'),
    h('p', { className: 'leve' }, 'Use o celular do número que vai mandar as ofertas. De preferência, um número só para isso.'),
    botao('Conectar meu WhatsApp', () => (n ? parear(n.instancia) : novoNumero()), { c: '', i: 'zap' }),
    h(
      'ol',
      { className: 'caminho' },
      ...[
        ['Toque no botão', 'O QR code aparece aqui na tela.'],
        ['Abra o WhatsApp no celular', 'Entre em Aparelhos conectados e toque em Conectar aparelho.'],
        ['Aponte para o QR code', 'Depois você escolhe o grupo e manda um teste.'],
      ].map(([b, x]) => h('li', {}, h('div', {}, h('b', {}, b), h('span', { className: 'leve' }, x)))),
    ),
  );

export function whatsapp() {
  const lista = h('div', { className: 'pilha' }, h('div', { className: 'roda' }));
  const caminho = h(
    'ol',
    { className: 'caminho' },
    ...[
      ['Conecte o número', 'Leia o QR code com o celular que vai divulgar.'],
      ['Escolha o grupo', 'O número já precisa estar nele.'],
      ['Envie um teste', 'Depois você liga o envio real, quando quiser.'],
    ].map(([b, x]) => h('li', {}, h('div', {}, h('b', {}, b), h('span', { className: 'leve' }, x)))),
  );
  const mais = botao('Outro número', novoNumero, { i: 'mais' });
  mais.hidden = true; // sem nenhum número, o botão fica só no meio da tela
  const carrega = async () => {
    try {
      const { numeros } = await api('numeros', {});
      const so =
        E.liga.wosch && !E.destino && numeros.length < 2 && !numeros.some(n => ['connected', 'ausente'].includes(n.status));
      mais.hidden = !numeros.length || so;
      destino.hidden = so;
      quadro.className = so ? '' : 'g2';
      if (so) return lista.replaceChildren(comeco(numeros[0]));
      caminho.classList.toggle(
        'ja',
        numeros.some(n => n.status === 'connected'),
      );
      lista.replaceChildren(
        ...(numeros.length
          ? numeros.map(numero)
          : [
              vazio(
                'zap',
                'Nenhum número conectado',
                E.liga.wosch
                  ? 'Use um número só para divulgar, nunca o seu pessoal: o WhatsApp pode bloquear envios automáticos.'
                  : 'Falta colocar a chave da Wosch WA no servidor.',
                E.liga.wosch ? botao('Conectar número', novoNumero, { c: '', i: 'mais' }) : null,
              ),
            ]),
      );
    } catch (e) {
      lista.replaceChildren(vazio('alerta', 'Não consegui falar com a Wosch WA', e.message, botao('Tentar de novo', carrega)));
    }
  };
  const destino = cartao(
      [
        'Destino das ofertas',
        h('span', { className: 'selo ' + (E.simulacao ? 'at' : 'ok') }, E.simulacao ? 'Simulação' : 'Envio real'),
      ],
      E.destino
        ? h(
            'div',
            { className: 'pilha' },
            h(
              'div',
              {},
              h('h3', {}, E.destino.nome),
              h('span', { className: 'leve' }, E.destino.numero ? `Pelo número ${E.destino.numero}` : 'Definido no servidor'),
            ),
            h(
              'div',
              { className: 'acoes' },
              botao('Enviar mensagem de teste', () =>
                confirmar(
                  'Enviar um teste?',
                  `Uma mensagem de verdade vai para o grupo ${E.destino.nome}.`,
                  'Enviar teste',
                  async () => {
                    await api('teste', {});
                    avisar('Teste enviado. Confira no grupo.');
                  },
                ),
              ),
              E.simulacao
                ? botao('Ligar envio automático', ligar, { c: '' })
                : botao('Voltar para simulação', async () => {
                    await api('modo', { real: false });
                    await ler(true);
                  }),
            ),
          )
        : caminho,
    ),
    quadro = h('div', { className: 'g2' }, lista, destino),
    orienta = h(
      'details',
      { className: 'verdicas' },
      h('summary', {}, 'Dicas para o grupo e para a comissão'),
      h(
        'div',
        { className: 'orienta' },
        dicas('Para a comissão contar', [
          ['Cadastre o grupo no programa de afiliados.', 'O Mercado Livre só paga por divulgação em canal informado antes.'],
          ['Não mude o link.', 'Ele vai na mensagem do jeito que você colou.'],
          ['Avise que é publicidade.', 'O #publi já entra em toda mensagem.'],
        ]),
        cartao(
          'Descrição para o grupo',
          h('p', { className: 'descricao' }, DESCRICAO),
          h(
            'div',
            { className: 'acoes' },
            botao('Copiar', async () =>
              (await copiarTexto(DESCRICAO))
                ? avisar('Copiado. Cole na descrição do grupo.')
                : avisar('Não deu para copiar. Selecione o texto e copie.', true),
            ),
          ),
        ),
        dicas('Para não ser bloqueado', [
          ['Use um número só para isso.', 'Se ele cair, o seu pessoal continua funcionando.'],
          ['Aqueça antes.', 'Número novo: converse normalmente por alguns dias antes de ligar o envio.'],
          ['Comece devagar.', 'De 4 a 6 ofertas por dia na primeira semana. Você muda isso em Ajustes.'],
          ['Só em grupos que aceitaram.', 'Quem denuncia a mensagem é quem derruba o número.'],
        ]),
      ),
    );
  carrega();
  return [topo('WhatsApp', 'Números conectados', 'O número entra no grupo e envia as ofertas aprovadas.', mais), quadro, orienta];
}
