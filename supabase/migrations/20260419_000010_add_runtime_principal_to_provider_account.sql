alter table app.provider_account
  add column if not exists runtime_principal_type_code text null,
  add column if not exists runtime_principal_value text null;

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conname = 'provider_account_runtime_principal_type_chk'
      and conrelid = 'app.provider_account'::regclass
  ) then
    alter table app.provider_account
      add constraint provider_account_runtime_principal_type_chk
      check (
        runtime_principal_type_code is null
        or runtime_principal_type_code in ('GOOGLE_EMAIL')
      );
  end if;
end;
$$;

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conname = 'provider_account_runtime_principal_pair_chk'
      and conrelid = 'app.provider_account'::regclass
  ) then
    alter table app.provider_account
      add constraint provider_account_runtime_principal_pair_chk
      check (
        (runtime_principal_type_code is null and runtime_principal_value is null)
        or (
          runtime_principal_type_code is not null
          and runtime_principal_value is not null
          and char_length(btrim(runtime_principal_value)) > 0
        )
      );
  end if;
end;
$$;

create unique index if not exists provider_account_runtime_principal_udx
  on app.provider_account (
    provider_code,
    model_code,
    runtime_principal_type_code,
    lower(runtime_principal_value)
  )
  where runtime_principal_type_code is not null
    and runtime_principal_value is not null;

create or replace function app.fn_account_upsert(
  p_label text,
  p_code text default null,
  p_provider_code text default 'VEO',
  p_model_code text default 'VEO_3',
  p_status_code text default 'ACTIVE',
  p_cookie_value text default null,
  p_runtime_principal_type_code text default null,
  p_runtime_principal_value text default null,
  p_cookie_status_code text default 'MISSING',
  p_max_video_concurrency integer default 1
)
returns table (
  id uuid,
  code text,
  provider_code text,
  model_code text,
  label text,
  status_code text,
  cookie_status_code text,
  max_video_concurrency integer
)
language plpgsql
set search_path = ''
as $$
declare
  v_code text;
  v_runtime_principal_type_code text;
  v_runtime_principal_value text;
begin
  v_code := case
    when p_code is null or btrim(p_code) = '' then null
    else upper(btrim(p_code))
  end;

  v_runtime_principal_type_code := case
    when p_runtime_principal_type_code is null or btrim(p_runtime_principal_type_code) = '' then null
    else upper(btrim(p_runtime_principal_type_code))
  end;

  v_runtime_principal_value := case
    when p_runtime_principal_value is null or btrim(p_runtime_principal_value) = '' then null
    else lower(btrim(p_runtime_principal_value))
  end;

  if v_code is null then
    insert into app.provider_account (
      provider_code,
      model_code,
      label,
      status_code,
      cookie_value,
      runtime_principal_type_code,
      runtime_principal_value,
      cookie_status_code,
      max_video_concurrency
    )
    values (
      upper(btrim(p_provider_code)),
      upper(btrim(p_model_code)),
      btrim(p_label),
      upper(btrim(p_status_code)),
      p_cookie_value,
      v_runtime_principal_type_code,
      v_runtime_principal_value,
      upper(btrim(p_cookie_status_code)),
      greatest(p_max_video_concurrency, 0)
    )
    returning
      provider_account.id,
      provider_account.code,
      provider_account.provider_code,
      provider_account.model_code,
      provider_account.label,
      provider_account.status_code,
      provider_account.cookie_status_code,
      provider_account.max_video_concurrency
    into id, code, provider_code, model_code, label, status_code, cookie_status_code, max_video_concurrency;

    return next;
    return;
  end if;

  update app.provider_account
  set
    provider_code = upper(btrim(p_provider_code)),
    model_code = upper(btrim(p_model_code)),
    label = btrim(p_label),
    status_code = upper(btrim(p_status_code)),
    cookie_value = p_cookie_value,
    runtime_principal_type_code = v_runtime_principal_type_code,
    runtime_principal_value = v_runtime_principal_value,
    cookie_status_code = upper(btrim(p_cookie_status_code)),
    max_video_concurrency = greatest(p_max_video_concurrency, 0)
  where provider_account.code = v_code
  returning
    provider_account.id,
    provider_account.code,
    provider_account.provider_code,
    provider_account.model_code,
    provider_account.label,
    provider_account.status_code,
    provider_account.cookie_status_code,
    provider_account.max_video_concurrency
  into id, code, provider_code, model_code, label, status_code, cookie_status_code, max_video_concurrency;

  if id is null then
    raise exception 'Unknown account code: %', v_code;
  end if;

  return next;
end;
$$;
