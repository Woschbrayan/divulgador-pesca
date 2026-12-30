const num = (v, padrao) => {
  if (v === undefined || v === '') return padrao;
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0) throw new Error(`Valor numérico inválido na configuração: ${v}`);
  return n;
};

export function carregarConfig(e = process.env) {
  const c = {
    // qualquer coisa diferente de "false" mantém a simulação ligada
    simulacao: (e.SIMULACAO ?? 'true').trim().toLowerCase() !== 'false',
    wosch: {
      url: (e.WOSCH_URL || 'http://localhost:8090').replace(/\/+$/, ''),
      chave: e.WOSCH_API_KEY || '',
      instancia: e.WOSCH_INSTANCIA || '',
      grupo: e.GRUPO_JID || '',
    },
    shopee: {
      url: e.SHOPEE_URL || 'https://open-api.affiliate.shopee.com.br/graphql',
      appId: e.SHOPEE_APP_ID || '',
      segredo: e.SHOPEE_SECRET || '',
    },
    ml: {
      url: e.ML_URL || 'https://api.mercadolibre.com',
      auth: e.ML_AUTH_URL || 'https://auth.mercadolivre.com.br',
      appId: e.ML_APP_ID || '',
      segredo: e.ML_SECRET || '',
      retorno: e.ML_RETORNO || 'https://afiliado.woschsoftware.com/retorno',
    },
    claude: { bin: e.CLAUDE_BIN || 'claude', modelo: e.CLAUDE_MODEL || '' },
    palavras: (e.PALAVRAS || 'vara de pesca,molinete,carretilha pesca,isca artificial')
      .split(',')
      .map(s => s.trim())
      .filter(Boolean),
    filtro: {
      desconto: num(e.DESCONTO_MIN, 20),
      nota: num(e.NOTA_MIN, 4.5),
      vendas: num(e.VENDAS_MIN, 50),
      comissao: num(e.COMISSAO_MIN, 3),
    },
    intervaloMin: num(e.INTERVALO_MIN, 40),
    maxPorDia: num(e.MAX_POR_DIA, 12),
    horaInicio: num(e.HORA_INICIO, 8),
    horaFim: num(e.HORA_FIM, 21),
    buscaMin: Math.max(10, num(e.BUSCA_A_CADA_MIN, 60)),
    naoRepetirDias: num(e.NAO_REPETIR_DIAS, 7),
    porta: num(e.PORTA, 8095),
    host: e.HOST || '127.0.0.1',
    aberto: e.PAINEL_ABERTO === 'true',
    banco: e.BANCO || 'dados/divulgador.db',
  };
  if (!['127.0.0.1', 'localhost', '::1'].includes(c.host))
    throw new Error('O painel só escuta nesta máquina. Publique pelo nginx.');
  if (!c.simulacao) {
    if (!c.wosch.chave || !c.wosch.instancia) throw new Error('Envio real exige WOSCH_API_KEY e WOSCH_INSTANCIA.');
    if (!c.wosch.grupo.endsWith('@g.us')) throw new Error('GRUPO_JID precisa ser um grupo (termina em @g.us).');
  }
  return c;
}
