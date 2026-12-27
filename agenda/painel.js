'use strict';
(() => {
  const api = window.AgendaApi, { el, data } = api, $ = id => document.getElementById(id);
  const NOMES = { pendente: 'Pendente', confirmado: 'Confirmado', cancelado: 'Cancelado' };
  const fmt = o => new Intl.DateTimeFormat('pt-BR', o);
  const fMes = fmt({ month: 'long', year: 'numeric' }), fDia = fmt({ weekday: 'long', day: 'numeric', month: 'long' }),
    fCurto = fmt({ weekday: 'short', day: '2-digit', month: '2-digit' }), fNum = fmt({ day: '2-digit', month: '2-digit' });
  const iso = d => [d.getFullYear(), d.getMonth() + 1, d.getDate()].map(n => String(n).padStart(2, '0')).join('-');
  const hojeClinica = () => new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Sao_Paulo' }).format(new Date());
  const soma = (dia, n) => { const d = data(dia); d.setDate(d.getDate() + n); return iso(d); };
  const min = h => +h.slice(0, 2) * 60 + +h.slice(3, 5);
  const hhmm = m => [Math.floor(m / 60), m % 60].map(n => String(n).padStart(2, '0')).join(':');
  const fone = t => t.replace(/^(\d\d)(\d{4,5})(\d{4})$/, '($1) $2-$3');

  let info, itens = [], pendentes = [], ativo = hojeClinica(), filtro = 'todos', soPendentes = false,
    modo = matchMedia('(max-width:720px)').matches ? 'dia' : 'semana', vez = 0, foto = '', timer, pronto = false;

  // ===== Login =====
  const CHAVE = 'agenda-luana-sessao';
  const lerSessao = () => { try { return JSON.parse(localStorage.getItem(CHAVE)); } catch { return null; } };
  const guardar = r => localStorage.setItem(CHAVE, JSON.stringify({ acesso: r.access_token, renova: r.refresh_token, vence: Date.now() + r.expires_in * 1000 }));
  const saiu = (texto = '') => {
    localStorage.removeItem(CHAVE); clearInterval(timer); vez++; pronto = false; itens = []; pendentes = []; foto = '';
    document.querySelectorAll('dialog[open]').forEach(d => d.close());
    for (const id of ['grade', 'lista', 'detCorpo', 'calDias']) $(id).replaceChildren();
    $('formManual').reset();
    document.title = 'Agenda | Clínic Luana Barbalho';
    $('painel').hidden = true; $('login').hidden = false; avisar('avisoLogin', texto, true);
  };
  const naFila = f => navigator.locks ? navigator.locks.request(CHAVE, f) : f();
  async function token() {
    let s = lerSessao();
    if (s && s.vence - Date.now() > 60000) return s.acesso;
    return naFila(async () => {
      s = lerSessao(); // outra aba pode ter renovado enquanto esperava
      if (!s) throw Object.assign(new Error('sem sessão'), { status: 401 });
      if (s.vence - Date.now() > 60000) return s.acesso;
      try {
        const r = await api.pedir('/auth/v1/token?grant_type=refresh_token', { corpo: { refresh_token: s.renova } });
        guardar(r); return r.access_token;
      } catch (e) { if (e.status >= 400 && e.status < 500 && e.status !== 429) e.status = 401; throw e; }
    });
  }
  // Toda chamada do painel passa por aqui: sessão vencida volta para o login.
  async function seguro(f) {
    try { return await f(await token()); }
    catch (e) { if (e.status === 401 || e.status === 403) saiu('Sua sessão terminou. Entre de novo.'); throw e; }
  }
  const rpc = (nome, args) => seguro(t => api.rpc(nome, args, t));

  function avisar(id, texto = '', erro = false) {
    const n = $(id); n.textContent = texto; n.hidden = !texto; n.classList.toggle('aviso--erro', erro);
  }

  $('formLogin').addEventListener('submit', async e => {
    e.preventDefault();
    const f = e.currentTarget, b = f.querySelector('button');
    b.disabled = true; avisar('avisoLogin');
    try {
      guardar(await api.pedir('/auth/v1/token?grant_type=password', { corpo: { email: f.elements.email.value.trim(), password: f.elements.senha.value } }));
      f.elements.senha.value = '';
      await abrir();
    } catch (err) {
      avisar('avisoLogin', err.status === 400 ? 'E-mail ou senha incorretos.' : err.status === 429 ? 'Muitas tentativas. Espere alguns minutos.' : 'Não consegui entrar. Confira a internet e tente de novo.', true);
    }
    b.disabled = false;
  });
  $('sair').addEventListener('click', async () => {
    const s = lerSessao(); saiu();
    if (s) try { await api.pedir('/auth/v1/logout?scope=local', { metodo: 'POST', token: s.acesso }); } catch { /* já saiu neste aparelho */ }
  });
  addEventListener('storage', e => { if (e.key === CHAVE && !e.newValue && pronto) saiu(); });

  async function abrir() {
    if (!await rpc('agenda_e_profissional')) { saiu('Esta conta não tem acesso à agenda.'); return; }
    info = await api.rpc('agenda_info');
    $('formManual').elements.servico.replaceChildren(...info.servicos.map(s => new Option(s.nome, s.id)));
    $('login').hidden = true; $('painel').hidden = false; pronto = true;
    pintar(); await carregar();
    clearInterval(timer); timer = setInterval(() => { if (!document.hidden) carregar(); }, 20000);
  }
  document.addEventListener('visibilitychange', () => { if (!document.hidden && pronto) carregar(); });

  // ===== Dados =====
  const limitesMes = () => { const d = data(ativo); return [iso(new Date(d.getFullYear(), d.getMonth(), 1, 12)), iso(new Date(d.getFullYear(), d.getMonth() + 1, 0, 12))]; };
  async function carregar() {
    const minha = ++vez, [a, b] = limitesMes(), q = '/rest/v1/agendamentos?select=id,servico,minutos,dia,hora,cliente,telefone,status,origem&order=dia,hora';
    try {
      const [novos, pend] = await seguro(t => Promise.all([
        api.pedir(q + '&dia=gte.' + soma(a, -6) + '&dia=lte.' + soma(b, 6), { token: t }),
        api.pedir(q + '&status=eq.pendente&dia=gte.' + hojeClinica(), { token: t })]));
      if (minha !== vez) return;
      if ($('aviso').dataset.rede) { delete $('aviso').dataset.rede; avisar('aviso'); }
      const nova = JSON.stringify([novos, pend, a, hojeClinica()]);
      if (nova === foto) return;
      foto = nova; itens = novos; pendentes = pend; pintar();
    } catch {
      if (minha === vez && pronto) { $('aviso').dataset.rede = '1'; avisar('aviso', 'Não consegui atualizar a agenda. Confira a internet.', true); }
    }
  }
  function ir(dia) {
    const mes = ativo.slice(0, 7);
    ativo = dia; soPendentes = false; avisar('aviso'); pintar();
    if (dia.slice(0, 7) !== mes) carregar();
  }

  // ===== Desenho =====
  const passa = i => filtro === 'todos' || i.status === filtro;
  const dias = () => {
    if (modo === 'dia') return [ativo];
    const seg = soma(ativo, -((data(ativo).getDay() + 6) % 7));
    return Array.from({ length: 7 }, (_, n) => soma(seg, n));
  };

  function pintar() {
    const naLista = modo === 'lista', [a, b] = limitesMes(), ds = dias();
    // Cancelado pode dividir o horário com um novo pedido: na grade só aparece pelo filtro.
    const visiveis = soPendentes ? pendentes : naLista ? itens.filter(i => passa(i) && i.dia >= a && i.dia <= b)
      : itens.filter(i => passa(i) && ds.includes(i.dia) && (filtro !== 'todos' || i.status !== 'cancelado'));
    const mes = fMes.format(data(ativo));
    $('calMes').textContent = mes;
    $('titulo').textContent = soPendentes ? 'Pedidos aguardando' : naLista ? mes : modo === 'dia' ? fDia.format(data(ativo)) : fNum.format(data(ds[0])) + ' a ' + fNum.format(data(ds[6]));
    $('resumo').textContent = visiveis.length + (visiveis.length === 1 ? ' agendamento' : ' agendamentos');
    $('alerta').hidden = !pendentes.length || soPendentes;
    $('alerta').textContent = pendentes.length === 1 ? '1 pedido aguardando confirmação. Ver' : pendentes.length + ' pedidos aguardando confirmação. Ver';
    document.title = (pendentes.length ? '(' + pendentes.length + ') ' : '') + 'Agenda | Clínic Luana Barbalho';
    $('antes').hidden = $('depois').hidden = soPendentes;
    $('grade').hidden = naLista; $('lista').hidden = !naLista;
    document.querySelectorAll('[data-modo]').forEach(x => x.setAttribute('aria-pressed', x.dataset.modo === modo && !soPendentes));
    pintarCalendario();
    if (naLista) $('lista').replaceChildren(...(visiveis.length ? visiveis.map(linha) : [el('p', 'vazio', soPendentes ? 'Nenhum pedido aguardando.' : 'Nenhum agendamento neste mês com este filtro.')]));
    else pintarGrade(ds, visiveis);
  }

  function pintarCalendario() {
    const d = data(ativo), ano = d.getFullYear(), m = d.getMonth(), hoje = hojeClinica(), g = $('calDias'),
      foco = g.contains(document.activeElement) && document.activeElement.dataset.dia;
    const cel = Array.from({ length: new Date(ano, m, 1, 12).getDay() }, () => el('span'));
    for (let n = 1; n <= new Date(ano, m + 1, 0, 12).getDate(); n++) {
      const dia = iso(new Date(ano, m, n, 12)), b = el('button', 'cal__dia', String(n));
      const doDia = itens.filter(i => i.dia === dia && i.status !== 'cancelado'), pend = doDia.some(i => i.status === 'pendente');
      b.type = 'button'; b.dataset.dia = dia;
      b.setAttribute('aria-pressed', dia === ativo);
      if (dia === hoje) b.setAttribute('aria-current', 'date');
      b.setAttribute('aria-label', fDia.format(data(dia)) + ', ' + (doDia.length ? doDia.length + ' na agenda' + (pend ? ', com pedido pendente' : '') : 'livre'));
      if (doDia.length) b.append(el('i', pend ? 'pend' : ''));
      b.onclick = () => { modo = 'dia'; ir(dia); };
      cel.push(b);
    }
    g.replaceChildren(...cel);
    if (foco) g.querySelector('[data-dia="' + foco + '"]')?.focus({ preventScroll: true });
  }

  function pintarGrade(ds, lista) {
    const exp = info.expediente, hoje = hojeClinica();
    const ini = Math.floor(Math.min(...exp.map(e => min(e.abre)), ...lista.map(i => min(i.hora)), 540) / 60) * 60;
    const fim = Math.ceil(Math.max(...exp.map(e => min(e.fecha)), ...lista.map(i => min(i.hora) + i.minutos), 1080) / 60) * 60;
    const g = el('div', 'grade' + (modo === 'dia' ? ' grade--dia' : '')), eixo = el('div', 'g__eixo');
    g.style.setProperty('--dias', ds.length);
    g.append(el('div', 'g__canto'));
    for (const dia of ds) {
      const b = el('button', 'g__dia' + (dia === ativo ? ' sel' : ''), fCurto.format(data(dia)));
      b.type = 'button'; b.setAttribute('aria-label', fDia.format(data(dia)));
      if (dia === hoje) b.setAttribute('aria-current', 'date');
      b.onclick = () => { modo = 'dia'; ir(dia); $('titulo').focus({ preventScroll: true }); };
      g.append(b);
    }
    for (let h = ini; h < fim; h += 60) eixo.append(el('span', '', hhmm(h)));
    g.append(eixo);
    for (const dia of ds) {
      const col = el('div', 'g__col' + (exp.some(e => e.dia === data(dia).getDay()) ? '' : ' fechado')), faixas = [];
      col.setAttribute('role', 'group'); col.setAttribute('aria-label', fDia.format(data(dia)));
      const blocos = lista.filter(i => i.dia === dia).map(i => {
        const s = min(i.hora), b = el('button', 'g__item g__item--' + i.status);
        let f = faixas.findIndex(x => x <= s); if (f < 0) f = faixas.length; faixas[f] = s + i.minutos;
        b.type = 'button';
        b.style.top = 'calc(var(--h)*' + (s - ini) / 60 + ' + 1px)';
        b.style.height = 'calc(var(--h)*' + i.minutos / 60 + ' - 3px)';
        b.setAttribute('aria-label', hhmm(s) + ', ' + i.cliente + ', ' + i.servico + ', ' + NOMES[i.status]);
        const topo = el('span'); topo.append(el('strong', '', hhmm(s) + ' ' + i.cliente));
        b.append(topo); if (i.minutos >= 45) b.append(el('span', '', i.servico));
        b.onclick = () => detalhar(i);
        col.append(b); return [b, f];
      });
      if (faixas.length > 1) for (const [b, f] of blocos) { b.style.left = f * 100 / faixas.length + '%'; b.style.right = 'auto'; b.style.width = 100 / faixas.length + '%'; }
      g.append(col);
    }
    $('grade').replaceChildren(g);
  }

  const horario = i => hhmm(min(i.hora)) + ' às ' + hhmm(min(i.hora) + i.minutos);
  function linha(i) {
    const b = el('button', 'lin'), q = el('span'), c = el('span'), s = el('span');
    b.type = 'button';
    q.append(el('b', '', fCurto.format(data(i.dia))), el('small', '', horario(i)));
    c.append(el('b', '', i.cliente), el('small', '', fone(i.telefone)));
    s.append(el('span', '', i.servico), el('small', '', 'Pelo ' + i.origem));
    b.append(q, c, s, el('span', 'st st--' + i.status, NOMES[i.status]));
    b.onclick = () => detalhar(i);
    return b;
  }

  function detalhar(i) {
    const dl = el('dl', 'det'), acoes = el('div', 'acoes'), aviso = el('p', 'aviso aviso--erro');
    const estado = el('span', 'st st--' + i.status, NOMES[i.status]);
    for (const [t, v] of [['Cliente', i.cliente], ['WhatsApp', fone(i.telefone)], ['Procedimento', i.servico], ['Dia', fDia.format(data(i.dia))], ['Horário', horario(i)], ['Origem', i.origem], ['Status', estado]]) {
      const dd = el('dd'); dd.append(v); dl.append(el('dt', '', t), dd);
    }
    aviso.hidden = true; aviso.setAttribute('role', 'status');
    const mudar = async status => {
      acoes.querySelectorAll('button').forEach(b => b.disabled = true);
      try {
        const r = await rpc('agenda_mudar_status', { p_id: i.id, p_status: status });
        $('detalhes').close(); await carregar();
        avisar('aviso', r.ok ? (status === 'confirmado' ? 'Agendamento confirmado.' : 'Agendamento cancelado. O horário voltou a ficar livre.') : 'Este agendamento já tinha sido alterado em outro aparelho.', !r.ok);
      } catch {
        acoes.querySelectorAll('button').forEach(b => b.disabled = false);
        aviso.textContent = 'Não consegui salvar. Confira a internet e tente de novo.'; aviso.hidden = false;
      }
    };
    if (i.status === 'pendente') { const b = el('button', 'botao', 'Confirmar'); b.type = 'button'; b.onclick = () => mudar('confirmado'); acoes.append(b); }
    if (i.status !== 'cancelado') {
      const b = el('button', 'botao botao--claro', 'Cancelar horário'); b.type = 'button';
      b.onclick = () => { if (b.dataset.certeza) mudar('cancelado'); else { b.dataset.certeza = '1'; b.textContent = 'Sim, cancelar mesmo'; } };
      acoes.append(b);
    }
    const w = el('a', 'botao botao--claro', 'Chamar no WhatsApp');
    w.href = 'https://wa.me/55' + i.telefone; w.target = '_blank'; w.rel = 'noopener noreferrer'; acoes.append(w);
    $('detCorpo').replaceChildren(dl, acoes, aviso);
    $('detalhes').showModal();
  }

  // ===== Cadastro manual =====
  const fm = $('formManual'); let vezHoras = 0;
  async function horasManual() {
    const minha = ++vezHoras, s = fm.elements.hora, antes = s.value;
    s.replaceChildren(new Option('Carregando...', ''));
    let v; try { v = fm.elements.dia.value ? await api.rpc('agenda_horarios', { p_servico: fm.elements.servico.value, p_dia: fm.elements.dia.value }) : []; } catch { v = null; }
    if (minha !== vezHoras) return;
    s.replaceChildren(new Option(!v ? 'Erro ao carregar' : v.length ? 'Selecione' : 'Sem horários', ''), ...(v || []).map(h => new Option(h, h)));
    if (v && v.includes(antes)) s.value = antes;
  }
  $('novo').onclick = () => {
    const hoje = hojeClinica();
    fm.reset(); avisar('avisoManual');
    fm.elements.dia.min = hoje; fm.elements.dia.max = soma(hoje, 90);
    fm.elements.dia.value = ativo >= hoje ? ativo : hoje;
    $('manual').showModal(); horasManual();
  };
  fm.elements.dia.onchange = fm.elements.servico.onchange = horasManual;
  fm.addEventListener('submit', async e => {
    e.preventDefault();
    const b = fm.querySelector('.botao'), f = new FormData(fm), dia = f.get('dia');
    if (b.disabled) return;
    b.disabled = true; avisar('avisoManual');
    try {
      const r = await rpc('agenda_registrar', { p_servico: f.get('servico'), p_dia: dia, p_hora: f.get('hora'), p_cliente: f.get('nome'), p_telefone: f.get('fone') });
      if (r.ok) {
        $('manual').close(); filtro = $('filtro').value = 'todos';
        ir(dia); await carregar(); avisar('aviso', 'Agendamento salvo e confirmado.');
      } else { avisar('avisoManual', api.erros[r.erro] || 'Não foi possível salvar.', true); if (r.erro === 'horario') horasManual(); }
    } catch { avisar('avisoManual', 'Não tive resposta do servidor. Confira a agenda antes de salvar de novo.', true); carregar(); }
    b.disabled = false;
  });

  // ===== Controles =====
  const pulaMes = n => { const d = data(ativo); ir(iso(new Date(d.getFullYear(), d.getMonth() + n, 1, 12))); };
  $('mesAntes').onclick = () => pulaMes(-1);
  $('mesDepois').onclick = () => pulaMes(1);
  const pula = n => modo === 'lista' ? pulaMes(n) : ir(soma(ativo, n * (modo === 'semana' ? 7 : 1)));
  $('antes').onclick = () => pula(-1);
  $('depois').onclick = () => pula(1);
  $('hoje').onclick = () => { if (soPendentes) modo = 'dia'; ir(hojeClinica()); };
  $('alerta').onclick = () => { soPendentes = true; modo = 'lista'; avisar('aviso'); pintar(); };
  $('filtro').onchange = e => { filtro = e.target.value; soPendentes = false; pintar(); };
  document.querySelectorAll('[data-modo]').forEach(b => b.onclick = () => { modo = b.dataset.modo; soPendentes = false; pintar(); });
  document.querySelectorAll('[data-fechar]').forEach(b => b.onclick = () => b.closest('dialog').close());

  // ===== Início =====
  if (!api.ligada) { $('login').hidden = false; $('formLogin').querySelector('button').disabled = true; avisar('avisoLogin', 'A agenda ainda não foi ligada ao banco de dados.', true); }
  else if (lerSessao()) abrir().catch(() => { if (lerSessao()) { $('login').hidden = false; avisar('avisoLogin', 'Não consegui abrir a agenda. Confira a internet e recarregue a página.', true); } });
  else $('login').hidden = false;
})();
