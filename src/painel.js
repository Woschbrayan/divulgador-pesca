import http from 'node:http';
import { readFileSync, readdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { brotliCompressSync, gzipSync } from 'node:zlib';
import { lerColado, escreverFrase, lerRelatorio } from './claude.js';
import { validarManual, dia } from './ofertas.js';
import { Acesso } from './acesso.js';
import * as wa from './wosch.js';

const web = f => readFileSync(new URL(`./web/${f}`, import.meta.url));
const ARQUIVOS = {
  '/app.css': ['text/css', web('app.css')],
  '/manrope.woff2': ['font/woff2', web('manrope.woff2')],
  '/w.png': ['image/png', web('w.png')],
  '/icone.png': ['image/png', web('icone.png')],
  '/app-192.png': ['image/png', web('app-192.png')],
  '/app-512.png': ['image/png', web('app-512.png')],
  '/app.webmanifest': ['application/manifest+json', web('app.webmanifest')],
};
for (const f of readdirSync(new URL('./web/', import.meta.url)))
  if (f.endsWith('.js')) ARQUIVOS['/' + f] = ['text/javascript', web(f)];
// comprimidos uma vez, ao ligar; o navegador só baixa de novo quando mudam
for (const a of Object.values(ARQUIVOS)) {
  const texto = !/^(image|font)/.test(a[0]);
  a.push(
    texto ? { br: brotliCompressSync(a[1]), gzip: gzipSync(a[1]) } : {},
    `"${createHash('sha256').update(a[1]).digest('base64url').slice(0, 20)}"`,
  );
}
const APP = web('app.html'),
  ENTRAR = web('entrar.html');
const SEGURO = {
  'X-Frame-Options': 'DENY',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Strict-Transport-Security': 'max-age=31536000',
  'X-Robots-Tag': 'noindex, nofollow',
  'Content-Security-Policy':
    "default-src 'self'; img-src 'self' data: https:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
};
const erro = (m, status = 422) => Object.assign(new Error(m), { status });

export function criarPainel(cfg, db, agente, chamar) {
  const acesso = new Acesso(db, agente.agora);
  let lendo = false;
  const nosso = id => {
    const n = db.prepare('SELECT * FROM numeros WHERE instancia=?').get(Number(id));
    if (!n) throw erro('Esse número não é deste painel.', 404);
    return n;
  };

  // muda quando a foto muda, para o navegador não mostrar a antiga
  const comFoto = o =>
    db.prepare('SELECT criada FROM fotos WHERE loja=? AND item=? AND length(jpeg)>0').get(o.loja, o.item)?.criada ?? null;

  const passado = (q = '', antes = Number.MAX_SAFE_INTEGER, id = 0) => {
    const itens = db
      .prepare(
        `SELECT * FROM ofertas WHERE status IN ('enviada','simulada','verificar','falhou','enviando') AND (enviada<? OR (enviada=? AND id<?))
         AND instr(simples(nome),simples(?))>0 ORDER BY enviada DESC, id DESC LIMIT 61`,
      )
      .all(antes, antes, id, q);
    return {
      mais: itens.length > 60,
      itens: itens.slice(0, 60).map(o => ({ ...o, foto: comFoto(o), repete: o.comissao == null && agente.renovavel(o) })),
    };
  };

  // Ordem de saída. Sem previsão vai para o fim, e a que vence antes de sair, depois de todas.
  const ordem = o => (o.sai == null ? 1e15 : o.sai > o.vence ? 2e15 + o.sai : o.sai);
  // nome do perfil por telefone: muda pouco, então uma consulta por número basta
  const nomes = new Map(),
    fotos = new Map();
  const batizar = async n => {
    if (n?.status !== 'connected' || !n.phone || n.push_name || nomes.get(n.phone)) return;
    nomes.set(n.phone, await wa.nomePerfil(cfg.wosch, n.id, n.phone).catch(() => null));
  };
  const fotoNumero = async instancia => {
    const m = nosso(instancia),
      g = fotos.get(m.instancia);
    if (g?.ate > agente.agora()) return g.foto;
    const n = (await wa.listarNumeros(cfg.wosch)).find(x => x.id === m.instancia),
      foto = n?.phone ? await wa.fotoPerfil(cfg.wosch, n.id, `${n.phone}@s.whatsapp.net`).catch(() => null) : null;
    fotos.set(m.instancia, { foto, ate: agente.agora() + (foto ? 3_600_000 : 30_000) });
    return foto;
  };
  const rotas = {
    'GET /api/estado': () => {
      const lista = (w, n) => db.prepare(`SELECT * FROM ofertas WHERE ${w} LIMIT ${n}`).all(),
        t = agente.agora(),
        conta = agente.conta.tokens;
      let previsoes;
      const feitas = db
        .prepare(`SELECT enviada FROM ofertas WHERE status IN ${agente.feitas} AND enviada>? ORDER BY enviada DESC`)
        .all(t - 2 * 86_400_000);
      return {
        simulacao: agente.simulacao,
        pausado: agente.pausado,
        espera: agente.impedimento(),
        pausaMotivo: agente.estado('pausa_motivo') || null,
        busca: agente.estado('busca'),
        envio: agente.estado('envio'),
        ml: agente.estado('ml'),
        buscando: agente.buscando,
        ultimaBusca: Number(agente.estado('ultima_busca')) || null,
        ajustes: agente.ajustes,
        hoje: feitas.filter(x => dia(x.enviada) === dia(t)).length,
        semana: db
          .prepare('SELECT coalesce(sum(comissao),0) comissao, coalesce(sum(pedidos),0) pedidos FROM resultados WHERE dia>=?')
          .get(dia(t - 6 * 86_400_000)),
        destino: agente.destino,
        numero: agente.estado('numero') || null,
        numeroDesde: Number(agente.estado('numero_desde')) || null,
        senhaFraca: !!acesso.dados?.fraca,
        email: acesso.dados?.email ?? null,
        liga: { ml: agente.conta.pronta, shopee: !!(cfg.shopee.appId && cfg.shopee.segredo), wosch: !!cfg.wosch.chave },
        conta: conta ? { apelido: conta.apelido ?? null } : null,
        sugestoes: lista("status='sugestao' ORDER BY pontos DESC, id", 40),
        fila: lista("status='na_fila' ORDER BY agenda>0 DESC, pontos DESC, id", 50)
          .map((o, i, l) => ({
            ...o,
            texto: agente.texto(o),
            vence: agente.validade(o),
            foto: comFoto(o),
            sai: (previsoes ??= agente.previsao(l))[i],
          }))
          .sort((a, b) => ordem(a) - ordem(b)),
        naFila: db.prepare("SELECT count(*) n FROM ofertas WHERE status='na_fila'").get().n,
        vencidas: db
          .prepare(
            "SELECT * FROM ofertas WHERE status='expirada' AND comissao IS NULL AND link NOT LIKE '%/p/MLB%' AND vista>? ORDER BY vista DESC LIMIT 60",
          )
          .all(t - 3 * 86_400_000)
          .filter(o => agente.renovavel(o) && !agente.repetida(o))
          .slice(0, 20)
          .map(o => ({ ...o, foto: comFoto(o) })),
        historico: passado().itens,
      };
    },
    'POST /api/historico': b =>
      passado(
        String(b.q ?? '')
          .trim()
          .slice(0, 80),
        Number(b.antes) || undefined,
        Number(b.id) || 0,
      ),
    'POST /api/ofertas': b => {
      const f = agente.lerFoto(b.foto),
        o = validarManual(b);
      if (!agente.guardar(o, b.repetir === true))
        throw erro(
          'Essa oferta já foi enviada há pouco tempo por preço parecido. Para mandar mesmo assim, use Divulgar de novo no Histórico.',
          409,
        );
      agente.guardarFoto(o, f);
      agente.cuidar().catch(e => console.error('conferir link:', e.message)); // foto e preço chegam em segundos
      return { ok: true, _status: 201 };
    },
    'POST /api/colar': async b => {
      const texto = String(b.texto || '').trim();
      if (!texto) throw erro('Cole os produtos com os links.');
      if (texto.length > 30_000) throw erro('Cole menos produtos por vez.');
      if (lendo) throw erro('O agente ainda está lendo a colagem anterior.', 409);
      lendo = true;
      try {
        const { boas, recusadas } = await lerColado(cfg.claude, texto, chamar);
        return { ofertas: boas, recusadas }; // só propõe: quem confere e põe na fila é a pessoa
      } catch (e) {
        throw erro(e.message, 502);
      } finally {
        lendo = false;
      }
    },
    'POST /api/aprovar': b => {
      const f = agente.lerFoto(b.foto);
      agente.guardarFoto(agente.aprovar(Number(b.id), b), f);
    },
    'POST /api/descartar': b => {
      const o = db
        .prepare("SELECT status FROM ofertas WHERE id=? AND status IN ('na_fila','sugestao','expirada')")
        .get(Number(b.id));
      if (!o) throw erro('Tarde demais: essa oferta já saiu da fila.', 409);
      db.prepare("UPDATE ofertas SET status='descartada' WHERE id=?").run(Number(b.id));
      return { antes: o.status };
    },
    // desfaz o descarte, se o mesmo produto não voltou por outro caminho
    'POST /api/restaurar': b => {
      if (!['na_fila', 'sugestao', 'expirada'].includes(b.antes)) throw erro('Situação inválida.');
      const r = db
        .prepare(
          `UPDATE ofertas SET status=? WHERE id=? AND status='descartada'
           AND NOT EXISTS (SELECT 1 FROM ofertas x WHERE x.loja=ofertas.loja AND x.item=ofertas.item AND x.status IN ('na_fila','sugestao','enviando'))`,
        )
        .run(b.antes, Number(b.id));
      if (!r.changes) throw erro('Não dá mais para desfazer.', 409);
    },
    'POST /api/segurar': b => {
      agente.segurar(Number(b.id), b.sim === true);
    },
    'POST /api/agendar': b => {
      agente.agendar(Number(b.id), Number(b.quando ?? NaN));
    },
    'POST /api/editar': b => {
      const f = agente.lerFoto(b.foto);
      agente.guardarFoto(agente.editar(Number(b.id), b), f);
    },
    'POST /api/priorizar': b => {
      agente.priorizar(Number(b.id));
    },
    'POST /api/enviar': async b => {
      // a pessoa leu "simular" ou "enviar" na tela: se mudaram o modo em outro aparelho, não vale
      if (b.simulacao !== agente.simulacao) throw erro('O modo de envio mudou. Confira a tela e tente de novo.', 409);
      return { situacao: await agente.enviarProxima(Number(b.id) || -1) };
    },
    'POST /api/frase': async b => {
      const nome = String(b.nome || '')
        .trim()
        .slice(0, 160);
      if (!nome) throw erro('Escreva antes o nome do produto.');
      if (lendo) throw erro('O agente está ocupado. Espere um instante.', 409);
      lendo = true;
      try {
        return { frase: await escreverFrase(cfg.claude, nome, chamar) };
      } catch (e) {
        throw erro(e.message, 502);
      } finally {
        lendo = false;
      }
    },
    'POST /api/previa': b => {
      const o = { ...validarManual(b), vista: agente.agora() };
      const ja = db.prepare('SELECT id FROM ofertas WHERE loja=? AND item=? ORDER BY id DESC LIMIT 1').get(o.loja, o.item),
        foto = comFoto(o);
      return { texto: agente.texto(o), guardada: ja && foto ? { id: ja.id, foto } : null };
    },
    'POST /api/pausar': b => {
      agente.pausar(!!b.pausado);
    },
    'POST /api/marcar': b => {
      agente.marcarEnviada(Number(b.id));
    },
    'POST /api/resolver': b => ({ situacao: agente.resolver(Number(b.id), b.saiu === true) }),
    'POST /api/ajustes': b => {
      agente.ajustar(b);
    },
    'POST /api/modelos': () => ({ modelos: agente.modelos() }),
    'POST /api/modelo': b => {
      agente.escolherModelo(String(b.modelo));
    },
    'POST /api/modo': b => {
      if (b.real === true && acesso.dados?.fraca)
        throw erro('Troque a senha provisória antes de ligar o envio real. É em Ajustes.');
      agente.mudarModo(b.real === true);
    },
    // Liga o envio numa etapa só. Com a senha provisória, troca antes: sem isso o envio real não liga.
    'POST /api/ligar': async b => {
      if (!agente.destino) throw erro('Escolha antes o número e o grupo que vão receber as ofertas.');
      const trocou = !!acesso.dados?.fraca;
      if (trocou)
        await acesso.trocar(b.atual, b.nova).catch(e => {
          throw erro(e.message);
        });
      if (acesso.dados?.fraca) throw erro('Escolha uma senha mais forte para ligar o envio.');
      agente.mudarModo(true);
      return { entrar: trocou };
    },
    'POST /api/buscar': () => agente.buscarTudo(),
    'POST /api/pesquisar': async b => {
      const q = String(b.q || '').trim();
      if (q.length < 2 || q.length > 80) throw erro('Escreva o que quer pesquisar.');
      return { produtos: await agente.pesquisar(q) };
    },
    'POST /api/separar': b => {
      agente.separar(String(b.item || ''));
    },
    'POST /api/relatorio': b => agente.relatorio([7, 30, 90].includes(b.dias) ? b.dias : 30),
    'POST /api/resultados': b => {
      agente.anotarResultado(b);
    },
    // só propõe: quem confere e salva é a pessoa
    'POST /api/resultados/ler': async b => {
      const texto = String(b.texto || '').trim();
      if (!texto) throw erro('Cole o relatório do seu painel de afiliado.');
      if (texto.length > 30_000) throw erro('Cole um pedaço menor, de até um mês.');
      if (lendo) throw erro('O agente está ocupado. Espere um instante.', 409);
      lendo = true;
      try {
        return { linhas: await lerRelatorio(cfg.claude, texto, dia(agente.agora()), chamar) };
      } catch (e) {
        throw erro(e.message, 502);
      } finally {
        lendo = false;
      }
    },
    'POST /api/resultados/apagar': b => {
      db.prepare('DELETE FROM resultados WHERE dia=? AND loja=?').run(String(b.dia), String(b.loja));
    },

    // Números: só aparecem e só mudam os que foram criados por este painel
    'POST /api/numeros': async () => {
      const meus = db.prepare('SELECT * FROM numeros ORDER BY criado').all();
      if (!meus.length) return { numeros: [] };
      const todos = await wa.listarNumeros(cfg.wosch);
      await Promise.all(meus.map(m => batizar(todos.find(x => x.id === m.instancia))));
      return {
        numeros: meus.map(m => {
          const n = todos.find(x => x.id === m.instancia);
          return {
            instancia: m.instancia,
            nome: m.nome,
            status: n?.status ?? 'ausente',
            telefone: n?.phone ?? null,
            perfil: n?.push_name || n?.business_name || nomes.get(n?.phone) || null,
            desde: Date.parse(n?.connected_at) || null,
            grupos: n?.groups ?? 0,
            enviadasHoje: n?.sent_today ?? 0,
          };
        }),
      };
    },
    'POST /api/numeros/criar': async b => {
      const nome = String(b.nome || '').trim();
      if (!nome || nome.length > 40) throw erro('Dê um nome curto para o número.');
      if (db.prepare('SELECT count(*) n FROM numeros').get().n >= 5) throw erro('Este painel aceita até 5 números.');
      const n = await wa.criarNumero(cfg.wosch, `Divulgador: ${nome}`);
      db.prepare('INSERT INTO numeros VALUES (?,?,?)').run(n.id, nome, agente.agora());
      return { instancia: n.id, _status: 201 };
    },
    'POST /api/numeros/conectar': async b => {
      const n = nosso(b.instancia),
        tel = String(b.telefone || '').replace(/\D/g, '');
      if (b.telefone && !/^\d{12,13}$/.test(tel)) throw erro('Escreva o telefone com 55, DDD e número.');
      const r = await wa.conectarNumero(cfg.wosch, n.instancia, tel);
      return { status: r.status, qr: r.qr_png_base64 || null, codigo: r.pair_code || null };
    },
    'POST /api/numeros/qr': async b => {
      const n = nosso(b.instancia),
        q = await wa.qrNumero(cfg.wosch, n.instancia),
        s = q ?? (await wa.statusNumero(cfg.wosch, n.instancia));
      if (s.status === 'connected') await agente.vigiar(); // tira logo o aviso de desconectado
      return { status: s.status, qr: s.qr_png_base64 || null, codigo: s.pair_code || null };
    },
    'POST /api/numeros/desconectar': async b => {
      await wa.desconectarNumero(cfg.wosch, nosso(b.instancia).instancia);
    },
    'POST /api/numeros/remover': async b => {
      const n = nosso(b.instancia);
      try {
        await wa.apagarNumero(cfg.wosch, n.instancia);
      } catch (e) {
        if (e.origem !== 404) throw e;
      }
      db.prepare('DELETE FROM numeros WHERE instancia=?').run(n.instancia);
      if (Number(agente.destino?.instancia) === n.instancia) {
        agente.estado('destino', 'null');
        agente.estado('modo', 'simulacao');
      }
    },
    'POST /api/numeros/grupos': async b => {
      const n = nosso(b.instancia);
      if (b.atualizar) await wa.atualizarGrupos(cfg.wosch, n.instancia);
      return {
        grupos: (await wa.listarGrupos(cfg.wosch, n.instancia)).map(g => ({
          jid: g.jid,
          nome: g.name || 'Grupo sem nome',
          pessoas: g.participants ?? null,
        })),
      };
    },
    'POST /api/destino': async b => {
      const n = nosso(b.instancia),
        g = (await wa.listarGrupos(cfg.wosch, n.instancia)).find(x => x.jid === b.grupo);
      if (!g?.jid.endsWith('@g.us')) throw erro('Escolha um grupo da lista.');
      agente.estado('numero', '');
      agente.estado(
        'destino',
        JSON.stringify({ instancia: n.instancia, grupo: g.jid, nome: g.name || 'Grupo sem nome', numero: n.nome }),
      );
    },
    'POST /api/teste': async () => {
      if (!agente.destino) throw erro('Escolha antes o grupo.');
      const r = await wa.enviarGrupo(
        agente.wosch,
        '🎣 Teste do Wosch Radar de Pescaria. O envio para este grupo está funcionando.',
      );
      if (r.status !== 'enviada') throw erro(r.status === 'verificar' ? `Confira no grupo: ${r.retorno}` : r.retorno, 502);
    },

    'POST /api/ml/conectar': () => ({ url: agente.conta.autorizar() }),
    'POST /api/ml/vendas': b => agente.conta.vendas([7, 30, 90].includes(b.dias) ? b.dias : 30),
    'POST /api/ml/sair': () => {
      agente.conta.sair();
    },
    'POST /api/senha': b =>
      acesso.trocar(b.atual, b.nova).catch(e => {
        throw erro(e.message);
      }),
  };

  return http.createServer(async (req, res) => {
    const manda = (s, tipo, corpo, extra) => {
      res.writeHead(s, {
        ...SEGURO,
        'Content-Type': `${tipo}${tipo.startsWith('image') || tipo.startsWith('font') ? '' : '; charset=utf-8'}`,
        'Cache-Control': 'no-store',
        ...extra,
      });
      res.end(corpo);
    };
    const aceita = req.headers['accept-encoding'] || '';
    const json = (s, d, extra) => {
      const c = JSON.stringify(d),
        g = c.length > 2000 && /\bgzip\b/.test(aceita);
      manda(s, 'application/json', g ? gzipSync(c) : c, {
        ...(g ? { 'Content-Encoding': 'gzip', Vary: 'Accept-Encoding' } : {}),
        ...extra,
      });
    };
    try {
      const u = new URL(req.url, 'http://x'),
        metodo = req.method === 'HEAD' && u.pathname !== '/retorno' ? 'GET' : req.method, // HEAD: prévia de link
        rota = `${metodo} ${u.pathname}`;
      const biscoito = /(?:^|;\s*)radar=([\w-]+)/.exec(req.headers.cookie || '')?.[1];
      const grava = (v, s) => ({
        'Set-Cookie': `radar=${v}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${s}${req.headers['x-forwarded-proto'] === 'https' ? '; Secure' : ''}`,
      });
      if (metodo === 'GET' && Object.hasOwn(ARQUIVOS, u.pathname)) {
        const [tipo, corpo, menor, etag] = ARQUIVOS[u.pathname],
          cache = { 'Cache-Control': 'no-cache', ETag: etag, Vary: 'Accept-Encoding' };
        if ((req.headers['if-none-match'] || '').includes(etag)) {
          res.writeHead(304, { ...SEGURO, ...cache });
          return res.end();
        }
        const c = /\bbr\b/.test(aceita) && menor.br ? 'br' : /\bgzip\b/.test(aceita) && menor.gzip ? 'gzip' : null;
        return manda(200, tipo, c ? menor[c] : corpo, { ...cache, ...(c ? { 'Content-Encoding': c } : {}) });
      }
      // sem acesso definido o painel fica trancado, a não ser em teste local (PAINEL_ABERTO=true)
      const dentro = cfg.aberto || acesso.valida(biscoito);
      if (rota === 'GET /') {
        const s = acesso.prolonga(biscoito); // quem usa sempre não é desconectado no meio do trabalho
        return manda(200, 'text/html', dentro ? APP : ENTRAR, s ? grava(biscoito, s) : {});
      }
      if (rota === 'GET /retorno') {
        if (!dentro) return manda(200, 'text/html', ENTRAR);
        let fim = 'ok';
        try {
          await agente.conta.concluir(u.searchParams.get('code'), u.searchParams.get('state'));
          agente.buscarML(); // já traz as primeiras sugestões; erro fica no estado
        } catch (e) {
          console.error('conta ML:', e.message);
          fim = 'erro';
        }
        res.writeHead(302, { ...SEGURO, Location: `./?conta=${fim}#ajustes` });
        return res.end();
      }
      let b = {};
      if (req.method === 'POST') {
        // JSON obrigatório impede que outro site poste aqui pelo navegador
        if (!(req.headers['content-type'] || '').startsWith('application/json')) return json(415, { erro: 'envie JSON' });
        let corpo = '';
        req.setEncoding('utf8');
        for await (const p of req) {
          corpo += p;
          if (corpo.length > (dentro ? 960_000 : 4_000)) return json(413, { erro: 'grande demais' });
        }
        try {
          b = JSON.parse(corpo || '{}');
        } catch {
          return json(400, { erro: 'JSON inválido' });
        }
        if (!b || typeof b !== 'object') b = {};
      }
      if (rota === 'POST /api/entrar') {
        if (acesso.sobAtaque) await new Promise(k => setTimeout(k, cfg.demora ?? 3000));
        const { token, segundos } = await acesso.entrar(b.email, b.senha, req.headers['x-real-ip'] || req.socket.remoteAddress);
        return json(200, { ok: true }, grava(token, segundos));
      }
      if (!dentro) return json(401, { erro: 'Entre de novo.' });
      if (rota === 'POST /api/sair') {
        acesso.sair(biscoito);
        return json(200, { ok: true }, grava('', 0));
      }
      if (rota === 'GET /api/foto') {
        const o = db.prepare('SELECT loja, item FROM ofertas WHERE id=?').get(Number(u.searchParams.get('id')) || 0),
          f = o && agente.foto(o);
        return f ? manda(200, 'image/jpeg', f, { 'Cache-Control': 'private, max-age=86400' }) : json(404, { erro: 'sem foto' });
      }
      if (rota === 'GET /api/numeros/foto') {
        const f = await fotoNumero(Number(u.searchParams.get('instancia')));
        return f ? manda(200, 'image/jpeg', f, { 'Cache-Control': 'private, max-age=3600' }) : json(404, { erro: 'sem foto' });
      }
      if (!Object.hasOwn(rotas, rota)) return json(404, { erro: 'não encontrado' });
      const { _status = 200, ...r } = (await rotas[rota](b)) ?? { ok: true };
      json(_status, r);
    } catch (e) {
      if (e instanceof TypeError || e.code?.startsWith?.('ERR_')) {
        console.error(e);
        if (!res.headersSent) json(500, { erro: 'Algo deu errado no painel. Tente de novo daqui a pouco.' });
      } else if (!res.headersSent) json(e.status || 422, { erro: e.message });
    }
  });
}
