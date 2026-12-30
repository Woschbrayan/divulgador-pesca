export const semAcento = s => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
const PESCA =
  /\b(pesca|pescaria|pescador|molinetes?|carretilhas?|iscas?|anzol|anzois|multifilamento|fluorcarbono|chumbada|tucunare|traira|tamba|robalo|jig|garateia)\b/;
const FORA =
  /\b(brinquedo|infantil|festa junina|quebra.?cabeca|adesivo|miniatura|jogo de pescaria|fantasia|usad[oa]|seminov[oa])\b/;

export const ehPesca = nome => {
  const n = semAcento(nome);
  return PESCA.test(n) && !FORA.test(n);
};

export const passaFiltro = (o, f) =>
  ehPesca(o.nome) && o.desconto >= f.desconto && o.nota >= f.nota && o.vendas >= f.vendas && o.comissao >= f.comissao;

// Desconto pesa mais que comissão: o grupo só dura se a oferta for boa para quem compra.
export const pontuar = o => o.desconto * 1.0 + o.comissao * 0.8 + (o.nota - 4) * 15 + Math.log10(o.vendas + 1) * 5;

const formatos = new Map(); // criar um formatador é caro
const local = (ms, op) => {
  const k = JSON.stringify(op ?? {});
  if (!formatos.has(k)) formatos.set(k, new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', ...op }));
  return formatos.get(k).format(ms);
};
export const dia = ms => local(ms, { year: 'numeric', month: '2-digit', day: '2-digit' });
export const hora = ms => Number(local(ms, { hour: '2-digit', hourCycle: 'h23' }));
export const relogio = ms => local(ms, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });

const real = v => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }).replace(/\u00a0/g, ' ');
const limpo = s =>
  s
    .replace(/[*_~`\r\n]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

export const MODELOS = { completa: 'Completa', preco: 'Preço primeiro', simples: 'Sem emoji' };

export function montarTexto(o, menorEmDias, rodape, modelo = 'completa') {
  const em = modelo === 'simples' ? '' : null, // sem emoji
    e = x => em ?? x + ' ';
  const nome = limpo(o.nome),
    titulo = `*${[...nome].length > 110 ? [...nome].slice(0, 107).join('') + '...' : nome}*`,
    chamada = o.chamada ? [limpo(o.chamada)] : [],
    off = o.desconto >= 1 ? ` (${Math.floor(o.desconto + 1e-6)}% OFF)` : '',
    faixa = o.preco_max > o.preco ? 'A partir de' : 'Por',
    antes = o.preco_antes > o.preco ? `~${real(o.preco_antes)}~` : '';
  const l =
    modelo === 'preco'
      ? [
          `🔥 ${o.preco_max > o.preco ? 'A partir de ' : ''}*${real(o.preco)}*${off}`,
          titulo,
          ...chamada,
          '',
          ...(antes ? [`Antes: ${antes}`] : []),
        ]
      : [
          e('🎣') + titulo,
          ...chamada,
          '',
          antes ? `De ${antes} por *${real(o.preco)}*${off}` : `${faixa} *${real(o.preco)}*${off}`,
        ];
  if (menorEmDias) l.push(`${e('📉')}Menor preço que vimos em ${menorEmDias} dias`);
  if (o.cupom) l.push(`${e('🎟️')}Cupom: *${o.cupom.replace(/[`\s]+/g, ' ').trim()}*`);
  if (o.nota)
    l.push(
      `${em === '' ? 'Nota ' : '⭐ '}${o.nota.toFixed(1).replace('.', ',')}${o.vendas ? ` | ${o.vendas.toLocaleString('pt-BR')} vendidos` : ''}`,
    );
  if (l.at(-1) !== '') l.push('');
  l.push(
    `${e('🛒')}${o.loja === 'shopee' ? 'Shopee' : 'Mercado Livre'}: ${o.link}`,
    '',
    ...(rodape ? [rodape, ''] : []),
    `_#publi Link de afiliado: podemos receber comissão. Preço visto às ${relogio(o.vista)}, pode mudar._`,
  );
  return l.join('\n');
}

// Endereço de site no meio do texto. Domínio só todo minúsculo ou todo maiúsculo: "Mar.Br" e "m.Com" são abreviação.
const DOMINIOS =
  'com|net|org|br|me|io|ly|app|shop|site|online|store|link|xyz|info|co|gg|tk|top|club|live|click|dev|example|vip|ee|ai|to|gl|cc';
const ENDERECO = new RegExp(
  `[hH][tT]{2}[pP][sS]?:|[wW]{3}\\.|[\\p{L}\\p{N}-]\\.(?:(?:${DOMINIOS}|${DOMINIOS.toUpperCase()})(?![\\p{L}\\p{N}])|[a-z]{2,6}/\\S)`,
  'u',
);

// Número como a pessoa digita: "R$ 1.234,56", "1234,56", "1.234". Vazio vira null.
export const lerNumero = v => {
  const t = String(v ?? '')
    .replace(/R\$/i, '')
    .trim()
    .replace(/(\d)\s(?=\d{3}(\D|$))/g, '$1');
  return t ? Number(t.replace(/\.(?=\d{3}(\D|$))/g, '').replace(',', '.')) : null;
};

// Oferta colada no painel (Mercado Livre ou Shopee). O link vai intacto: os termos proíbem encurtar ou modificar.
export function validarManual(b) {
  let u;
  try {
    if (/\s/.test(String(b.link || '').trim())) throw 0;
    u = new URL(String(b.link || '').trim());
  } catch {
    throw new Error('Cole o link de afiliado completo.');
  }
  const h = u.hostname.replace(/^www\./, '');
  const shopee = h === 'shope.ee' || /(^|\.)shopee\.com\.br$/.test(h);
  if (u.protocol !== 'https:' || !(shopee || h === 'meli.la' || /(^|\.)mercadolivre\.com(\.br)?$/.test(h)))
    throw new Error('O link precisa ser do Mercado Livre ou da Shopee.');
  if (shopee ? !['s.shopee.com.br', 'shope.ee'].includes(h) : h !== 'meli.la' && !u.pathname.startsWith('/sec/'))
    throw new Error('Esse parece o link comum do produto, sem comissão. Use o link gerado no painel de afiliado.');
  const preco = lerNumero(b.preco),
    antes = lerNumero(b.preco_antes),
    nome = String(b.nome || '').trim();
  if (!nome) throw new Error('Informe o nome do produto.');
  if (!(preco > 0)) throw new Error(preco === null ? 'Informe o preço.' : 'Confira o preço. Exemplo: 1.234,56');
  if (antes !== null && !(antes > preco)) throw new Error('O preço antigo precisa ser maior que o atual.');
  const cupom = String(b.cupom || '').trim(),
    chamada = String(b.chamada || '')
      .trim()
      .slice(0, 120);
  for (const [campo, v] of Object.entries({ nome, cupom, frase: chamada }))
    if (ENDERECO.test(v)) throw new Error(`Tire o endereço de site do campo ${campo}. O único link da mensagem é o de afiliado.`);
  if (cupom.length > 30) throw new Error('O cupom precisa ter até 30 letras.');
  return {
    loja: shopee ? 'shopee' : 'mercadolivre',
    item: u.href,
    nome,
    link: String(b.link).trim(),
    imagem: null,
    preco,
    preco_max: null,
    preco_antes: antes,
    desconto: antes ? (1 - preco / antes) * 100 : 0,
    cupom: cupom || null,
    nota: null,
    vendas: null,
    comissao: null,
    chamada: chamada || null,
  };
}
