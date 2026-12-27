-- AGENDA DA CLÍNIC LUANA BARBALHO
-- Rodar inteiro no SQL Editor do Supabase. Pode ser rodado de novo sem perder dados.

create table if not exists public.agenda_servicos (
  id text primary key,
  nome text not null,
  minutos int not null check (minutos between 5 and 480),
  ordem int not null default 0,
  ativo boolean not null default true
);

-- dia_semana: 0 = domingo, 1 = segunda ... 6 = sábado. Uma linha por turno.
create table if not exists public.agenda_expediente (
  dia_semana int not null check (dia_semana between 0 and 6),
  abre time not null,
  fecha time not null,
  primary key (dia_semana, abre),
  check (fecha > abre)
);

create table if not exists public.agenda_profissionais (
  user_id uuid primary key references auth.users (id) on delete cascade
);

-- dia e hora são sempre o horário local da clínica (America/Sao_Paulo).
create table if not exists public.agendamentos (
  id uuid primary key default gen_random_uuid(),
  servico_id text not null references public.agenda_servicos (id),
  servico text not null,
  minutos int not null check (minutos between 5 and 480),
  dia date not null,
  hora time not null,
  cliente text not null check (char_length(cliente) between 2 and 70),
  telefone text not null check (telefone ~ '^[0-9]{10,11}$'),
  status text not null default 'pendente' check (status in ('pendente', 'confirmado', 'cancelado')),
  origem text not null check (origem in ('Site', 'WhatsApp')),
  criado_em timestamptz not null default now(),
  periodo tsrange not null generated always as
    (tsrange(dia + hora, dia + hora + minutos * interval '1 minute')) stored,
  -- Trava final contra sobreposição, vale mesmo com dois envios no mesmo instante.
  constraint agendamentos_sem_sobreposicao
    exclude using gist (periodo with &&) where (status <> 'cancelado')
);
create index if not exists agendamentos_dia on public.agendamentos (dia, hora);

-- ===== Acesso: ninguém lê nem grava direto; só a profissional lê os agendamentos =====
alter table public.agenda_servicos enable row level security;
alter table public.agenda_expediente enable row level security;
alter table public.agenda_profissionais enable row level security;
alter table public.agendamentos enable row level security;
revoke all on public.agenda_servicos, public.agenda_expediente, public.agenda_profissionais, public.agendamentos
  from public, anon, authenticated;

create or replace function public.agenda_e_profissional() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.agenda_profissionais where user_id = auth.uid());
$$;

grant select on public.agendamentos to authenticated;
drop policy if exists agendamentos_leitura on public.agendamentos;
create policy agendamentos_leitura on public.agendamentos for select to authenticated
  using ((select public.agenda_e_profissional()));

-- ===== Consultas públicas: serviços e horários livres, sem dados de clientes =====
create or replace function public.agenda_info() returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'hoje', (now() at time zone 'America/Sao_Paulo')::date,
    'ate', (now() at time zone 'America/Sao_Paulo')::date + 90,
    'servicos', (select coalesce(jsonb_agg(jsonb_build_object('id', id, 'nome', nome, 'minutos', minutos) order by ordem, nome), '[]')
                 from public.agenda_servicos where ativo),
    'expediente', (select coalesce(jsonb_agg(jsonb_build_object('dia', dia_semana,
                     'abre', to_char(abre, 'HH24:MI'), 'fecha', to_char(fecha, 'HH24:MI')) order by dia_semana, abre), '[]')
                   from public.agenda_expediente));
$$;

create or replace function public.agenda_horarios(p_servico text, p_dia date) returns setof text
language sql stable security definer set search_path = '' as $$
  select to_char(t.inicio, 'HH24:MI')
  from public.agenda_servicos s
  join public.agenda_expediente e on e.dia_semana = extract(dow from p_dia)
  cross join lateral generate_series(p_dia + e.abre,
    p_dia + e.fecha - s.minutos * interval '1 minute', interval '30 minutes') as t(inicio)
  where s.id = p_servico and s.ativo
    and p_dia <= (now() at time zone 'America/Sao_Paulo')::date + 90
    and t.inicio > now() at time zone 'America/Sao_Paulo'
    and not exists (
      select 1 from public.agendamentos a
      where a.status <> 'cancelado'
        and a.periodo && tsrange(t.inicio, t.inicio + s.minutos * interval '1 minute'))
  order by t.inicio;
$$;

create or replace function public.agenda_proximo_dia(p_servico text) returns date
language sql stable security definer set search_path = '' as $$
  select d::date
  from generate_series(0, 90) n
  cross join lateral (select (now() at time zone 'America/Sao_Paulo')::date + n as d) x
  where exists (select 1 from public.agenda_horarios(p_servico, x.d))
  order by n limit 1;
$$;

