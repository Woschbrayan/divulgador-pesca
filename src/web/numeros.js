import { h, ic, nu, quando, api, avisar, botao, campo, form, env, janela, fechar, confirmar } from './base.js';
import { E, mostrar, ler, tela } from './estado.js';

let relogioQR;
// +55 41 99999-9999. O WhatsApp guarda celulares antigos sem o nono dígito: aqui ele volta.
export const telefone = t => {
  const m = /^55(\d{2})(\d{4,5})(\d{4})$/.exec(t);
  if (!m) return '+' + t;
  const meio = m[2].length === 4 && /^[6-9]/.test(m[2]) ? '9' + m[2] : m[2];
  return `+55 (${m[1]}) ${meio}-${m[3]}`;
};
const retrato = (n, nome) => {
  const letras = nome
      .split(/\s+/)
      .slice(0, 2)
      .map(x => [...x][0] ?? '')
      .join('')
      .toUpperCase(),
    r = h('div', { className: 'retrato' }, n.telefone ? h('span', {}, letras) : ic('zap'));
  if (n.status === 'connected') {
    const i = h('img', { alt: '' });
    i.onload = () => r.prepend(i);
    i.src = `api/numeros/foto?instancia=${n.instancia}`;
  }
  return r;
};
export function numero(n) {
  const S = {
      connected: ['Conectado', 'ok'],
      reconnecting: ['Reconectando', 'at'],
      connecting: ['Conectando', 'at'],
      qr: ['Esperando QR code', 'at'],
      pairing: ['Esperando QR code', 'at'],
      logged_out: ['Desconectado', 'er'],
      ausente: ['Removido da Wosch WA', 'er'],
    },
    [t, c] = S[n.status] || ['Desconectado', ''],
    on = n.status === 'connected',
    d = { instancia: n.instancia };
  const nome = on ? n.perfil || n.nome : n.nome,
    dado = (v, x) => h('div', {}, h('b', {}, v), h('span', { className: 'leve' }, x));
  return h(
    'section',
    { className: 'cartao conta' + (on ? ' on' : '') },
    h(
      'div',
      { className: 'quem' },
      retrato(n, nome),
      h(
        'div',
        {},
        h('h2', {}, nome),
        n.telefone ? h('p', { className: 'fone' }, telefone(n.telefone)) : null,
        on && nome !== n.nome ? h('span', { className: 'leve' }, n.nome) : null,
      ),
      h('span', { className: 'selo ' + c }, t),
    ),
    on
      ? h(
          'div',
          { className: 'dados' },
          dado(nu(n.grupos), n.grupos === 1 ? 'grupo' : 'grupos'),
          dado(nu(n.enviadasHoje), 'envios hoje'),
          n.desde ? dado(quando(n.desde), 'conectado') : null,
        )
      : h('p', {}, 'Conecte pelo celular para usar este número.'),
    h(
      'div',
      { className: 'acoes' },
      on
        ? botao(E.destino?.instancia === n.instancia ? 'Trocar grupo' : 'Escolher grupo', () => grupos(n), { c: '' })
        : n.status !== 'ausente'
          ? botao('Conectar', () => parear(n.instancia), { c: '' })
          : null,
      on
        ? botao('Desconectar', () =>
            confirmar(
              'Desconectar o número?',
              'As ofertas param de sair por ele até você conectar de novo.',
              'Desconectar',
              async () => {
                await api('numeros/desconectar', d);
                await ler(true);
              },
              true,
            ),
          )
        : null,
      botao(
        'Remover',
        () =>
          confirmar(
            `Remover ${n.nome}?`,
            'O número sai deste painel e o histórico dele é apagado da Wosch WA. Não dá para desfazer.',
            'Remover número',
            async () => {
              await api('numeros/remover', d);
              await ler(true);
            },
            true,
          ),
        { c: 'sec perigo' },
      ),
    ),
  );
}
export function novoNumero() {
  janela(
    h('h2', {}, 'Conectar número'),
    h(
      'p',
      { style: 'margin-bottom:16px' },
      'Use um número separado, só para divulgar. O WhatsApp pode bloquear números com envio automático.',
    ),
    form(
      async d => {
        const { instancia } = await api('numeros/criar', d);
        await parear(instancia);
        if (tela === 'whatsapp') mostrar();
      },
      campo('Nome para reconhecer', 'nome', { todo: true, required: true, maxLength: 40, placeholder: 'Ofertas de pesca' }),
      h('div', { className: 'acoes todo', style: 'margin:0' }, env('Gerar QR code'), botao('Cancelar', fechar)),
    ),
  );
}
export async function parear(instancia, telefone) {
  clearTimeout(relogioQR);
  const q = h('div', { className: 'qr' }, h('div', { className: 'roda' })),
    m = h('p', { className: 'msg', role: 'status' }),
    porTel = h(
      'details',
      {},
      h('summary', {}, 'Conectar com código, sem câmera'),
      form(
        async d => parear(instancia, d.telefone),
        campo('Telefone com 55 e DDD', 'telefone', {
          todo: true,
          inputMode: 'tel',
          required: true,
          placeholder: '55 41 99999-9999',
        }),
        env('Gerar código'),
      ),
    );
  janela(
    h('h2', {}, telefone ? 'Digite o código no celular' : 'Leia o QR code'),
    h(
      'p',
      {},
      telefone
        ? 'No WhatsApp: Aparelhos conectados, Conectar com número de telefone.'
        : 'No WhatsApp do número: Aparelhos conectados, Conectar aparelho.',
    ),
    q,
    m,
    telefone ? null : porTel,
    h('div', { className: 'acoes' }, botao('Fechar', fechar)),
  );
  let ultimo;
  const pinta = r => {
    if (telefone ? r.codigo : r.qr) {
      const v = telefone ? r.codigo : r.qr;
      if (v !== ultimo) {
        ultimo = v;
        q.replaceChildren(
          telefone
            ? h('div', { className: 'codigo' }, v)
            : h('img', { src: 'data:image/png;base64,' + v, alt: 'QR code para conectar o WhatsApp' }),
        );
      }
    }
  };
  const olha = async () => {
    if (!q.isConnected) return; // fechou ou trocou de janela
    try {
      const r = await api('numeros/qr', { instancia });
      if (!q.isConnected) return;
      if (r.status === 'connected') {
        fechar();
        avisar('Número conectado.');
        return ler(true);
      }
      pinta(r);
      if (ultimo && !r.qr && !r.codigo && r.status !== 'connecting') {
        q.replaceChildren(botao('Gerar outro', () => parear(instancia, telefone), { c: '' }));
        m.textContent = 'O tempo acabou.';
        return;
      }
    } catch (e) {
      m.textContent = e.message;
    }
    relogioQR = setTimeout(olha, 2500);
  };
  try {
    pinta(await api('numeros/conectar', { instancia, telefone }));
    olha();
  } catch (e) {
    q.replaceChildren(botao('Tentar de novo', () => parear(instancia, telefone), { c: '' }));
    m.className = 'msg er';
    m.textContent = e.message;
  }
}
export function grupos(n) {
  const l = h('div', { className: 'lista' }),
    filtro = h('input', { type: 'search', placeholder: 'Buscar grupo', 'aria-label': 'Buscar grupo' });
  let todos = [];
  const pinta = () => {
    const v = todos.filter(g => g.nome.toLowerCase().includes(filtro.value.toLowerCase()));
    l.replaceChildren(
      ...(v.length
        ? v.map(g => {
            const b = h(
              'button',
              {},
              h('span', {}, g.nome),
              h('span', { className: 'leve' }, g.pessoas ? `${nu(g.pessoas)} pessoas` : ''),
            );
            b.onclick = async () => {
              b.disabled = true;
              try {
                await api('destino', { instancia: n.instancia, grupo: g.jid });
                fechar(b);
                avisar(`Destino: ${g.nome}`);
                ler(true);
              } catch (e) {
                avisar(e.message, true);
                b.disabled = false;
              }
            };
            return b;
          })
        : [h('p', {}, 'Nenhum grupo encontrado. Coloque o número no grupo e atualize.')]),
    );
  };
  const busca = async atualizar => {
    l.replaceChildren(h('div', { className: 'roda' }));
    try {
      todos = (await api('numeros/grupos', { instancia: n.instancia, atualizar })).grupos;
      pinta();
    } catch (e) {
      l.replaceChildren(h('p', { className: 'msg er' }, e.message));
    }
  };
  filtro.oninput = pinta;
  janela(
    h('h2', {}, 'Para qual grupo?'),
    filtro,
    l,
    h(
      'div',
      { className: 'acoes' },
      botao('Atualizar lista', () => busca(true), { i: 'gira' }),
      botao('Fechar', fechar),
    ),
  );
  busca(false);
}

