import { h, ic, api, avisar, botao, campo, form, env, link, janela, fechar, horario, relogio, inicioDoDia } from './base.js';
import { zap, br } from './pecas.js';
import { E, ler } from './estado.js';
import { separar } from './separar.js';

const camposOferta = (o = {}) => [
  campo('Link de afiliado', 'link', {
    type: 'url',
    todo: true,
    required: true,
    placeholder: 'https://meli.la/...',
    defaultValue: o.link ?? '',
    readOnly: !!o.link,
  }),
  campo('Nome do produto', 'nome', { todo: true, required: true, defaultValue: o.nome ?? '' }),
  campo('Preço agora', 'preco', { inputMode: 'decimal', required: true, placeholder: '54,99', defaultValue: br(o.preco) }),
  campo('Preço antes (opcional)', 'preco_antes', { inputMode: 'decimal', defaultValue: br(o.preco_antes) }),
  campo('Cupom (opcional)', 'cupom', { todo: true, defaultValue: o.cupom ?? '' }),
  campo('Frase (opcional)', 'chamada', { todo: true, maxLength: 120, defaultValue: o.chamada ?? '' }),
  h(
    'div',
    { className: 'todo', style: 'margin-top:-4px' },
    botao('Escrever frase para mim', async b => {
      const f = b.form;
      avisar('O agente está escrevendo...');
      f.chamada.value = (await api('frase', { nome: f.nome.value })).frase;
      f.dispatchEvent(new Event('mudou'));
      avisar('Frase pronta. Confira.');
    }),
  ),
  campoFoto(o),
];
export const urlFoto = o => `api/foto?id=${o.id}&v=${o.foto}`;
async function reduzir(arq) {
  // no máximo 1080 px, em JPEG
  const i = await createImageBitmap(arq).catch(() => {
      throw Error('Não consegui abrir essa imagem. Use JPG ou PNG.');
    }),
    k = Math.min(1, 1080 / Math.max(i.width, i.height)),
    c = h('canvas', { width: Math.max(1, Math.round(i.width * k)), height: Math.max(1, Math.round(i.height * k)) }),
    g = c.getContext('2d');
  g.fillStyle = '#fff';
  g.fillRect(0, 0, c.width, c.height);
  g.drawImage(i, 0, 0, c.width, c.height);
  for (const q of [0.85, 0.7, 0.5]) {
    const u = c.toDataURL('image/jpeg', q);
    if (u.length < 850_000) return u;
  }
  throw Error('Essa foto é grande demais.');
}
function campoFoto(o) {
  const valor = h('input', { type: 'hidden', name: 'foto' }),
    arq = h('input', { type: 'file', accept: 'image/*', hidden: true, 'aria-label': 'Foto do produto' }),
    ver = h('div', { className: 'mini' }),
    tirar = botao('Tirar', () => {
      valor.value = o.foto || guardada ? 'remover' : '';
      mostra(null);
    });
  let guardada = null; // foto que este link já tinha de outra vez
  const mostra = u => {
    ver.replaceChildren(u ? h('img', { src: u, alt: 'Foto da oferta' }) : ic('peixe'));
    tirar.hidden = !u;
    ver.dispatchEvent(new Event('mudou', { bubbles: true }));
  };
  valor.guardada = u => {
    if (o.foto || u === guardada) return;
    guardada = u;
    if (valor.value === 'remover') valor.value = '';
    if (!valor.value) mostra(u);
  };
  const usar = f => (valor.pronta = reduz(f));
  const reduz = async f => {
    if (!f) return;
    try {
      valor.value = await reduzir(f);
      mostra(valor.value);
    } catch (e) {
      avisar(e.message, true);
    }
  };
  arq.onchange = () => {
    usar(arq.files[0]);
    arq.value = '';
  };
  mostra(o.foto ? urlFoto(o) : null);
  const c = h(
    'div',
    { className: 'todo cfoto' },
    valor,
    arq,
    ver,
    h(
      'div',
      {},
      h('b', {}, 'Foto (opcional)'),
      h('span', { className: 'leve' }, 'Escolha ou cole aqui. Ela vai junto com a mensagem.'),
      h(
        'div',
        { className: 'acoes' },
        botao('Escolher foto', () => arq.click()),
        tirar,
      ),
    ),
  );
  queueMicrotask(() => {
    const f = c.closest('form');
    f?.addEventListener('reset', () => {
      valor.value = '';
      guardada = null;
      mostra(null);
    });
    f?.addEventListener('paste', e => {
      const a = [...e.clipboardData.files].find(x => x.type.startsWith('image/'));
      if (a) {
        e.preventDefault();
        usar(a);
      }
    });
  });
  return c;
}
// Mensagem montada enquanto a pessoa preenche. Quem monta é o servidor, igual ao envio.
export const previa = () => {
  const c = h('div', { className: 'previa', 'aria-live': 'polite' }),
    dica = t =>
      c.replaceChildren(h('span', { className: 'leve' }, 'Como vai aparecer no grupo'), h('p', { className: 'espera' }, t));
  let t,
    vez = 0;
  dica('Preencha link, nome e preço para ver a mensagem.');
  const monta = async () => {
    const f = c.closest('form'),
      n = ++vez;
    if (!f?.link.value || !f.nome.value || !f.preco.value) return dica('Preencha link, nome e preço para ver a mensagem.');
    try {
      const { texto, guardada } = await api('previa', { ...Object.fromEntries(new FormData(f)), foto: '' });
      if (n !== vez) return;
      f.elements.foto.guardada(guardada ? urlFoto(guardada) : null);
      const img = f.querySelector('.mini img');
      c.replaceChildren(
        h('span', { className: 'leve' }, 'Como vai aparecer no grupo'),
        h('div', {}, img ? h('img', { className: 'zapfoto', src: img.src, alt: '' }) : null, zap(texto)),
      );
    } catch (e) {
      if (n === vez) dica(e.message);
    }
  };
  queueMicrotask(() => {
    const f = c.closest('form'),
      logo = () => {
        clearTimeout(t);
        t = setTimeout(monta, 450);
      };
    f?.addEventListener('input', logo);
    f?.addEventListener('mudou', logo);
    f?.addEventListener('reset', logo);
    monta();
  });
  return c;
};
export const formOferta = (envia, o, botoes) => {
  const f = form(
    envia,
    h('div', { className: 'form campos' }, ...camposOferta(o)),
    previa(),
    h('div', { className: 'acoes todo', style: 'margin:0' }, botoes),
  );
  f.classList.add('lado');
  // colou a mensagem inteira do aplicativo no campo do link: separa em link, nome e preço
  f.link.addEventListener('paste', e => {
    const t = e.clipboardData.getData('text');
    if (f.link.readOnly || !/https:\/\/\S+/.test(t) || /^\s*\S+\s*$/.test(t)) return;
    e.preventDefault();
    preencher(f, separar(t));
  });
  return f;
};
export function preencher(f, o) {
  for (const k of ['link', 'nome', 'preco']) if (o[k] && !(k !== 'link' && f[k].value)) f[k].value = o[k];
  f.dispatchEvent(new Event('mudou'));
  (['link', 'nome', 'preco'].map(k => f[k]).find(c => !c.value) ?? f.preco).focus();
}
// O iPhone só deixa copiar logo depois do toque: chame antes de falar com o servidor.
export const copiarTexto = texto =>
  (navigator.clipboard?.writeText(texto) ?? Promise.reject()).then(
    () => true,
    () => {
      const a = h('textarea', { value: texto });
      document.body.append(a);
      a.select();
      const ok = document.execCommand('copy');
      a.remove();
      return ok;
    },
  );
