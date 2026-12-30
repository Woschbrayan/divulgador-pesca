import { createHash } from 'node:crypto';

const CONSULTA = `query Ofertas($keyword: String, $limit: Int, $page: Int, $sortType: Int) {
  productOfferV2(keyword: $keyword, limit: $limit, page: $page, sortType: $sortType) {
    nodes { itemId productName offerLink imageUrl priceMin priceMax priceDiscountRate sales ratingStar commissionRate }
  }
}`;

export const assinar = (appId, ts, corpo, segredo) =>
  createHash('sha256').update(`${appId}${ts}${corpo}${segredo}`).digest('hex');

const ERROS = {
  10020: 'A Shopee não aceitou o App ID ou a senha da Open API.',
  10030: 'Limite de consultas da Shopee atingido. A próxima busca tenta de novo.',
  10035: 'A Shopee ainda não liberou a Open API para essa conta. Peça acesso no painel de afiliados.',
};

export async function buscarShopee(cfg, palavra) {
  const corpo = JSON.stringify({ query: CONSULTA, variables: { keyword: palavra, limit: 50, page: 1, sortType: 2 } });
  const ts = Math.floor(Date.now() / 1000);
  const r = await fetch(cfg.url, {
    method: 'POST',
    body: corpo,
    signal: AbortSignal.timeout(20_000),
    headers: {
      'Content-Type': 'application/json',
      Authorization: `SHA256 Credential=${cfg.appId}, Timestamp=${ts}, Signature=${assinar(cfg.appId, ts, corpo, cfg.segredo)}`,
    },
  }).catch(() => {
    throw new Error('A Shopee não respondeu.');
  });
  if (!r.ok) throw new Error(`Shopee respondeu ${r.status}`);
  const j = await r.json();
  const e = j.errors?.[0];
  if (e) {
    const cod = e.extensions?.code ?? /\[(\d+)\]/.exec(e.message)?.[1];
    throw Object.assign(new Error(ERROS[cod] ?? `Shopee: ${String(e.message).slice(0, 160)}`), { parar: cod in ERROS });
  }
  return (j.data?.productOfferV2?.nodes ?? [])
    .map(n => ({
      loja: 'shopee',
      item: String(n.itemId),
      nome: n.productName,
      link: n.offerLink,
      imagem: n.imageUrl || null,
      preco: Number(n.priceMin),
      preco_max: Number(n.priceMax) || null,
      desconto: Number(n.priceDiscountRate) || 0,
      nota: Number(n.ratingStar) || 0,
      vendas: Number(n.sales) || 0,
      comissao: (Number(n.commissionRate) || 0) * 100,
    }))
    .filter(o => o.link && o.nome && o.preco > 0);
}
