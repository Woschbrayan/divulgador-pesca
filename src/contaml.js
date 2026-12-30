// Conta do Mercado Livre do próprio dono (OAuth com PKCE). Lê as vendas da conta como VENDEDOR.
// De cada pedido só saem produto, quantidade, valor, data e situação: nada do comprador.
import { randomBytes, createHash } from 'node:crypto';
import { dia } from './ofertas.js';

export const semResposta = () => {
  throw new Error('O Mercado Livre não respondeu. Tente de novo em alguns minutos.');
};

export class ContaML {
  constructor(cfg, estado, agora = Date.now) {
    this.cfg = cfg;
    this.estado = estado;
    this.agora = agora;
    this.renovando = null;
  }
  get pronta() {
    return !!(this.cfg.appId && this.cfg.segredo);
  }
  get tokens() {
    const v = this.estado('ml_conta');
    return v ? JSON.parse(v) : null;
  }

  autorizar() {
    if (!this.pronta) throw new Error('Faltam as chaves do aplicativo do Mercado Livre no servidor.');
    const verificador = randomBytes(48).toString('base64url'),
      marca = randomBytes(24).toString('base64url');
    this.estado('ml_pedido', JSON.stringify({ verificador, marca, vence: this.agora() + 600_000 }));
    return (
      `${this.cfg.auth}/authorization?` +
      new URLSearchParams({
        response_type: 'code',
        client_id: this.cfg.appId,
        redirect_uri: this.cfg.retorno,
        state: marca,
        code_challenge: createHash('sha256').update(verificador).digest('base64url'),
        code_challenge_method: 'S256',
      })
    );
  }

  async trocar(campos) {
    const r = await fetch(`${this.cfg.url}/oauth/token`, {
      method: 'POST',
      signal: AbortSignal.timeout(20_000),
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
      body: new URLSearchParams({ client_id: this.cfg.appId, client_secret: this.cfg.segredo, ...campos }),
    }).catch(semResposta);
    const j = await r.json().catch(() => ({}));
    if (!r.ok || !j.access_token)
      throw Object.assign(new Error(`O Mercado Livre não autorizou a conta (${r.status}).`), {
        negou: r.status === 400 || r.status === 401,
      });
    const t = {
      ...this.tokens,
      acesso: j.access_token,
      renova: j.refresh_token ?? null,
      usuario: j.user_id,
      vence: this.agora() + ((Number(j.expires_in) || 3600) - 300) * 1000,
    };
    // desconectaram (ou conectaram outra) enquanto esta resposta vinha
    if (campos.refresh_token && this.tokens?.renova !== campos.refresh_token) throw new Error('A conta foi desconectada.');
    this.estado('ml_conta', JSON.stringify(t));
    return t;
  }

  async concluir(code, marca) {
    const p = JSON.parse(this.estado('ml_pedido') || 'null');
    // confere antes de gastar o pedido: um link de fora não cancela a conexão em andamento
    if (!p || !code || !marca || p.marca !== marca || p.vence < this.agora())
      throw new Error('Esse pedido de conexão venceu. Comece de novo pelo painel.');
    this.estado('ml_pedido', 'null'); // vale uma vez só
    await this.trocar({ grant_type: 'authorization_code', code, redirect_uri: this.cfg.retorno, code_verifier: p.verificador });
    // já conectou; sem o apelido, a tela só não mostra o nome
    const eu = await this.ler('/users/me').catch(e => console.error('apelido ML:', e.message));
    if (eu) this.estado('ml_conta', JSON.stringify({ ...this.tokens, apelido: eu.nickname, usuario: eu.id }));
  }

  // o Mercado Livre recusou um acesso que parecia válido: tenta renovar
  renovar() {
    this.estado('ml_conta', JSON.stringify({ ...this.tokens, vence: 0 }));
    return this.acesso();
  }

  async acesso() {
    const t = this.tokens;
    if (!t) throw new Error('Conecte sua conta do Mercado Livre.');
    if (t.vence > this.agora()) return t.acesso;
    if (!t.renova) {
      this.sair();
      throw new Error('A conexão venceu. Conecte de novo.');
    }
    // o código de renovação só vale uma vez: pedidos simultâneos esperam o mesmo
    this.renovando ??= this.trocar({ grant_type: 'refresh_token', refresh_token: t.renova })
      .catch(e => {
        if (e.negou && this.tokens?.renova === t.renova) this.sair();
        throw e;
      })
      .finally(() => {
        this.renovando = null;
      });
    return (await this.renovando).acesso;
  }

  async ler(caminho, denovo) {
    const r = await fetch(this.cfg.url + caminho, {
      headers: { Authorization: `Bearer ${await this.acesso()}` },
      signal: AbortSignal.timeout(20_000),
    }).catch(semResposta);
    if (r.status === 401 && !denovo) {
      await this.renovar();
      return this.ler(caminho, true);
    }
    if (!r.ok)
      throw new Error(
        r.status === 403 ? 'O Mercado Livre não liberou esse dado para o aplicativo.' : `O Mercado Livre respondeu ${r.status}.`,
      );
    return r.json();
  }

  async vendas(dias) {
    const { usuario, apelido } = this.tokens ?? {};
    if (!usuario) throw new Error('Conecte sua conta do Mercado Livre.');
    const de = dia(this.agora() - (dias - 1) * 86_400_000),
      lista = [];
    let total = 0;
    for (let offset = 0; offset < 500; offset += 50) {
      const j = await this.ler(
        '/orders/search?' +
          new URLSearchParams({
            seller: usuario,
            'order.date_created.from': `${de}T00:00:00.000-03:00`,
            sort: 'date_desc',
            limit: 50,
            offset,
          }),
      );
      total = j.paging?.total ?? 0;
      for (const o of j.results ?? [])
        lista.push({
          data: Date.parse(o.date_created),
          dia: dia(Date.parse(o.date_created)),
          situacao: o.status,
          valor: Number(o.total_amount) || 0,
          produto:
            o.order_items
              ?.map(i => i.item?.title)
              .filter(Boolean)
              .join(', ') || 'Produto',
          quantidade: o.order_items?.reduce((s, i) => s + (i.quantity || 0), 0) || 0,
        });
      if (offset + 50 >= total || !j.results?.length) break;
    }
    const pagas = lista.filter(v => v.situacao === 'paid');
    return {
      apelido,
      total,
      lidas: lista.length,
      pagas: pagas.length,
      valor: pagas.reduce((s, v) => s + v.valor, 0),
      lista: lista.slice(0, 100),
    };
  }
  sair() {
    this.estado('ml_conta', 'null');
  }
}
