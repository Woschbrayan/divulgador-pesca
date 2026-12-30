import { $, api, avisar, botao, vazio } from './base.js';
import { ler, iniciar } from './estado.js';
import { preencher } from './ofertas.js';
import { separar } from './separar.js';

$('#sair').onclick = async e => {
  const b = e.currentTarget;
  b.disabled = true;
  try {
    await api('sair', {});
    location.reload();
  } catch (e) {
    b.disabled = false;
    avisar(`Você ainda não saiu. ${e.message}`, true);
  }
};
// se cair logo na abertura, mostra o que houve em vez de tela em branco
for (let abriu = false; !abriu;) {
  try {
    await iniciar();
    abriu = true;
  } catch (e) {
    await new Promise(ok =>
      $('#tela').replaceChildren(vazio('alerta', 'O painel não respondeu', e.message, botao('Tentar de novo', ok))),
    );
  }
}
const chegou = new URLSearchParams(location.search);
// produto compartilhado do celular (o painel precisa estar instalado como aplicativo)
if (['titulo', 'texto', 'endereco'].some(k => chegou.get(k))) {
  const o = separar(`${chegou.get('texto') || ''}\n${chegou.get('endereco') || ''}`, chegou.get('titulo') || '');
  history.replaceState(null, '', location.pathname + '#ofertas/nova');
  dispatchEvent(new HashChangeEvent('hashchange'));
  preencher($('#tela form.lado'), o);
}
const volta = chegou.get('conta');
if (volta) {
  history.replaceState(null, '', location.pathname + location.hash);
  avisar(volta === 'ok' ? 'Conta do Mercado Livre conectada.' : 'Não deu para conectar a conta. Tente de novo.', volta !== 'ok');
}
const queda = $('#queda');
const atualiza = () =>
  ler().then(
    () => (queda.hidden = true),
    () => (queda.hidden = false),
  );
setInterval(atualiza, 20_000);
addEventListener('online', atualiza);
document.addEventListener('visibilitychange', () => document.hidden || atualiza());
