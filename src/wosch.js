// Cliente da Wosch WA. Só mexe nos números criados por este painel (tabela numeros).
async function pedir(w, caminho, { metodo = 'GET', corpo, espera = 35_000 } = {}) {
  if (!w.chave) throw Object.assign(new Error('Falta a chave da Wosch WA no servidor.'), { status: 409 });
  let r;
  try {
    r = await fetch(`${w.url}/api/v1${caminho}`, {
      method: metodo,
      signal: AbortSignal.timeout(espera),
      body: corpo ? JSON.stringify(corpo) : undefined,
      headers: { 'X-API-Key': w.chave, ...(corpo ? { 'Content-Type': 'application/json' } : {}) },
    });
  } catch (e) {
    throw Object.assign(
      new Error(
        e.cause?.code === 'ECONNREFUSED'
          ? 'Wosch WA fora do ar'
          : e.name === 'TimeoutError'
            ? 'A Wosch WA demorou demais para responder'
            : 'A Wosch WA não respondeu',
      ),
      { status: 502, recusou: e.cause?.code === 'ECONNREFUSED' },
    );
  }
  return { s: r.status, j: await r.json().catch(() => ({})) };
}
const certo = ({ s, j }) => {
  if (s < 300) return j;
  const m =
    s === 401
      ? 'A Wosch WA não aceitou a chave.'
      : s === 403
        ? `A chave da Wosch WA não tem permissão: ${j.error?.message || ''}`
        : j.error?.message || `A Wosch WA respondeu ${s}`;
  throw Object.assign(new Error(m), { status: s === 404 ? 404 : 502, origem: s });
};
const id = n => encodeURIComponent(n);

// Resultado: enviada | desconectada (problema do número ou da chave, tenta depois) | falhou | verificar (incerto, nunca reenvia sozinho)
export async function enviarGrupo(w, texto, imagem) {
  const corpo = imagem
    ? {
        to: w.grupo,
        media: {
          ...(typeof imagem === 'string' ? { url: imagem } : { base64: imagem.toString('base64'), mimetype: 'image/jpeg' }),
          caption: texto,
        },
      }
    : { to: w.grupo, text: texto };
  let s, j;
  try {
    ({ s, j } = await pedir(w, `/instances/${id(w.instancia)}/messages/${imagem ? 'image' : 'text'}`, {
      metodo: 'POST',
      corpo,
      espera: 100_000,
    }));
  } catch (e) {
    return { status: e.recusou || e.status === 409 ? 'desconectada' : 'verificar', retorno: e.message };
  }
  if (s === 200) return { status: 'enviada', retorno: `mensagem ${j.message_id ?? j.id ?? ''}`.trim() };
  if (s === 202) return { status: 'verificar', retorno: 'a Wosch WA recebeu, mas ainda não confirmou o envio' };
  if (s === 409) return { status: 'desconectada', retorno: j.error?.message || 'número desconectado' };
  if (s === 401 || s === 403) return { status: 'desconectada', retorno: 'a Wosch WA não aceitou a chave deste painel' };
  if (s === 429 || /limite diário/i.test(j.error?.message || ''))
    return { status: 'desconectada', retorno: j.error?.message || 'limite de envios da Wosch WA atingido' };
  if (s >= 500) return { status: 'verificar', retorno: 'a Wosch WA falhou no meio do envio' };
  return { status: 'falhou', retorno: j.error?.message || 'a Wosch WA recusou a mensagem' };
}

export const listarNumeros = async w => certo(await pedir(w, '/instances')).data;
export const criarNumero = async (w, nome) =>
  certo(
    await pedir(w, '/instances', {
      metodo: 'POST',
      corpo: {
        name: nome,
        history_days: 1, // só para divulgar: guarda o mínimo de conversa e envia devagar
        settings: {
          sync_full_history: false,
          store_raw: false,
          ignore_status: true,
          ignore_channels: true,
          webhook_events: [],
          rate_per_minute: 4,
          daily_limit: 60,
          jitter_min_ms: 2000,
          jitter_max_ms: 7000,
          typing_simulation: true,
        },
      },
    }),
  );
export const conectarNumero = async (w, n, telefone) =>
  certo(
    await pedir(w, `/instances/${id(n)}/connect`, {
      metodo: 'POST',
      corpo: telefone ? { method: 'code', phone: telefone } : { method: 'qr' },
    }),
  );
export const statusNumero = async (w, n) => certo(await pedir(w, `/instances/${id(n)}/status`));
export const qrNumero = async (w, n) => {
  const r = await pedir(w, `/instances/${id(n)}/qr`);
  return r.s === 409 ? null : certo(r);
};
export const desconectarNumero = async (w, n) => certo(await pedir(w, `/instances/${id(n)}/logout`, { metodo: 'POST' }));
export const apagarNumero = async (w, n) => certo(await pedir(w, `/instances/${id(n)}`, { metodo: 'DELETE' }));
export const listarGrupos = async (w, n = w.instancia) => certo(await pedir(w, `/instances/${id(n)}/groups`)).data;
export const atualizarGrupos = async (w, n) => certo(await pedir(w, `/instances/${id(n)}/sync/groups`, { metodo: 'POST' }));

// Nome do perfil: a instância nem sempre traz, mas o próprio número aparece nos contatos.
export const nomePerfil = async (w, n, telefone) => {
  const eu = certo(await pedir(w, `/instances/${id(n)}/contacts?q=${id(telefone)}`, { espera: 6000 })).data?.find(
    c => c.phone === telefone,
  );
  return eu?.push_name || eu?.saved_name || eu?.business_name || null;
};
// Pede só o endereço da foto e baixa sem a chave: ela não pode ir junto para o servidor de imagens do WhatsApp.
export const fotoPerfil = async (w, n, jid) => {
  const { url } = certo(await pedir(w, `/instances/${id(n)}/avatar/${id(jid)}?full=true&format=json`, { espera: 8000 }));
  const u = new URL(url);
  if (u.protocol !== 'https:' || !/(^|\.)whatsapp\.net$/.test(u.hostname)) throw Error('endereço de foto inesperado');
  const r = await fetch(u, { signal: AbortSignal.timeout(8000), redirect: 'error' });
  if (!r.ok || !/^image\/jpeg/.test(r.headers.get('content-type') ?? '')) throw Error('sem foto');
  const f = Buffer.from(await r.arrayBuffer());
  if (f.length > 2_000_000) throw Error('foto grande demais');
  return f;
};