-- ===== Gravação =====
-- Interna: valida tudo e grava. Não é acessível pela internet.
create or replace function public.agenda_criar(p_servico text, p_dia date, p_hora text, p_cliente text,
  p_telefone text, p_status text, p_origem text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_nome text := regexp_replace(btrim(coalesce(p_cliente, '')), '\s+', ' ', 'g');
  v_fone text := regexp_replace(coalesce(p_telefone, ''), '\D', '', 'g');
  v_id uuid;
begin
  if char_length(v_fone) in (12, 13) and left(v_fone, 2) = '55' then v_fone := substr(v_fone, 3); end if;
  if char_length(v_nome) not between 2 and 70 then return jsonb_build_object('ok', false, 'erro', 'nome'); end if;
  if v_fone !~ '^[1-9][0-9]{9,10}$' then return jsonb_build_object('ok', false, 'erro', 'telefone'); end if;
  if p_hora is null or not exists (select 1 from public.agenda_horarios(p_servico, p_dia) h where h = p_hora) then
    return jsonb_build_object('ok', false, 'erro', 'horario');
  end if;
  insert into public.agendamentos (servico_id, servico, minutos, dia, hora, cliente, telefone, status, origem)
  select id, nome, minutos, p_dia, p_hora::time, v_nome, v_fone, p_status, p_origem
  from public.agenda_servicos where id = p_servico
  returning id into v_id;
  return jsonb_build_object('ok', true, 'id', v_id);
exception when exclusion_violation then
  return jsonb_build_object('ok', false, 'erro', 'horario');
end;
$$;

-- Pública: a cliente pede, sempre como pendente. Limites contra abuso:
-- 3 pedidos em aberto por WhatsApp e 30 pedidos pelo site por hora.
create or replace function public.agenda_pedir(p_servico text, p_dia date, p_hora text, p_cliente text, p_telefone text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_fone text := right(regexp_replace(coalesce(p_telefone, ''), '\D', '', 'g'), 11);
begin
  perform pg_advisory_xact_lock(hashtext('agenda_pedir'));
  if (select count(*) from public.agendamentos where status = 'pendente' and origem = 'Site'
        and right(telefone, 8) = right(v_fone, 8)
        and dia >= (now() at time zone 'America/Sao_Paulo')::date) >= 3
     or (select count(*) from public.agendamentos where origem = 'Site'
        and criado_em > now() - interval '1 hour') >= 30 then
    return jsonb_build_object('ok', false, 'erro', 'limite');
  end if;
  -- O id do agendamento não volta para o site.
  return public.agenda_criar(p_servico, p_dia, p_hora, p_cliente, p_telefone, 'pendente', 'Site') - 'id';
end;
$$;

-- Painel: horário combinado pelo WhatsApp, já confirmado.
create or replace function public.agenda_registrar(p_servico text, p_dia date, p_hora text, p_cliente text, p_telefone text)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  if not public.agenda_e_profissional() then raise insufficient_privilege using message = 'sem acesso'; end if;
  return public.agenda_criar(p_servico, p_dia, p_hora, p_cliente, p_telefone, 'confirmado', 'WhatsApp');
end;
$$;

-- Painel: pendente vira confirmado ou cancelado; confirmado vira cancelado. Cancelado não volta.
create or replace function public.agenda_mudar_status(p_id uuid, p_status text) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  if not public.agenda_e_profissional() then raise insufficient_privilege using message = 'sem acesso'; end if;
  update public.agendamentos set status = p_status
  where id = p_id and ((p_status = 'confirmado' and status = 'pendente')
                    or (p_status = 'cancelado' and status in ('pendente', 'confirmado')));
  return jsonb_build_object('ok', found);
end;
$$;

revoke all on function public.agenda_e_profissional(), public.agenda_info(), public.agenda_horarios(text, date),
  public.agenda_proximo_dia(text), public.agenda_criar(text, date, text, text, text, text, text),
  public.agenda_pedir(text, date, text, text, text), public.agenda_registrar(text, date, text, text, text),
  public.agenda_mudar_status(uuid, text) from public, anon, authenticated;
grant execute on function public.agenda_info(), public.agenda_horarios(text, date), public.agenda_proximo_dia(text),
  public.agenda_pedir(text, date, text, text, text) to anon, authenticated;
grant execute on function public.agenda_e_profissional(), public.agenda_registrar(text, date, text, text, text),
  public.agenda_mudar_status(uuid, text) to authenticated;

-- ===== Dados iniciais: CONFERIR DURAÇÕES E EXPEDIENTE COM A LUANA =====
-- Depois dá para mudar em Table Editor > agenda_servicos e agenda_expediente.
insert into public.agenda_servicos (id, nome, minutos, ordem) values
  ('avaliacao', 'Avaliação', 30, 1),
  ('facial', 'Estética regenerativa facial', 60, 2),
  ('diastase', 'Tratamento de diástase', 60, 3),
  ('emagrecimento', 'Emagrecimento e contorno', 60, 4),
  ('drenagem', 'Drenagem Musa', 60, 5),
  ('laser', 'Depilação a laser Hakon 4D', 60, 6),
  ('capilar', 'Tratamento capilar', 60, 7)
on conflict (id) do nothing;

insert into public.agenda_expediente (dia_semana, abre, fecha)
select d, t.abre, t.fecha
from generate_series(1, 5) d, (values (time '09:00', time '12:00'), (time '13:00', time '18:00')) t(abre, fecha)
where not exists (select 1 from public.agenda_expediente);

notify pgrst, 'reload schema';
select 'agenda pronta' as resultado, (select count(*) from public.agenda_servicos) as servicos,
  (select count(*) from public.agenda_expediente) as turnos;