export async function copiar(o) {
  const copiou = copiarTexto(o.texto);
  await api('segurar', { id: o.id, sim: true });
  const ok = await copiou;
  janela(
    h('h2', {}, ok ? 'Mensagem copiada' : 'Copie a mensagem'),
    h(
      'p',
      {},
      'Cole no grupo pelo seu WhatsApp. Ela fica parada na fila por 15 minutos. Quando enviar, marque aqui para não sair de novo.',
    ),
    ok ? null : h('textarea', { value: o.texto, readOnly: true, rows: 8, 'aria-label': 'Mensagem', style: 'margin-top:14px' }),
    h(
      'div',
      { className: 'acoes' },
      botao(
        'Já enviei',
        async b => {
          await api('marcar', { id: o.id });
          fechar(b);
          avisar('Marcada como enviada.');
          await ler(true);
        },
        { c: '' },
      ),
      botao('Não vou enviar', async b => {
        await api('segurar', { id: o.id, sim: false });
        fechar(b);
        await ler(true);
      }),
    ),
  );
}
export function editar(o) {
  janela(
    h('h2', {}, o.status === 'expirada' ? 'Confirme o preço' : 'Editar oferta'),
    h('p', { style: 'margin-bottom:14px' }, 'Confira o preço no seu painel de afiliado. Ao salvar, ela vale por mais 6 horas.'),
    formOferta(
      async (d, f) => {
        await api('editar', { ...d, id: o.id });
        fechar(f);
        avisar('Oferta na fila.');
        await ler(true);
      },
      o,
      [env('Salvar'), botao('Cancelar', fechar)],
    ),
    'larga',
  );
}
export const acaoHist = o =>
  ['verificar', 'falhou'].includes(o.status)
    ? botao('Resolver', () => {
        const vai = (saiu, m) => async b => {
          const { situacao } = await api('resolver', { id: o.id, saiu });
          fechar(b);
          avisar(
            {
              expirada: 'O preço venceu. Confira em Fila, na lista Venceram sem sair.',
              proxima_busca: 'O preço venceu. Ela volta na próxima busca se ainda valer.',
            }[situacao] || m,
          );
          await ler(true);
        };
        janela(
          h('h2', {}, 'Essa mensagem saiu no grupo?'),
          h('p', {}, 'Abra o grupo no celular e procure por ela antes de responder.'),
          zap(o.texto || o.nome),
          h(
            'div',
            { className: 'acoes' },
            botao('Sim, saiu', vai(true, 'Marcada como enviada.'), { c: '' }),
            botao('Não saiu, devolver à fila', vai(false, 'De volta na fila.')),
            botao('Cancelar', fechar),
          ),
        );
      })
    : o.repete
      ? botao('Divulgar de novo', () =>
          janela(
            h('h2', {}, 'Divulgar de novo'),
            h('p', { style: 'margin-bottom:14px' }, 'Confira se o preço continua valendo no seu painel de afiliado.'),
            formOferta(
              async (d, f) => {
                await api('ofertas', { ...d, repetir: true });
                fechar(f);
                avisar('Oferta na fila.');
                await ler(true);
              },
              o,
              [env('Colocar na fila'), botao('Cancelar', fechar)],
            ),
            'larga',
          ),
        )
      : null;
