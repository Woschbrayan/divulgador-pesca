// Buscador pela API oficial de desenvolvedores: palavra -> categoria -> mais vendidos -> preço no catálogo.
// Não abre páginas do site. A busca comum (/sites/MLB/search) é bloqueada (403) e não é usada.
import { ehPesca } from './ofertas.js';
import { semResposta } from './contaml.js';

const foto = p => {
  const u = String(p.pictures?.[0]?.url || '').replace(/^http:/, 'https:');
  return u.startsWith('https://') ? u : null;
};

export class MercadoLivre {
  // Com a conta do dono conectada, usa a autorização dela. A documentação só garante essa forma;
  // a chave sozinha (client_credentials) fica como tentativa para quem ainda não conectou.
  constructor(cfg, conta) {
    this.cfg = cfg;
    this.conta = conta;
    this.token = null;
    this.vence = 0;
  }

  async autenticar() {
    if (this.conta?.tokens) return this.conta.acesso();
    if (this.token && Date.now() < this.vence) return this.token;
    const r = await fetch(`${this.cfg.url}/oauth/token`, {
      method: 'POST',
      signal: AbortSignal.timeout(20_000),
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
      body: new URLSearchParams({ grant_type: 'client_credentials', client_id: this.cfg.appId, client_secret: this.cfg.segredo }),
    }).catch(semResposta);
    const j = await r.json().catch(() => ({}));
    if (!r.ok || !j.access_token)
      throw Object.assign(new Error(`O Mercado Livre pede uma conta conectada (${r.status}). Conecte em Ajustes.`), {
        parar: true,
      });
    this.token = j.access_token;
    this.vence = Date.now() + ((Number(j.expires_in) || 3600) - 300) * 1000;
    return this.token;
  }

  async ler(caminho, denovo) {
    const token = await this.autenticar();
    const r = await fetch(this.cfg.url + caminho, {
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(20_000),
    }).catch(semResposta);
    if (r.status === 404) return null;
    if (r.status === 401) {
      this.token = null;
      if (this.conta?.tokens) {
        if (denovo)
          throw Object.assign(new Error('O Mercado Livre recusou a conta. Desconecte e conecte de novo em Ajustes.'), {
            parar: true,
          });
        if (this.conta.tokens.acesso === token) await this.conta.renovar(); // outro pedido pode já ter renovado
        return this.ler(caminho, true);
      }
    }
    // recusa é recusa: para a rodada em vez de insistir ou tentar outra rota
    if (r.status === 401 || r.status === 403 || r.status === 429)
      throw Object.assign(
        new Error(`Mercado Livre recusou ${caminho.split('?')[0]} (${r.status}). Confira as permissões do aplicativo.`),
        { parar: true },
      );
    if (!r.ok) throw new Error(`Mercado Livre respondeu ${r.status}`);
    return r.json();
  }

  async melhorOferta(id) {
    return ((await this.ler(`/products/${encodeURIComponent(id)}/items`))?.results ?? [])
      .filter(o => o.price > 0 && (!o.condition || o.condition === 'new'))
      .sort((a, b) => a.price - b.price)[0];
  }

  // Pesquisa livre no catálogo, para a tela Pesquisar.
  async pesquisar(q) {
    const lista = (
      (await this.ler(`/products/search?status=active&site_id=MLB&limit=12&q=${encodeURIComponent(q)}`))?.results ?? []
    ).filter(p => p?.id && p.name);
    const saida = new Array(lista.length);
    let i = 0;
    const lote = async () => {
      while (i < lista.length) {
        const n = i++,
          p = lista[n],
          o = await this.melhorOferta(p.id);
        const antes = o?.original_price > o?.price ? o.original_price : null;
        saida[n] = {
          loja: 'mercadolivre',
          item: p.id,
          nome: p.name,
          link: `https://www.mercadolivre.com.br/p/${p.id}`,
          imagem: foto(p),
          preco: o?.price ?? null,
          preco_antes: antes,
          desconto: antes ? (1 - o.price / antes) * 100 : 0,
        };
      }
    };
    await Promise.all([lote(), lote(), lote()]);
    return saida;
  }

  async buscar(palavras) {
    const categorias = new Set(),
      produtos = new Set(),
      achados = [],
      erros = [];
    let parou = false;
    const tentar = async f => {
      if (parou) return;
      try {
        await f();
      } catch (e) {
        erros.push(e.message);
        if (e.parar && !achados.length) throw e;
        parou ||= !!e.parar; // para, mas guarda o que já achou
      }
    };
    for (const p of palavras)
      await tentar(async () => {
        const [d] = (await this.ler(`/sites/MLB/domain_discovery/search?limit=1&q=${encodeURIComponent(p)}`)) ?? [];
        if (d?.category_id) categorias.add(d.category_id);
      });
    for (const c of categorias)
      await tentar(async () => {
        for (const x of (await this.ler(`/highlights/MLB/category/${c}`))?.content ?? [])
          if (x.type === 'PRODUCT') produtos.add(x.id);
      });
    for (const id of produtos)
      await tentar(async () => {
        const p = await this.ler(`/products/${encodeURIComponent(id)}`);
        if (!p?.name || !ehPesca(`${p.name} ${p.domain_id === 'MLB-FISHING_REELS' ? 'pesca' : ''}`)) return;
        const o = await this.melhorOferta(id);
        if (!o) return;
        const antes = o.original_price > o.price ? o.original_price : null;
        achados.push({
          loja: 'mercadolivre',
          item: id,
          nome: p.name,
          link: `https://www.mercadolivre.com.br/p/${id}`,
          imagem: foto(p),
          preco: o.price,
          preco_max: null,
          preco_antes: antes,
          desconto: antes ? (1 - o.price / antes) * 100 : 0,
          cupom: null,
          nota: null,
          vendas: null,
          comissao: null,
        });
      });
    return { achados, erros };
  }
}
