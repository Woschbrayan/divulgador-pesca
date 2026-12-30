import { buscarShopee } from './shopee.js';
import { MercadoLivre } from './mercadolivre.js';
import { mkdirSync, readdirSync, rmSync, existsSync, chmodSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { enviarGrupo, statusNumero } from './wosch.js';
import { ContaML } from './contaml.js';
import {
  passaFiltro,
  pontuar,
  montarTexto,
  MODELOS,
  dia,
  hora,
  relogio,
  ehPesca,
  validarManual,
  lerNumero,
  semAcento,
} from './ofertas.js';

const DIA = 86_400_000;

const CAIDO = ['logged_out', 'disconnected', 'ausente', 'qr', 'pairing']; // situações em que o número não envia

export class Agente {
  constructor(cfg, db, relogio = Date.now) {
    this.db = db;
    this.agora = relogio;
    this.ocupado = false;
    this.buscando = false;
    this.cfg = { ...cfg, ...this.ajustesSalvos() };
    this.conta = new ContaML(cfg.ml, (k, v) => this.estado(k, v), relogio);
    this.ml = new MercadoLivre(cfg.ml, this.conta);
    this.vistos = new Map();
    this.ler = null; // leitura do link de afiliado; quem liga é o index.js, para os testes não irem à internet
    this.falhou = new Map();
  }

  // O que se ajusta pelo painel vale por cima do .env.
  ajustesSalvos() {
    try {
      return JSON.parse(this.estado('ajustes') || '{}');
    } catch {
      return {};
    }
  }
  get ajustes() {
    const { palavras, intervaloMin, maxPorDia, horaInicio, horaFim, rodape = '' } = this.cfg;
    return { palavras, intervaloMin, maxPorDia, horaInicio, horaFim, rodape };
  }
  ajustar(b) {
    const n = (v, min, max, nome) => {
      const x = Number(v);
      if (!Number.isInteger(x) || x < min || x > max) throw new Error(`${nome}: use um número de ${min} a ${max}.`);
      return x;
    };
    const palavras = [
      ...new Set(
        (Array.isArray(b.palavras) ? b.palavras : String(b.palavras || '').split(/[,\n]/))
          .map(p => String(p).trim())
          .filter(Boolean),
      ),
    ];
    if (!palavras.length || palavras.length > 20 || palavras.some(p => p.length > 60))
      throw new Error('Use de 1 a 20 buscas curtas.');
    const a = {
      palavras,
      intervaloMin: n(b.intervaloMin, 10, 720, 'Intervalo'),
      maxPorDia: n(b.maxPorDia, 1, 30, 'Ofertas por dia'),
      horaInicio: n(b.horaInicio, 0, 23, 'Início'),
      horaFim: n(b.horaFim, 1, 24, 'Fim'),
      rodape: String(b.rodape ?? this.cfg.rodape ?? '')
        .replace(/\s+/g, ' ')
        .trim(),
    };
    if (a.rodape.length > 160) throw new Error('A linha final precisa ter até 160 letras.');
    if (a.horaFim <= a.horaInicio) throw new Error('O horário final precisa ser depois do inicial.');
    this.estado('ajustes', JSON.stringify(a));
    Object.assign(this.cfg, a);
  }

  // Simulação é o padrão. Só vira envio real quando a pessoa liga no painel (ou no .env).
  get simulacao() {
    const m = this.estado('modo');
    return m ? m !== 'real' : this.cfg.simulacao;
  }
  get destino() {
    const v = JSON.parse(this.estado('destino') || 'null');
    return (
      v ||
      (this.cfg.wosch.grupo
        ? { instancia: this.cfg.wosch.instancia, grupo: this.cfg.wosch.grupo, nome: 'Grupo do arquivo de configuração' }
        : null)
    );
  }
  get wosch() {
    const d = this.destino;
    return { ...this.cfg.wosch, instancia: d?.instancia ?? '', grupo: d?.grupo ?? '' };
  }
  mudarModo(real) {
    if (real && !this.cfg.wosch.chave) throw new Error('Falta a chave da Wosch WA no servidor.');
    if (real && !this.destino) throw new Error('Escolha antes o número e o grupo que vão receber as ofertas.');
    // o que só foi simulado nunca chegou ao grupo: ao ligar, volta para a fila
    if (real && this.simulacao)
      this.db
        .prepare(
          `UPDATE ofertas SET status='na_fila', enviada=NULL, texto=NULL, retorno=NULL, agenda=0, segura=0
           WHERE id IN (SELECT max(id) FROM ofertas WHERE status='simulada' AND comissao IS NULL AND enviada>? GROUP BY loja, item)
           AND NOT EXISTS (SELECT 1 FROM ofertas x WHERE x.loja=ofertas.loja AND x.item=ofertas.item AND x.status='na_fila')`,
        )
        .run(this.agora() - DIA);
    this.estado('modo', real ? 'real' : 'simulacao');
  }

  // ---- preço e foto direto do link ----
  confere(o) {
    return !!this.ler && o.loja === 'mercadolivre' && o.comissao == null;
  }
  // Lê o link e acerta preço, foto e hora da conferência. Devolve false se não conseguiu ler.
  async reconferir(o) {
    let p = null;
    try {
      p = await this.ler.lerLink(o.link);
    } catch {
      // site fora do ar: tenta de novo depois
    }
    const palavras = s => new Set(semAcento(s).match(/[a-z\d]{3,}/g) ?? []),
      dela = palavras(o.nome),
      iguais = p ? [...palavras(p.nome)].filter(x => dela.has(x)).length : 0;
    // o nome precisa bater: preço de outro produto nunca entra na mensagem
    if (!p || !(p.preco > 0) || iguais < Math.min(2, dela.size)) {
      this.falhou.set(o.id, this.agora());
      return false;
    }
    this.falhou.delete(o.id);
    const atual = this.db.prepare("SELECT * FROM ofertas WHERE id=? AND status='na_fila'").get(o.id);
    if (!atual) return true; // saiu da fila enquanto a página carregava
    const antes = atual.preco_antes > p.preco ? atual.preco_antes : null;
    if (p.preco > atual.preco * 1.1 && !(antes && p.preco <= antes * 0.9)) {
      this.db
        .prepare(
          "UPDATE ofertas SET status='expirada', vista=?, preco=?, preco_antes=NULL, desconto=0, retorno='o preço subiu' WHERE id=?",
        )
        .run(this.agora(), p.preco, o.id);
      return true;
    }
    this.db
      .prepare('UPDATE ofertas SET preco=?, preco_antes=?, desconto=?, vista=?, auto=1 WHERE id=?')
      .run(p.preco, antes, antes ? (1 - p.preco / antes) * 100 : 0, this.agora(), o.id);
    this.anotarPreco({ ...atual, preco: p.preco });
    if (p.foto && !this.db.prepare('SELECT 1 FROM fotos WHERE loja=? AND item=?').get(o.loja, o.item)) {
      const f = await this.ler.baixarFoto(p.foto).catch(() => null);
      if (f) this.guardarFoto(o, f);
    }
    return true;
  }
  // De minuto em minuto: completa as novas e renova as que estão ficando velhas. Poucas por vez, para não pesar no site.
  async cuidar() {
    if (!this.ler || this.cuidando) return;
    this.cuidando = true;
    try {
      const t = this.agora(),
        lista = this.db
          .prepare(
            "SELECT * FROM ofertas WHERE status='na_fila' AND comissao IS NULL AND loja='mercadolivre' AND (auto=0 OR vista<?) AND (segura<=? OR agenda>0) ORDER BY auto, vista",
          )
          .all(t - 3 * 3_600_000, t)
          .filter(o => !(this.falhou.get(o.id) > t - 15 * 60_000))
          .slice(0, 5);
      for (const o of lista) {
        if (this.parado) return;
        await this.reconferir(o);
      }
    } finally {
      this.cuidando = false;
    }
  }

  estado(k, v) {
    if (v === undefined) return this.db.prepare('SELECT valor FROM estado WHERE chave=?').get(k)?.valor;
    this.db.prepare('INSERT INTO estado VALUES (?,?) ON CONFLICT(chave) DO UPDATE SET valor=excluded.valor').run(k, String(v));
  }
  get pausado() {
    return this.estado('pausado') === '1';
  }
  pausar(sim, motivo = '') {
    this.estado('pausado', sim ? 1 : 0);
    this.estado('pausa_motivo', sim ? motivo : '');
    if (!sim) {
      this.estado('falhas', 0);
      this.estado('tenta_em', 0);
    }
  }
  get feitas() {
    return this.simulacao ? "('simulada','enviada','verificar','enviando')" : "('enviada','verificar','enviando')";
  }

  // errado: preço digitado antes e corrigido agora; sai do histórico
  anotarPreco(o, errado = null) {
    this.db
      .prepare(
        `INSERT INTO precos VALUES (?,?,?,?) ON CONFLICT DO UPDATE SET preco=CASE WHEN preco=? THEN excluded.preco ELSE min(preco, excluded.preco) END`,
      )
      .run(o.loja, o.item, dia(this.agora()), o.preco, errado);
  }

  // Outra oferta do mesmo produto que já saiu no prazo, por preço parecido, ou que já está na fila.
  repetida(o) {
    return !!this.db
      .prepare(
        `SELECT 1 FROM ofertas WHERE loja=? AND item=? AND id<>? AND (status='na_fila' OR status IN ${this.feitas} AND enviada>? AND ?>preco*0.9)`,
      )
      .get(o.loja, o.item, o.id, this.agora() - this.cfg.naoRepetirDias * DIA, o.preco);
  }

  texto(o, modelo = this.modelo) {
    return montarTexto(o, this.menorEmDias(o), this.cfg.rodape, modelo);
  }
  get modelo() {
    return this.estado('modelo') || 'completa';
  }
  escolherModelo(m) {
    if (!Object.hasOwn(MODELOS, m)) throw new Error('Escolha um dos modelos da lista.');
    this.estado('modelo', m);
  }
  // Cada modelo com uma oferta da fila, ou um exemplo se ela estiver vazia.
  modelos() {
    const o = this.db.prepare("SELECT * FROM ofertas WHERE status='na_fila' ORDER BY pontos DESC, id LIMIT 1").get() ?? {
      loja: 'mercadolivre',
      item: 'exemplo',
      nome: 'Vara Telescópica 2,10 m',
      link: 'https://meli.la/exemplo',
      preco: 79.9,
      preco_antes: 119.9,
      desconto: 33.4,
      cupom: 'PESCA10',
      vista: this.agora(),
    };
    return Object.entries(MODELOS).map(([id, nome]) => ({ id, nome, texto: this.texto(o, id), usado: id === this.modelo }));
  }

  menorEmDias(o) {
    const h = this.db.prepare('SELECT min(dia) ini, min(preco) menor FROM precos WHERE loja=? AND item=?').get(o.loja, o.item);
    if (!h?.ini) return 0;
    const dias = Math.round((Date.parse(dia(this.agora())) - Date.parse(h.ini)) / DIA);
    return dias >= 7 && o.preco <= h.menor ? dias : 0;
  }

  // Devolve true se entrou (ou foi atualizada) na fila.
  guardar(o, repetir = false) {
    const t = this.agora();
    this.anotarPreco(o);
    const fila = this.db.prepare(`SELECT id FROM ofertas WHERE loja=? AND item=? AND status='na_fila'`).get(o.loja, o.item);
    const pontos = o.comissao != null ? pontuar(o) : 1000; // colada à mão tem prioridade
    const campos = [
      o.nome,
      o.link,
      o.imagem,
      o.preco,
      o.preco_max,
      o.preco_antes ?? null,
      o.desconto,
      o.cupom ?? null,
      o.nota,
      o.vendas,
      o.comissao,
      pontos,
      o.chamada ?? null,
      t,
    ];
    if (fila) {
      this.db
        .prepare(
          `UPDATE ofertas SET nome=?,link=?,imagem=?,preco=?,preco_max=?,preco_antes=?,desconto=?,cupom=?,nota=?,vendas=?,comissao=?,pontos=max(?, CASE WHEN pontos>1000 THEN pontos ELSE 0 END),chamada=?,vista=? WHERE id=?`,
        )
        .run(...campos, fila.id);
      return true;
    }
    const ult = this.db
      .prepare(
        `SELECT preco FROM ofertas WHERE loja=? AND item=? AND (status IN ${this.feitas} AND enviada>? OR ? AND (status='descartada' AND vista>? OR status='falhou' AND enviada>?)) ORDER BY id DESC LIMIT 1`,
      )
      // descarte e falha só seguram as ofertas que o agente acha sozinho
      .get(
        o.loja,
        o.item,
        t - this.cfg.naoRepetirDias * DIA,
        o.comissao != null ? 1 : 0,
        t - this.cfg.naoRepetirDias * DIA,
        t - DIA,
      );
    if (ult && !repetir && o.preco > ult.preco * 0.9) return false; // só repete antes do prazo se caiu 10% ou mais
    this.db
      .prepare(
        `INSERT INTO ofertas (nome,link,imagem,preco,preco_max,preco_antes,desconto,cupom,nota,vendas,comissao,pontos,chamada,vista,loja,item,criada) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      )
      .run(...campos, o.loja, o.item, t);
    return true;
  }

  async buscar() {
    if (!this.cfg.shopee.appId || !this.cfg.shopee.segredo) {
      this.estado('busca', 'busca automática desligada (sem Open API); use a colagem');
      return 0;
    }
    let vistas = 0,
      boas = 0;
    const erros = [];
    for (const p of this.cfg.palavras) {
      try {
        for (const o of await buscarShopee(this.cfg.shopee, p)) {
          vistas++;
          if (passaFiltro(o, this.cfg.filtro)) {
            if (this.guardar(o)) boas++;
            continue;
          }
          if (ehPesca(o.nome)) this.anotarPreco(o);
          // deixou de ser boa oferta: sai da fila
          this.db
            .prepare(`UPDATE ofertas SET status='expirada' WHERE loja=? AND item=? AND status='na_fila'`)
            .run(o.loja, o.item);
        }
      } catch (e) {
        erros.push(e.parar ? e.message : `${p}: ${e.message}`);
        if (e.parar) break; // vale para todas as palavras
      }
    }
    this.estado('busca', `${vistas} produtos vistos, ${boas} na fila${erros.length ? `. Erros: ${erros.join('; ')}` : ''}`);
    this.estado('busca_em', this.agora());
    return boas;
  }

  // Sugestões do Mercado Livre: ficam esperando a pessoa colar o link de afiliado.
  sugerir(o) {
    const t = this.agora();
    // queda contra o preço mediano que nós mesmos anotamos em outros dias
    const h = this.db
      .prepare('SELECT preco FROM precos WHERE loja=? AND item=? AND dia<>? ORDER BY preco')
      .all(o.loja, o.item, dia(t))
      .map(x => x.preco);
    const queda = h.length >= 5 ? Math.max(0, (1 - o.preco / h[h.length >> 1]) * 100) : 0;
    this.anotarPreco(o);
    const pontos = Math.max(o.desconto, queda);
    const ja = this.db
      .prepare(
        `SELECT id, status, preco FROM ofertas WHERE loja=? AND item=? AND (status IN ('sugestao','na_fila','enviando') OR vista>?) ORDER BY id DESC LIMIT 1`,
      )
      .get(o.loja, o.item, t - this.cfg.naoRepetirDias * DIA);
    if (ja?.status === 'sugestao') {
      this.db
        .prepare('UPDATE ofertas SET nome=?,imagem=?,preco=?,preco_antes=?,desconto=?,pontos=?,vista=? WHERE id=?')
        .run(o.nome, o.imagem, o.preco, o.preco_antes, o.desconto, pontos, t, ja.id);
      return true;
    } else if (!ja || (!['na_fila', 'enviando'].includes(ja.status) && (ja.status === 'expirada' || o.preco <= ja.preco * 0.9))) {
      this.db
        .prepare(
          `INSERT INTO ofertas (loja,item,nome,link,imagem,preco,preco_antes,desconto,pontos,status,criada,vista) VALUES (?,?,?,?,?,?,?,?,?,'sugestao',?,?)`,
        )
        .run(o.loja, o.item, o.nome, o.link, o.imagem, o.preco, o.preco_antes, o.desconto, pontos, t, t);
      return true;
    }
    return false;
  }

  async pesquisar(q) {
    if (!this.cfg.ml.appId || !this.cfg.ml.segredo)
      throw new Error('A pesquisa liga quando as chaves do aplicativo do Mercado Livre entrarem no servidor.');
    const achados = await this.ml.pesquisar(q);
    this.vistos = new Map(achados.map(o => [o.item, o]));
    return achados.map(o => {
      if (o.preco) this.anotarPreco(o);
      return { ...o, menor: this.db.prepare('SELECT min(preco) m FROM precos WHERE loja=? AND item=?').get(o.loja, o.item).m };
    });
  }
  separar(item) {
    const o = this.vistos.get(item);
    if (!o?.preco) throw new Error('Pesquise de novo antes de separar esse produto.');
    if (!this.sugerir(o)) throw new Error('Esse produto já está na fila ou passou por aqui há pouco tempo.');
  }

  // Os dados da API ficam só no painel. A mensagem do grupo nasce do que a pessoa trouxe do painel de afiliado.
  aprovar(id, b) {
    const o = this.db.prepare(`SELECT id FROM ofertas WHERE id=? AND status='sugestao'`).get(id);
    if (!o) throw new Error('Essa sugestão não está mais disponível.');
    const v = validarManual(b);
    if (v.loja !== 'mercadolivre') throw new Error('Use o link do Mercado Livre deste produto.');
    if (!this.guardar(v)) throw new Error('Essa oferta já foi enviada há pouco tempo por preço parecido.');
    this.db.prepare(`UPDATE ofertas SET status='aproveitada' WHERE id=?`).run(id);
    return v;
  }

  // Foto que a pessoa escolheu. Fica presa ao link, então volta junto se a oferta voltar.
  foto(o) {
    const f = this.db.prepare('SELECT jpeg FROM fotos WHERE loja=? AND item=?').get(o.loja, o.item)?.jpeg;
    return f?.length ? Buffer.from(f) : null;
  }
  lerFoto(v) {
    // '' = não mexe, 'remover' = tira
    if (!v || v === 'remover') return v || '';
    const b = Buffer.from(String(v).replace(/^data:image\/jpeg;base64,/, ''), 'base64');
    if (b.length < 100 || b.length > 700_000 || b[0] !== 0xff || b[1] !== 0xd8 || b[2] !== 0xff)
      throw new Error('Não consegui ler essa foto. Tente outra imagem.');
    return b;
  }
  guardarFoto(o, f) {
    // foto tirada pela pessoa fica marcada como vazia, senão a automática voltaria
    if (f === 'remover') f = Buffer.alloc(0);
    if (f)
      this.db
        .prepare('INSERT INTO fotos VALUES (?,?,?,?) ON CONFLICT DO UPDATE SET jpeg=excluded.jpeg, criada=excluded.criada')
        .run(o.loja, o.item, f, this.agora());
  }

  // Corrige uma oferta da fila ou devolve para ela uma que venceu, com o preço conferido agora.
  editar(id, b) {
    const o = this.db
      .prepare("SELECT * FROM ofertas WHERE id=? AND status IN ('na_fila','expirada') AND comissao IS NULL")
      .get(id);
    if (!o || !this.renovavel(o)) throw new Error('Essa oferta não pode mais ser editada.');
    const v = validarManual({ ...b, link: o.link });
    if (o.status === 'expirada' && this.repetida({ ...v, id }))
      throw new Error('Essa oferta já está na fila ou saiu há pouco tempo. Para repetir, use Divulgar de novo no Histórico.');
    this.anotarPreco(v, dia(o.vista) === dia(this.agora()) ? o.preco : null);
    this.db
      .prepare(
        "UPDATE ofertas SET nome=?,preco=?,preco_antes=?,desconto=?,cupom=?,chamada=?,vista=?,status='na_fila',segura=iif(status='expirada',0,segura),agenda=iif(status='expirada',0,agenda) WHERE id=?",
      )
      .run(v.nome, v.preco, v.preco_antes, v.desconto, v.cupom, v.chamada, this.agora(), id);
    return o;
  }
  // Sugestão vencida não volta por aqui: o link dela é o comum, sem comissão.
  renovavel(o) {
    try {
      validarManual(o);
      return true;
    } catch {
      return false;
    }
  }
  priorizar(id) {
    const r = this.db
      .prepare(
        "UPDATE ofertas SET agenda=0, segura=0, pontos=(SELECT max(1000, max(pontos))+1 FROM ofertas WHERE status='na_fila') WHERE id=? AND status='na_fila'",
      )
      .run(id);
    if (!r.changes) throw new Error('Essa oferta não está mais na fila.');
  }
  validade(o) {
    if (o.auto && this.ler) return o.vista + 3 * DIA; // o preço se renova sozinho enquanto ela espera
    return o.vista + (o.comissao != null ? this.cfg.buscaMin * 2 * 60_000 : 6 * 3_600_000);
  }

  async buscarML() {
    if (!this.cfg.ml.appId || !this.cfg.ml.segredo) {
      this.estado('ml', 'busca desligada, faltam as chaves do aplicativo');
      return;
    }
    try {
      const { achados, erros } = await this.ml.buscar(this.cfg.palavras);
      achados.forEach(o => this.sugerir(o));
      this.estado('ml', `${achados.length} produtos conferidos${erros.length ? `, ${erros.length} com erro (${erros[0]})` : ''}`);
    } catch (e) {
      this.estado('ml', e.message);
    }
  }

  // Por que não envia agora? null = pode enviar.
  // Com "agora", ignora pausa, horário e intervalo. O limite do dia continua valendo.
  impedimento(agora) {
    const t = this.agora(),
      h = hora(t),
      c = this.cfg;
    if (this.pausado && !agora) return 'pausado';
    if (!this.simulacao && !this.destino) return 'falta escolher o grupo';
    if (!agora && (h < c.horaInicio || h >= c.horaFim)) return `fora do horário (${c.horaInicio}h às ${c.horaFim}h)`;
    const env = this.db
      .prepare(`SELECT enviada FROM ofertas WHERE status IN ${this.feitas} AND enviada>? ORDER BY enviada DESC`)
      .all(t - 2 * DIA);
    if (env.filter(x => dia(x.enviada) === dia(t)).length >= c.maxPorDia) return `limite de ${c.maxPorDia} por dia atingido`;
    if (!agora && env[0] && t - env[0].enviada < c.intervaloMin * 60_000) return `aguardando intervalo de ${c.intervaloMin} min`;
    if (!agora && !this.simulacao && CAIDO.includes(this.estado('numero'))) return 'número desconectado';
    if (!agora && !this.simulacao && this.estado('numero') === 'fora') return 'a Wosch WA está fora do ar';
    if (!agora && !this.simulacao && Number(this.estado('tenta_em')) > t)
      return `o último envio não saiu, nova tentativa às ${relogio(Number(this.estado('tenta_em')))}`;
    return null;
  }

  async enviarProxima(id) {
    if (this.parado) return null;
    if (this.ocupado) {
      if (id) throw new Error('Outra oferta está saindo agora. Espere um instante.');
      return null;
    }
    this.ocupado = true;
    try {
      const t = this.agora();
      // preço velho não vai para o grupo: 6h para as coladas, 2 buscas para a Shopee
      this.db
        .prepare(
          `UPDATE ofertas SET status='expirada' WHERE status IN ('na_fila','sugestao') AND segura<=? AND vista < CASE WHEN comissao IS NOT NULL THEN ? WHEN auto AND ? THEN ? ELSE ? END`,
        )
        .run(t, t - this.cfg.buscaMin * 2 * 60_000, this.ler ? 1 : 0, t - DIA, t - 6 * 3_600_000);
      const nao = this.impedimento(!!id);
      if (nao) {
        if (id) throw new Error(`Não saiu: ${nao}.`);
        return null;
      }
      // Tem hora marcada chegando: ficam reservados o intervalo antes dela e a vaga dela no limite do dia.
      // Se já há uma marcada na hora de sair, ela sai e a seguinte espera.
      if (
        !id &&
        !this.db.prepare("SELECT 1 FROM ofertas WHERE status='na_fila' AND agenda>0 AND agenda<=? AND segura<=?").get(t, t)
      ) {
        const marcadas = this.marcadas(t);
        if (marcadas[0] < t + this.cfg.intervaloMin * 60_000) return null;
        const hoje = marcadas.filter(a => dia(a) === dia(t)).length;
        if (hoje && this.cfg.maxPorDia - this.feitasEm(dia(t)) <= hoje) return null;
      }
      let o = id
        ? this.db.prepare(`SELECT * FROM ofertas WHERE id=? AND status='na_fila'`).get(id)
        : this.db
            .prepare(
              `SELECT * FROM ofertas WHERE status='na_fila' AND segura<=? ORDER BY agenda=0, agenda, pontos DESC, id LIMIT 1`,
            )
            .get(t);
      if (!o) {
        if (id) throw new Error('Essa oferta venceu ou já saiu da fila.');
        return null;
      }
      // última conferência: a mensagem sai com o preço de agora
      if (this.confere(o) && (!o.auto || o.vista < t - 20 * 60_000)) {
        const leu = await this.reconferir(o);
        o = this.db.prepare("SELECT * FROM ofertas WHERE id=? AND status='na_fila'").get(o.id);
        if (!o) {
          if (id) throw new Error('O preço dessa oferta subiu, então ela não saiu. Confira em Venceram sem sair.');
          return null;
        }
        if (!leu && o.vista < t - 6 * 3_600_000) {
          this.db.prepare("UPDATE ofertas SET status='expirada', retorno='não consegui conferir o preço' WHERE id=?").run(o.id);
          if (id) throw new Error('Não consegui conferir o preço agora, então ela não saiu. Confira em Venceram sem sair.');
          return null;
        }
      }
      const texto = this.texto(o);
      const grava = (s, ret) =>
        this.db
          .prepare('UPDATE ofertas SET status=?, enviada=?, texto=?, retorno=? WHERE id=?')
          .run(s, ['na_fila', 'expirada'].includes(s) ? null : t, texto, ret, o.id);
      if (this.simulacao) {
        grava('simulada', 'simulação: nada foi enviado');
        return 'simulada';
      }
      grava('enviando', null);
      const r = await enviarGrupo(this.wosch, texto, this.foto(o) ?? o.imagem);
      // voltou sem sair: se colaram a mesma de novo nesse meio-tempo, vale a mais nova
      const outra = this.db.prepare("SELECT 1 FROM ofertas WHERE loja=? AND item=? AND status='na_fila'").get(o.loja, o.item);
      grava(r.status !== 'desconectada' ? r.status : outra ? 'expirada' : 'na_fila', r.retorno);
      this.estado('envio', `${r.status}: ${r.retorno}`);
      this.depoisDoEnvio(r);
      return r.status;
    } finally {
      this.ocupado = false;
    }
  }

  // Falha não pode queimar a fila: espera antes de tentar outra e para depois de 3 seguidas.
  depoisDoEnvio({ status, retorno }) {
    const t = this.agora();
    if (status === 'enviada') {
      this.estado('falhas', 0);
      this.estado('tenta_em', 0);
      return;
    }
    if (status === 'desconectada') {
      this.estado('tenta_em', t + 5 * 60_000);
      return;
    }
    if (!['falhou', 'verificar'].includes(status)) return;
    const n = Number(this.estado('falhas') || 0) + 1;
    this.estado('falhas', n);
    this.estado('tenta_em', t + this.cfg.intervaloMin * 60_000);
    if (n >= 3) this.pausar(true, `3 envios seguidos sem confirmação (${retorno}). Confira se o número ainda está no grupo.`);
  }

  // A pessoa olhou o grupo e diz se a mensagem saiu. Se não saiu, volta para a fila.
  resolver(id, saiu) {
    const o = this.db.prepare("SELECT * FROM ofertas WHERE id=? AND status IN ('verificar','falhou')").get(id),
      t = this.agora();
    if (!o) throw new Error('Essa oferta já foi resolvida.');
    if (saiu) {
      this.db.prepare("UPDATE ofertas SET status='enviada', retorno='confirmada por você' WHERE id=?").run(id);
      this.estado('falhas', 0); // saiu: não era falha
      this.estado('tenta_em', 0);
      return 'enviada';
    }
    if (this.db.prepare("SELECT 1 FROM ofertas WHERE loja=? AND item=? AND status='na_fila'").get(o.loja, o.item))
      throw new Error('Essa oferta já está na fila.');
    const s = this.validade(o) > t ? 'na_fila' : 'expirada';
    this.db.prepare('UPDATE ofertas SET status=?, enviada=NULL, texto=NULL, retorno=NULL WHERE id=?').run(s, id);
    return s === 'expirada' && o.comissao != null ? 'proxima_busca' : s;
  }

  // Copiada: segura 15 min para não sair sozinha enquanto a pessoa cola no grupo.
  segurar(id, sim) {
    if (
      !this.db
        .prepare("UPDATE ofertas SET segura=max(agenda,?) WHERE id=? AND status='na_fila'")
        .run(sim ? this.agora() + 15 * 60_000 : 0, id).changes
    )
      throw new Error('Essa oferta não está mais na fila.');
  }

  noHorario(t) {
    return hora(t) >= this.cfg.horaInicio && hora(t) < this.cfg.horaFim;
  }
  // Se o horário de envio mudou depois, a marcada que ficou de fora não guarda vaga.
  marcadas(t, menos = 0) {
    return this.db
      .prepare("SELECT agenda FROM ofertas WHERE status='na_fila' AND agenda>? AND segura<=agenda AND id<>? ORDER BY agenda")
      .all(t, menos)
      .map(x => x.agenda)
      .filter(a => this.noHorario(a));
  }
  feitasEm(d) {
    return this.db
      .prepare(`SELECT enviada FROM ofertas WHERE status IN ${this.feitas} AND enviada>?`)
      .all(this.agora() - 2 * DIA)
      .filter(x => dia(x.enviada) === d).length;
  }

  // Hora marcada pela pessoa. quando=0 desmarca.
  agendar(id, quando) {
    const o = this.db.prepare("SELECT * FROM ofertas WHERE id=? AND status='na_fila'").get(id),
      c = this.cfg;
    if (!o) throw new Error('Essa oferta não está mais na fila.');
    if (quando !== 0) {
      if (!Number.isSafeInteger(quando) || quando <= this.agora()) throw new Error('Escolha uma hora que ainda não passou.');
      if (quando >= this.validade(o))
        throw new Error(`O preço dela vale até ${relogio(this.validade(o))}. Escolha uma hora antes disso.`);
      if (hora(quando) < c.horaInicio || hora(quando) >= c.horaFim)
        throw new Error(`Os envios saem das ${c.horaInicio}h às ${c.horaFim}h. Mude isso em Ajustes ou escolha outra hora.`);
      const outras = this.marcadas(this.agora(), id),
        perto = outras.find(a => Math.abs(a - quando) < c.intervaloMin * 60_000);
      if (perto)
        throw new Error(`Já tem uma marcada para ${relogio(perto)}. Deixe pelo menos ${c.intervaloMin} min entre as duas.`);
      if (outras.filter(a => dia(a) === dia(quando)).length + this.feitasEm(dia(quando)) >= c.maxPorDia)
        throw new Error(`O limite de ${c.maxPorDia} por dia já está todo ocupado nesse dia.`);
    }
    this.db.prepare('UPDATE ofertas SET agenda=?, segura=? WHERE id=?').run(quando || 0, quando || 0, id);
  }

  // A pessoa copiou a mensagem e colou no grupo por conta própria.
  marcarEnviada(id) {
    // pode ter vencido enquanto a pessoa colava no grupo
    const o = this.db.prepare("SELECT * FROM ofertas WHERE id=? AND status IN ('na_fila','expirada')").get(id);
    if (!o) throw new Error('Essa oferta não está mais na fila.');
    this.db
      .prepare("UPDATE ofertas SET status='enviada', enviada=?, texto=?, retorno='enviada à mão por você' WHERE id=?")
      .run(this.agora(), this.texto(o), id);
    this.db.prepare("UPDATE ofertas SET status='expirada' WHERE loja=? AND item=? AND status='na_fila'").run(o.loja, o.item);
  }

  // Quando cada oferta da fila deve sair, se nada mudar. null = sem previsão.
  // Segue a mesma escolha do envio: em cada vaga sai a primeira que não está segurada.
  previsao(fila) {
    const c = this.cfg,
      t = this.agora(),
      sai = fila.map(() => null);
    if (this.pausado || (!this.simulacao && (!this.destino || [...CAIDO, 'fora'].includes(this.estado('numero'))))) return sai;
    const env = this.db
      .prepare(`SELECT enviada FROM ofertas WHERE status IN ${this.feitas} AND enviada>? ORDER BY enviada DESC`)
      .all(t - 2 * DIA)
      .map(x => x.enviada);
    const usados = new Map();
    for (const e of env) usados.set(dia(e), (usados.get(dia(e)) || 0) + 1);
    let q = Math.max(t, env[0] ? env[0] + c.intervaloMin * 60_000 : 0, this.simulacao ? 0 : Number(this.estado('tenta_em')) || 0);
    const falta = new Set(fila.keys());
    while (falta.size) {
      const pode = [...falta].filter(i => !(fila[i].segura > q)),
        marcadas = [...falta].map(i => fila[i]).filter(o => o.agenda > q && !(o.segura > o.agenda) && this.noHorario(o.agenda)),
        devida = pode.filter(i => fila[i].agenda).sort((a, b) => fila[a].agenda - fila[b].agenda)[0],
        livre = devida ?? pode[0];
      if (devida === undefined && marcadas.length) {
        const marcada = Math.min(...marcadas.map(o => o.agenda)),
          nesteDia = marcadas.filter(o => dia(o.agenda) === dia(q)).length;
        if (marcada < q + c.intervaloMin * 60_000 || (nesteDia && c.maxPorDia - (usados.get(dia(q)) || 0) <= nesteDia)) {
          q = marcada;
          continue;
        }
      }
      if (livre === undefined) {
        q = Math.min(...[...falta].map(i => fila[i].segura));
        continue;
      }
      if (fila[livre].comissao == null && this.validade(fila[livre]) < q) {
        sai[livre] = q; // vence antes: não ocupa a vaga, e a tela avisa
        falta.delete(livre);
        continue;
      }
      const cheio = (usados.get(dia(q)) || 0) >= c.maxPorDia,
        h = hora(q);
      if (cheio || h < c.horaInicio || h >= c.horaFim) {
        // vai para a próxima hora cheia (o Brasil não tem mais horário de verão)
        q = (Math.floor(q / 3_600_000) + 1) * 3_600_000;
        if (q > t + 30 * DIA) break;
        continue;
      }
      sai[livre] = q;
      falta.delete(livre);
      usados.set(dia(q), (usados.get(dia(q)) || 0) + 1);
      q += c.intervaloMin * 60_000;
    }
    return sai;
  }

  // Números de um período para os gráficos do painel.
  relatorio(dias) {
    const t = this.agora(),
      de = t - (dias - 1) * DIA,
      desde = dia(de);
    const envios = this.db
      .prepare("SELECT status, enviada FROM ofertas WHERE status IN ('enviada','simulada','verificar','falhou') AND enviada>?")
      .all(de - DIA)
      .map(o => ({ status: o.status, dia: dia(o.enviada) }))
      .filter(o => o.dia >= desde);
    const no = new Map(); // conta uma vez só: com meses de uso, filtrar a cada dia travava o painel
    for (const o of envios) no.set(o.status + o.dia, (no.get(o.status + o.dia) || 0) + 1);
    const resultados = this.db.prepare('SELECT * FROM resultados WHERE dia>=? ORDER BY dia DESC, loja').all(desde);
    const porDia = Array.from({ length: dias }, (_, i) => {
      const d = dia(de + i * DIA);
      return {
        dia: d,
        enviadas: no.get('enviada' + d) || 0,
        simuladas: no.get('simulada' + d) || 0,
        comissao: resultados.filter(r => r.dia === d).reduce((x, r) => x + r.comissao, 0),
      };
    });
    const conta = s => envios.filter(o => o.status === s).length,
      soma = k => resultados.reduce((x, r) => x + r[k], 0);
    const quedas = this.db
      .prepare(
        `SELECT p.loja, p.item, p.preco, x.maior, (SELECT nome FROM ofertas o WHERE o.loja=p.loja AND o.item=p.item ORDER BY id DESC LIMIT 1) nome
      FROM precos p JOIN (SELECT loja, item, max(dia) ult, max(preco) maior FROM precos WHERE dia>=? GROUP BY loja, item HAVING count(*)>1) x ON x.loja=p.loja AND x.item=p.item AND x.ult=p.dia WHERE p.preco<x.maior`,
      )
      .all(desde)
      .filter(q => q.nome)
      .map(q => ({ ...q, queda: (1 - q.preco / q.maior) * 100 }))
      .sort((a, b) => b.queda - a.queda)
      .slice(0, 8);
    return {
      porDia,
      enviadas: conta('enviada'),
      simuladas: conta('simulada'),
      falhas: conta('falhou'),
      verificar: conta('verificar'),
      cliques: soma('cliques'),
      pedidos: soma('pedidos'),
      comissao: soma('comissao'),
      resultados,
      quedas,
      acompanhados: this.db.prepare('SELECT count(DISTINCT loja||item) n FROM precos').get().n,
    };
  }
  anotarResultado(b) {
    const n = (v, nome, inteiro) => {
      const x = lerNumero(v);
      if (x === null) return null;
      if (!(x >= 0) || (inteiro && !Number.isInteger(x)))
        throw new Error(`Confira o campo ${nome}.${inteiro ? ' Só número inteiro.' : ' Exemplo: 1.234,56'}`);
      return x;
    };
    if (!/^\d{4}-\d{2}-\d{2}$/.test(b.dia || '') || Number.isNaN(Date.parse(b.dia)) || b.dia > dia(this.agora()))
      throw new Error('Escolha um dia até hoje.');
    if (!['mercadolivre', 'shopee'].includes(b.loja)) throw new Error('Escolha a loja.');
    // campo vazio mantém o que já estava anotado; no relatório colado (troca) ele vira zero
    const ja = b.troca ? null : this.db.prepare('SELECT * FROM resultados WHERE dia=? AND loja=?').get(b.dia, b.loja);
    this.db
      .prepare(
        'INSERT INTO resultados VALUES (?,?,?,?,?) ON CONFLICT(dia,loja) DO UPDATE SET cliques=excluded.cliques, pedidos=excluded.pedidos, comissao=excluded.comissao',
      )
      .run(
        b.dia,
        b.loja,
        n(b.cliques, 'cliques', true) ?? ja?.cliques ?? 0,
        n(b.pedidos, 'pedidos', true) ?? ja?.pedidos ?? 0,
        n(b.comissao, 'comissão') ?? ja?.comissao ?? 0,
      );
  }

  async buscarTudo() {
    if (this.buscando) throw new Error('Uma busca já está em andamento.');
    this.buscando = true;
    try {
      await this.buscar();
      await this.buscarML();
      this.estado('ultima_busca', this.agora());
    } finally {
      this.buscando = false;
    }
  }

  // O número do grupo está de pé? O painel avisa se caiu.
  async vigiar() {
    if (!this.cfg.wosch.chave || !this.destino) return this.estado('numero', '');
    let s;
    try {
      s = (await statusNumero(this.wosch, this.destino.instancia)).status;
    } catch (e) {
      s = e.status === 404 ? 'ausente' : 'fora';
    }
    if (s !== this.estado('numero')) {
      this.estado('numero', s);
      this.estado('numero_desde', this.agora());
      if (s === 'connected') this.estado('tenta_em', 0);
    }
  }

  // Uma cópia do banco por dia, guardando as 7 últimas.
  copiar() {
    if (this.cfg.banco === ':memory:') return null;
    const pasta = join(dirname(this.cfg.banco), 'copias'),
      arq = join(pasta, `divulgador-${dia(this.agora())}.db`);
    if (existsSync(arq)) return null;
    mkdirSync(pasta, { recursive: true, mode: 0o700 });
    this.db.prepare('DELETE FROM fotos WHERE criada<?').run(this.agora() - 60 * DIA);
    this.db.prepare('VACUUM INTO ?').run(arq);
    // depois da cópia: o que nunca saiu e os preços antigos não servem mais para nada
    const velho = this.agora() - 120 * DIA;
    this.db.prepare("DELETE FROM ofertas WHERE status IN ('expirada','descartada') AND vista<?").run(velho);
    this.db.prepare('DELETE FROM precos WHERE dia<?').run(dia(velho));
    chmodSync(arq, 0o600);
    readdirSync(pasta)
      .filter(f => /^divulgador-\d{4}-\d\d-\d\d\.db$/.test(f))
      .sort()
      .slice(0, -7)
      .forEach(f => rmSync(join(pasta, f)));
    return arq;
  }

  iniciar() {
    const seguro = f =>
      f().catch(e => {
        console.error(e);
        try {
          this.estado('envio', `erro: ${e.message}`);
        } catch (f) {
          console.error('banco:', f.message);
        }
      });
    const rotina = async () => {
      await this.vigiar();
      try {
        this.copiar();
      } catch (e) {
        console.error('cópia:', e.message);
      }
    };
    seguro(() => this.buscarTudo());
    seguro(rotina);
    seguro(() => this.cuidar());
    this.timers = [
      setInterval(() => seguro(rotina), 60_000),
      setInterval(() => seguro(() => this.buscar()), this.cfg.buscaMin * 60_000),
      setInterval(() => seguro(() => this.buscarML()), Math.max(this.cfg.buscaMin, 120) * 60_000),
      setInterval(() => seguro(() => this.enviarProxima()), 30_000),
      setInterval(() => seguro(() => this.cuidar()), 60_000),
    ];
  }

  // Não começa mais nada e espera o envio em andamento.
  async parar() {
    this.parado = true;
    this.timers?.forEach(clearInterval);
    while (this.ocupado) await new Promise(ok => setTimeout(ok, 50));
  }
}