export function divulgar(o) {
  janela(
    h('h2', {}, 'Preparar divulgação'),
    h('p', {}, 'Preencha com o que aparece no seu painel de afiliado. Os dados da pesquisa não vão para a mensagem.'),
    h('p', { style: 'margin:14px 0' }, link('Abrir produto', o.link, '')),
    formOferta(
      async (d, f) => {
        await api('aprovar', { ...d, id: o.id });
        fechar(f);
        avisar('Oferta na fila.');
        await ler(true);
      },
      {},
      [env('Aprovar'), botao('Cancelar', fechar)],
    ),
    'larga',
  );
}

// O agente só propõe. Nada entra na fila sem a pessoa conferir.
// Serve também para as vencidas (com id): aí começam desmarcadas, porque o preço precisa ser visto de novo.
export function conferirColadas({ ofertas, recusadas = [] }, entrou) {
  const d = document.querySelector('#janela');
  // outra janela aberta: espera ela fechar
  if (d.open)
    return d.addEventListener('close', () => setTimeout(() => conferirColadas({ ofertas, recusadas }, entrou)), { once: true });
  const itens = ofertas.map(o => {
    const er = h('p', { className: 'msg er todo', role: 'alert' }),
      vai = h('input', { type: 'checkbox', defaultChecked: !o.id, 'aria-label': `Incluir ${o.nome}` }),
      f = h(
        'form',
        { className: 'form conf' + (o.id ? ' rever' : ''), onsubmit: e => e.preventDefault() },
        h('div', { className: 'todo linha' }, vai, link(o.link, o.link, '')),
        campo('Nome do produto', 'nome', { todo: true, defaultValue: o.nome }),
        campo('Preço agora', 'preco', { inputMode: 'decimal', defaultValue: br(o.preco) }),
        campo('Preço antes', 'preco_antes', { inputMode: 'decimal', defaultValue: br(o.preco_antes) }),
        campo('Cupom', 'cupom', { todo: true, maxLength: 30, defaultValue: o.cupom ?? '' }),
        campo('Frase', 'chamada', { todo: true, maxLength: 120, defaultValue: o.chamada ?? '' }),
        er,
      );
    return { o, f, er, vai };
  });
  const n = ofertas.length,
    vencidas = !!ofertas[0]?.id;
  janela(
    h('h2', {}, n ? `Confira ${n === 1 ? 'a oferta' : `as ${n} ofertas`}` : 'Nenhuma oferta pronta'),
    n
      ? h(
          'p',
          {},
          vencidas
            ? 'Abra cada link, acerte o preço e marque as que conferiu. Elas valem por mais 6 horas.'
            : 'Abra o link se tiver dúvida. Desmarque o que não quiser divulgar.',
        )
      : null,
    ...itens.map(x => x.f),
    recusadas.length
      ? h(
          'details',
          { className: 'fora', open: !n },
          h('summary', {}, `${recusadas.length} ${recusadas.length === 1 ? 'ficou' : 'ficaram'} de fora`),
          h('ul', {}, ...recusadas.map(x => h('li', {}, h('b', {}, x.nome), `: ${x.motivo}`))),
        )
      : null,
    h(
      'div',
      { className: 'acoes todo' },
      n
        ? botao(
            'Pôr na fila',
            async b => {
              let foi = 0,
                erros = 0;
              for (const x of itens) {
                if (!x.f.isConnected || !x.vai.checked) continue;
                x.er.textContent = '';
                try {
                  const d = Object.fromEntries(new FormData(x.f));
                  await (x.o.id ? api('editar', { ...d, id: x.o.id }) : api('ofertas', { ...d, link: x.o.link }));
                  x.f.remove();
                  foi++;
                } catch (e) {
                  x.er.textContent = e.message;
                  erros++;
                }
              }
              const jaForam = itens.some(x => !x.f.isConnected);
              if (!erros && !jaForam) throw Error('Marque pelo menos uma oferta.');
              if (!erros) entrou?.();
              if (!erros) fechar(b);
              else itens.find(x => x.er.textContent)?.er.scrollIntoView({ block: 'center' });
              if (foi) avisar(foi === 1 ? '1 oferta entrou na fila.' : `${foi} ofertas entraram na fila.`);
              else if (erros) avisar('Confira os avisos em vermelho.', true);
              await ler(true);
            },
            { c: '' },
          )
        : null,
      botao(n && !vencidas ? 'Descartar' : 'Fechar', fechar),
    ),
    'larga',
  );
}

