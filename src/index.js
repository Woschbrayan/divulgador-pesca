import { carregarConfig } from './config.js';
import { abrirBanco } from './db.js';
import { Agente } from './agente.js';
import { lerLink, baixarFoto } from './pagina.js';
import { criarPainel } from './painel.js';

const cfg = carregarConfig();
const db = abrirBanco(cfg.banco);
const agente = new Agente(cfg, db);
agente.ler = { lerLink, baixarFoto };
const painel = criarPainel(cfg, db, agente).listen(cfg.porta, cfg.host, () => {
  console.log(
    `Painel: http://${cfg.host}:${cfg.porta}  |  ${agente.simulacao ? 'SIMULAÇÃO, nada será enviado' : `ENVIO REAL para ${agente.destino?.nome ?? 'grupo ainda não escolhido'}`}`,
  );
  agente.iniciar();
});

// Reiniciar no meio de um envio deixaria a oferta sem confirmação: espera ele terminar.
let saindo = false;
for (const s of ['SIGINT', 'SIGTERM'])
  process.on(s, async () => {
    if (saindo) return;
    saindo = true;
    await agente.parar();
    painel.close();
    db.close();
    process.exit(0);
  });
