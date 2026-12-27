'use strict';
// Formulário de agendamento do site. Só aparece se o banco estiver configurado e respondendo;
// caso contrário os botões continuam levando ao WhatsApp.
(async () => {
  const api = window.AgendaApi, caixa = document.getElementById('agendar');
  if (!api || !api.ligada || !caixa) return;
  let info;
  try { info = await api.rpc('agenda_info'); } catch { return; }
  if (!info || !info.servicos.length || !info.expediente.length) return;

  const { el, data } = api, form = caixa.querySelector('form'), lista = caixa.querySelector('.ag__servicos'),
    horas = caixa.querySelector('.ag__horas'), aviso = caixa.querySelector('.ag__aviso'), botao = form.querySelector('.ag__enviar');
  const porExtenso = new Intl.DateTimeFormat('pt-BR', { weekday: 'long', day: 'numeric', month: 'long' });
  const servico = () => form.elements.servico.value;
  let vez = 0;

  const avisar = (texto = '', erro = false) => {
    aviso.textContent = texto; aviso.hidden = !texto; aviso.classList.toggle('ag__aviso--erro', erro);
  };

  info.servicos.forEach((s, i) => {
    const l = el('label', 'ag__servico'), r = el('input'), t = el('span', '', s.nome);
    r.type = 'radio'; r.name = 'servico'; r.value = s.id; r.checked = i === 0;
    t.append(el('small', '', s.minutos + ' min'));
    l.append(r, t); lista.append(l);
  });
  form.elements.dia.min = info.hoje;
  form.elements.dia.max = info.ate;

  async function mostrarHoras() {
    const minha = ++vez, dia = form.elements.dia.value;
    if (!dia) { horas.replaceChildren(el('p', 'ag__vazio', 'Escolha uma data para ver os horários.')); return; }
    horas.setAttribute('aria-busy', 'true');
    let vagas;
    try { vagas = await api.rpc('agenda_horarios', { p_servico: servico(), p_dia: dia }); }
    catch { vagas = null; }
    if (minha !== vez) return;
    horas.removeAttribute('aria-busy');
    if (!vagas) return horas.replaceChildren(el('p', 'ag__vazio', 'Não consegui carregar os horários. Tente de novo ou chame no WhatsApp.'));
    if (!vagas.length) return horas.replaceChildren(el('p', 'ag__vazio', 'Sem horários livres nesta data. Escolha outro dia.'));
    horas.replaceChildren(...vagas.map(h => {
      const l = el('label', 'ag__hora'), r = el('input');
      r.type = 'radio'; r.name = 'hora'; r.value = h; r.required = true;
      l.append(r, el('span', '', h));
      return l;
    }));
  }

  lista.addEventListener('change', () => { avisar(); mostrarHoras(); });
  form.elements.dia.addEventListener('change', () => { avisar(); mostrarHoras(); });
  form.addEventListener('submit', async e => {
    e.preventDefault();
    if (botao.disabled) return;
    const f = new FormData(form), dia = f.get('dia'), hora = f.get('hora');
    if (!hora) return avisar('Escolha um dos horários livres.', true);
    botao.disabled = true; avisar();
    try {
      const r = await api.rpc('agenda_pedir', { p_servico: f.get('servico'), p_dia: dia, p_hora: hora, p_cliente: f.get('nome'), p_telefone: f.get('fone') });
      if (r.ok) {
        form.elements.nome.value = ''; form.elements.fone.value = '';
        avisar('Pedido enviado para ' + porExtenso.format(data(dia)) + ', às ' + hora + '. Agora é só aguardar: a clínica confirma pelo WhatsApp.');
        mostrarHoras();
      } else {
        avisar(api.erros[r.erro] || 'Não foi possível enviar o pedido.', true);
        if (r.erro === 'horario') mostrarHoras();
      }
    } catch {
      avisar('Não tive resposta do servidor. Antes de enviar de novo, confira com a clínica pelo WhatsApp se o pedido chegou.', true);
      mostrarHoras();
    }
    botao.disabled = false;
    aviso.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  });

  caixa.hidden = false;
  document.body.classList.add('com-agenda');
  document.querySelectorAll('.cb__cta,.hx__cta').forEach(a => {
    a.href = '#agendar'; a.removeAttribute('target'); a.removeAttribute('rel');
  });
  if (location.hash === '#agendar') caixa.scrollIntoView();
  try { form.elements.dia.value = await api.rpc('agenda_proximo_dia', { p_servico: servico() }) || info.hoje; }
  catch { form.elements.dia.value = info.hoje; }
  mostrarHoras();
})();
