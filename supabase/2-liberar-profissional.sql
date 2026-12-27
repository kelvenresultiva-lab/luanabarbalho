-- LIBERAR O PAINEL PARA A PROFISSIONAL
-- Antes: Authentication > Users > Add user > Create new user (com "Auto Confirm User" marcado).
-- Depois: troque o e-mail abaixo pelo mesmo e-mail e rode.
with nova as (
  insert into public.agenda_profissionais (user_id)
  select id from auth.users where lower(email) = lower('EMAIL-DA-LUANA@AQUI.COM')
  on conflict do nothing returning 1
)
select count(*) as liberadas_agora from nova;
