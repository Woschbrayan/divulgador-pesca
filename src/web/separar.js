// Do texto que o aplicativo da loja compartilha ("Vara X por R$ 50 https://meli.la/1"), tira link, nome e preço.
// Só preenche o preço quando há um único valor: com dois, quem decide é a pessoa.
export function separar(texto, titulo = '') {
  const tudo = `${titulo}\n${texto}`.trim();
  const link = (tudo.match(/https:\/\/[^\s<>"']+/) || [''])[0].replace(/[).,;:!?\]}*_]+$/, '');
  const precos = [
    ...new Set(
      // parcela (12x de R$ 24,90) não é preço
      [...tudo.matchAll(/(\d+\s*x\s*(?:de\s*)?)?R\$\s*(\d{1,3}(?:\.\d{3})+(?:,\d{1,2})?|\d+(?:,\d{1,2}|\.\d{2}(?!\d))?)/gi)]
        .filter(m => !m[1])
        .map(m => m[2].replace(/\.(\d{2})$/, ',$1')),
    ),
  ];
  const nome = tudo
    .split('\n')
    .map(l =>
      l
        .replace(/https?:\/\/\S+/g, ' ')
        .replace(/(\b(\d+\s*x(\s+de)?|de|por|a partir de)\s+)?R\$\s*[\d.,]+/gi, ' ')
        .replace(/\s+/g, ' ')
        .replace(/^[\s\-–|:,.!*]+|[\s\-–|:,*]+$/g, ''),
    )
    .find(l => l.length > 3 && !/^(confira|olha|veja|compre|link|encontrei)\b/i.test(l));
  return { link, nome: (nome || '').slice(0, 120), preco: precos.length === 1 ? precos[0].replace(/\./g, '') : '' };
}