// Escolher a hora de uma oferta da fila.
export function marcar(o) {
  const { horaInicio, horaFim } = E.ajustes,
    ja = o.agenda > Date.now(),
    // próxima meia hora em que ela cabe, longe das outras marcadas
    sugestao = () => {
      const passo = 18e5,
        perto = v =>
          E.fila.some(x => x.id !== o.id && x.agenda > Date.now() && Math.abs(x.agenda - v) < E.ajustes.intervaloMin * 60_000);
      let v = Math.ceil(Math.max(Date.now() + 5 * 60_000, o.sai && o.sai <= o.vence ? o.sai : 0) / passo) * passo;
      for (let i = 0; i < 48 && perto(v); i++) v += passo;
      return v;
    },
    salva = async (quando, m, el) => {
      await api('agendar', { id: o.id, quando });
      fechar(el);
      avisar(m);
      await ler(true);
    };
  janela(
    h('h2', {}, 'Marcar hora'),
    h(
      'p',
      { style: 'margin-bottom:14px' },
      `${o.nome}. O preço vale até ${horario(o.vence)}, e os envios saem das ${horaInicio}h às ${horaFim}h.`,
    ),
    form(
      async (d, f) => {
        const [hh, mm] = d.hora.split(':');
        let q = inicioDoDia() + hh * 36e5 + mm * 6e4;
        if (q <= Date.now()) q += 864e5; // passou de hoje: é amanhã
        await salva(q, `Marcada para ${horario(q)}.`, f);
      },
      campo('Hora', 'hora', {
        todo: true,
        type: 'time',
        required: true,
        defaultValue: relogio(ja ? o.agenda : sugestao()),
      }),
      h('p', { className: 'leve todo' }, 'As outras esperam: o intervalo antes dela fica livre.'),
      h(
        'div',
        { className: 'acoes todo', style: 'margin:0' },
        env('Marcar'),
        ja ? botao('Tirar a hora', b => salva(0, 'Sem hora marcada. Volta a seguir a fila.', b)) : null,
        botao('Cancelar', fechar),
      ),
    ),
  );
}
