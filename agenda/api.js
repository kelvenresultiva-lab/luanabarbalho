'use strict';
// Conversa com o Supabase. Usado pelo site e pelo painel.
window.AgendaApi = (() => {
  const cfg = window.AGENDA || {}, base = (cfg.url || '').replace(/\/+$/, '');
  async function pedir(caminho, { corpo, token, metodo } = {}) {
    const headers = { apikey: cfg.chave };
    if (token) headers.Authorization = 'Bearer ' + token;
    if (corpo) headers['Content-Type'] = 'application/json';
    const r = await fetch(base + caminho, {
      method: metodo || (corpo ? 'POST' : 'GET'), headers, cache: 'no-store',
      body: corpo && JSON.stringify(corpo), signal: AbortSignal.timeout(15000)
    });
    const texto = await r.text();
    let dados = null;
    try { dados = texto ? JSON.parse(texto) : null; } catch { /* resposta sem JSON */ }
    if (!r.ok) throw Object.assign(new Error('HTTP ' + r.status), { status: r.status, dados });
    return dados;
  }
  return {
    ligada: !!(base && cfg.chave),
    pedir,
    rpc: (nome, args = {}, token) => pedir('/rest/v1/rpc/' + nome, { corpo: args, token }),
    el(tag, classe = '', texto = '') {
      const n = document.createElement(tag);
      if (classe) n.className = classe;
      n.textContent = texto;
      return n;
    },
    data: dia => new Date(dia + 'T12:00:00'),
    erros: {
      nome: 'Informe o nome.',
      telefone: 'Informe um WhatsApp com DDD, por exemplo (31) 99999-0000.',
      horario: 'Esse horário acabou de ser ocupado. Escolha outro.',
      limite: 'Não foi possível receber mais pedidos agora. Fale com a clínica pelo WhatsApp.'
    }
  };
})();
