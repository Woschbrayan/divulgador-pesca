// O que a página do link de afiliado mostra para qualquer um: nome, preço de agora e foto.
// É a mesma leitura que o WhatsApp faz para montar a prévia de um link.
const CABECALHO = { 'User-Agent': 'WoschRadar/1.0', 'Accept-Language': 'pt-BR' };
const ENTIDADE = { amp: '&', quot: '"', lt: '<', gt: '>', apos: "'" };
const decodifica = s =>
  s.replace(/&(?:#(\d+)|#x([\da-f]+)|(amp|quot|lt|gt|apos));/gi, (_, d, x, n) =>
    n ? ENTIDADE[n.toLowerCase()] : String.fromCodePoint(d ? Number(d) : parseInt(x, 16)),
  );

export function lerPagina(html) {
  const meta = p => {
    const m = new RegExp(`<meta[^>]*property="og:${p}"[^>]*content="([^"]*)"`, 'i').exec(html);
    return m ? decodifica(m[1]).trim() : '';
  };
  const m = /^(.+?)\s+-\s+R\$\s*(\d{1,3}(?:\.\d{3})*|\d+)(?:,(\d{1,2}))?$/.exec(meta('title').replace(/\u00a0/g, ' '));
  if (!m) return null;
  // a prévia vem pequena e em webp; a mesma foto grande em jpeg serve no WhatsApp
  const f = /^https:\/\/http2\.mlstatic\.com\/(D_(?:Q_|NQ_|NP_|2X_)*)([\w]+-ML[A-Z]\d+_\d{6})-[A-Z]+\.\w+$/.exec(meta('image'));
  return {
    nome: m[1],
    preco: Number(m[2].replace(/\./g, '') + '.' + (m[3] ?? '00').padEnd(2, '0')),
    foto: f ? `https://http2.mlstatic.com/D_NQ_NP_${f[2]}-F.jpg` : null,
  };
}

export async function lerLink(link) {
  const u = new URL(link);
  if (u.protocol !== 'https:' || !/^(meli\.la|(www\.)?mercadolivre\.com(\.br)?)$/.test(u.hostname)) return null;
  const r = await fetch(u, { headers: CABECALHO, signal: AbortSignal.timeout(12_000) });
  if (!r.ok || !/(^|\.)mercadolivre\.com\.br$/.test(new URL(r.url).hostname)) return null;
  return lerPagina((await r.text()).slice(0, 2_000_000));
}

export async function baixarFoto(url) {
  if (!url?.startsWith('https://http2.mlstatic.com/')) return null;
  const r = await fetch(url, { headers: CABECALHO, signal: AbortSignal.timeout(12_000), redirect: 'error' });
  if (!r.ok || !/^image\/jpeg/.test(r.headers.get('content-type') ?? '')) return null;
  const b = Buffer.from(await r.arrayBuffer());
  return b.length > 100 && b.length <= 700_000 && b[0] === 0xff && b[1] === 0xd8 ? b : null;
}