// Uma janela só para começar a enviar. Se a senha ainda é a provisória, a troca acontece aqui mesmo.
export function ligar() {
  const { intervaloMin, horaInicio, horaFim, maxPorDia } = E.ajustes,
    senha = (rotulo, nome, extra) => campo(rotulo, nome, { todo: true, type: 'password', required: true, ...extra });
  janela(
    h('h2', {}, 'Ligar o envio automático'),
    h(
      'p',
      { style: 'margin-bottom:14px' },
      `As ofertas passam a sair sozinhas no grupo ${E.destino.nome}, com a foto: uma a cada ${intervaloMin} minutos, das ${horaInicio}h às ${horaFim}h, até ${maxPorDia} por dia.`,
    ),
    form(
      async d => {
        const { entrar } = await api('ligar', d);
        if (entrar) {
          setTimeout(() => location.reload(), 1800);
          return 'Envio ligado. Entre de novo com a senha nova.';
        }
        fechar();
        avisar('Envio automático ligado.');
        await ler(true);
      },
      ...(E.senhaFraca
        ? [
            h(
              'p',
              { className: 'nota at todo' },
              'Falta trocar a senha provisória: quem entra aqui consegue mandar mensagem no seu grupo.',
            ),
            senha('Senha atual', 'atual', { autocomplete: 'current-password' }),
            senha('Senha nova (10 letras ou mais)', 'nova', { autocomplete: 'new-password', minLength: 10 }),
          ]
        : []),
      h('div', { className: 'acoes todo', style: 'margin:0' }, env('Ligar envio'), botao('Cancelar', fechar)),
    ),
  );
}
