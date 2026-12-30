const f = document.getElementById('f'),
  m = document.getElementById('m');
document.getElementById('ver').onchange = e => {
  f.senha.type = e.target.checked ? 'text' : 'password';
};
f.onsubmit = async e => {
  e.preventDefault();
  const b = f.querySelector('button');
  b.disabled = true;
  m.textContent = '';
  try {
    const r = await fetch('api/entrar', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(Object.fromEntries(new FormData(f))),
    });
    if (r.ok) return location.pathname.endsWith('/retorno') ? location.assign('./') : location.reload();
    m.textContent =
      (await r.json().catch(() => ({}))).erro ||
      (r.status === 429 ? 'Muitas tentativas. Espere um pouco e tente de novo.' : 'O painel não respondeu. Tente de novo.');
  } catch {
    m.textContent = 'Sem conexão. Tente de novo.';
  }
  b.disabled = false;
};
