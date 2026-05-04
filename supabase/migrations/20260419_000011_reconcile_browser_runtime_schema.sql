create extension if not exists pg_cron with schema pg_catalog;

grant usage on schema cron to postgres;
grant all privileges on all tables in schema cron to postgres;

create sequence if not exists app.seq_browser_runtime_source_code start with 1 increment by 1;
create sequence if not exists app.seq_browser_runtime_session_code start with 1 increment by 1;

alter table app.provider_account
  add column if not exists runtime_status_code text not null default 'UNBOUND',
  add column if not exists runtime_last_seen_at timestamptz null,
  add column if not exists runtime_last_source_key text null,
  add column if not exists runtime_last_error_code text null,
  add column if not exists runtime_last_error_message text null;

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conname = 'provider_account_runtime_status_chk'
      and conrelid = 'app.provider_account'::regclass
  ) then
    alter table app.provider_account
      add constraint provider_account_runtime_status_chk
      check (runtime_status_code in ('UNBOUND', 'READY', 'STALE', 'ERROR'));
  end if;
end;
$$;

create index if not exists provider_account_runtime_lookup_idx
  on app.provider_account (provider_code, model_code, status_code, runtime_status_code);

create index if not exists provider_account_runtime_principal_idx
  on app.provider_account (provider_code, model_code, runtime_principal_type_code, runtime_principal_value);

create table if not exists app.browser_runtime_source (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,
  runtime_source_key text not null unique,
  browser_id text not null,
  tab_id text null,
  provider_code text not null,
  model_code text not null,
  logged_in_email text null,
  page_kind_code text not null default 'UNKNOWN',
  page_url text null,
  status_code text not null default 'ONLINE',
  busy boolean not null default false,
  last_heartbeat_at timestamptz not null default timezone('utc', now()),
  last_snapshot_at timestamptz null,
  last_error_code text null,
  last_error_message text null,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  constraint browser_runtime_source_code_format_chk check (code ~ '^BRS[0-9]{8}$'),
  constraint browser_runtime_source_runtime_key_chk check (char_length(btrim(runtime_source_key)) > 0),
  constraint browser_runtime_source_browser_chk check (char_length(btrim(browser_id)) > 0),
  constraint browser_runtime_source_provider_chk check (provider_code ~ '^[A-Z][A-Z0-9_]{1,31}$'),
  constraint browser_runtime_source_model_chk check (model_code ~ '^[A-Z][A-Z0-9_]{1,63}$'),
  constraint browser_runtime_source_page_kind_chk check (page_kind_code in ('FLOW', 'IMAGE_FX', 'UNKNOWN')),
  constraint browser_runtime_source_status_chk check (status_code in ('ONLINE', 'STALE', 'ERROR'))
);

create index if not exists browser_runtime_source_lookup_idx
  on app.browser_runtime_source (
    provider_code,
    model_code,
    logged_in_email,
    status_code,
    busy,
    last_heartbeat_at desc
  );

create index if not exists browser_runtime_source_freshness_idx
  on app.browser_runtime_source (last_heartbeat_at desc, last_snapshot_at desc);

create table if not exists app.browser_runtime_session (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,
  runtime_source_code text not null,
  runtime_source_key text not null unique,
  provider_code text not null,
  model_code text not null,
  logged_in_email text null,
  cookie_value text not null,
  access_token text not null,
  headers_json jsonb not null default '{}'::jsonb,
  user_agent text null,
  snapshot_at timestamptz not null,
  expires_at timestamptz not null,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  constraint browser_runtime_session_code_format_chk check (code ~ '^BRT[0-9]{8}$'),
  constraint browser_runtime_session_source_code_chk check (runtime_source_code ~ '^BRS[0-9]{8}$'),
  constraint browser_runtime_session_provider_chk check (provider_code ~ '^[A-Z][A-Z0-9_]{1,31}$'),
  constraint browser_runtime_session_model_chk check (model_code ~ '^[A-Z][A-Z0-9_]{1,63}$'),
  constraint browser_runtime_session_cookie_chk check (char_length(btrim(cookie_value)) > 0),
  constraint browser_runtime_session_access_token_chk check (char_length(btrim(access_token)) > 0),
  constraint browser_runtime_session_headers_json_chk check (jsonb_typeof(headers_json) = 'object')
);

create index if not exists browser_runtime_session_lookup_idx
  on app.browser_runtime_session (
    provider_code,
    model_code,
    logged_in_email,
    expires_at desc,
    snapshot_at desc
  );

create index if not exists browser_runtime_session_expiry_idx
  on app.browser_runtime_session (expires_at);

drop trigger if exists browser_runtime_source_assign_code_trg on app.browser_runtime_source;
create trigger browser_runtime_source_assign_code_trg
before insert on app.browser_runtime_source
for each row
execute function app.fn_assign_code_from_sequence('app.seq_browser_runtime_source_code', 'BRS');

drop trigger if exists browser_runtime_source_set_updated_at_trg on app.browser_runtime_source;
create trigger browser_runtime_source_set_updated_at_trg
before update on app.browser_runtime_source
for each row
execute function app.fn_set_updated_at();

drop trigger if exists browser_runtime_session_assign_code_trg on app.browser_runtime_session;
create trigger browser_runtime_session_assign_code_trg
before insert on app.browser_runtime_session
for each row
execute function app.fn_assign_code_from_sequence('app.seq_browser_runtime_session_code', 'BRT');

drop trigger if exists browser_runtime_session_set_updated_at_trg on app.browser_runtime_session;
create trigger browser_runtime_session_set_updated_at_trg
before update on app.browser_runtime_session
for each row
execute function app.fn_set_updated_at();

create or replace function app.fn_account_sync_runtime_status(
  p_provider_code text default null,
  p_model_code text default null,
  p_runtime_principal_type_code text default null,
  p_runtime_principal_value text default null
)
returns table (
  account_code text,
  runtime_status_code text,
  runtime_last_seen_at timestamptz,
  runtime_last_source_key text
)
language plpgsql
set search_path = ''
as $$
declare
  v_provider_code text := case when p_provider_code is null or btrim(p_provider_code) = '' then null else upper(btrim(p_provider_code)) end;
  v_model_code text := case when p_model_code is null or btrim(p_model_code) = '' then null else upper(btrim(p_model_code)) end;
  v_principal_type_code text := case when p_runtime_principal_type_code is null or btrim(p_runtime_principal_type_code) = '' then null else upper(btrim(p_runtime_principal_type_code)) end;
  v_principal_value text := case when p_runtime_principal_value is null or btrim(p_runtime_principal_value) = '' then null else lower(btrim(p_runtime_principal_value)) end;
begin
  return query
  with candidate_accounts as (
    select
      pa.id,
      pa.code,
      pa.provider_code,
      pa.model_code,
      pa.runtime_principal_type_code,
      pa.runtime_principal_value
    from app.provider_account pa
    where (v_provider_code is null or pa.provider_code = v_provider_code)
      and (v_model_code is null or pa.model_code = v_model_code)
      and (v_principal_type_code is null or pa.runtime_principal_type_code = v_principal_type_code)
      and (v_principal_value is null or lower(coalesce(pa.runtime_principal_value, '')) = v_principal_value)
  ),
  ready_runtime as (
    select
      ca.code as account_code,
      src.runtime_source_key,
      src.last_heartbeat_at,
      src.last_error_code,
      src.last_error_message,
      sess.snapshot_at,
      row_number() over (
        partition by ca.code
        order by sess.snapshot_at desc, src.last_heartbeat_at desc
      ) as rn
    from candidate_accounts ca
    join app.browser_runtime_source src
      on src.provider_code = ca.provider_code
     and src.model_code = ca.model_code
     and lower(coalesce(src.logged_in_email, '')) = lower(coalesce(ca.runtime_principal_value, ''))
    join app.browser_runtime_session sess
      on sess.runtime_source_code = src.code
     and sess.expires_at > timezone('utc', now())
    where src.status_code = 'ONLINE'
      and coalesce(src.last_heartbeat_at, '-infinity'::timestamptz) > timezone('utc', now()) - interval '45 seconds'
  ),
  recent_source as (
    select
      ca.code as account_code,
      src.runtime_source_key,
      src.last_heartbeat_at,
      src.last_error_code,
      src.last_error_message,
      src.status_code,
      row_number() over (
        partition by ca.code
        order by src.last_heartbeat_at desc nulls last, src.updated_at desc
      ) as rn
    from candidate_accounts ca
    join app.browser_runtime_source src
      on src.provider_code = ca.provider_code
     and src.model_code = ca.model_code
     and lower(coalesce(src.logged_in_email, '')) = lower(coalesce(ca.runtime_principal_value, ''))
  ),
  updated as (
    update app.provider_account pa
    set
      runtime_status_code = case
        when pa.runtime_principal_type_code is null or pa.runtime_principal_value is null then 'UNBOUND'
        when rr.account_code is not null then 'READY'
        when rs.account_code is not null and rs.status_code = 'ERROR' then 'ERROR'
        when rs.account_code is not null then 'STALE'
        else 'STALE'
      end,
      runtime_last_seen_at = case
        when rr.account_code is not null then rr.last_heartbeat_at
        else rs.last_heartbeat_at
      end,
      runtime_last_source_key = coalesce(rr.runtime_source_key, rs.runtime_source_key),
      runtime_last_error_code = case
        when rr.account_code is not null then null
        when pa.runtime_principal_type_code is null or pa.runtime_principal_value is null then null
        else rs.last_error_code
      end,
      runtime_last_error_message = case
        when rr.account_code is not null then null
        when pa.runtime_principal_type_code is null or pa.runtime_principal_value is null then null
        else rs.last_error_message
      end
    from candidate_accounts ca
    left join (
      select *
      from ready_runtime
      where rn = 1
    ) rr
      on rr.account_code = ca.code
    left join (
      select *
      from recent_source
      where rn = 1
    ) rs
      on rs.account_code = ca.code
    where pa.id = ca.id
    returning
      pa.code,
      pa.runtime_status_code,
      pa.runtime_last_seen_at,
      pa.runtime_last_source_key
  )
  select
    updated.code,
    updated.runtime_status_code,
    updated.runtime_last_seen_at,
    updated.runtime_last_source_key
  from updated;
end;
$$;

create or replace function app.fn_browser_runtime_source_upsert(
  p_runtime_source_key text,
  p_browser_id text,
  p_tab_id text default null,
  p_provider_code text default 'VEO',
  p_model_code text default 'VEO_3',
  p_logged_in_email text default null,
  p_page_kind_code text default 'UNKNOWN',
  p_page_url text default null,
  p_busy boolean default false,
  p_status_code text default 'ONLINE',
  p_last_error_code text default null,
  p_last_error_message text default null,
  p_last_heartbeat_at timestamptz default timezone('utc', now()),
  p_last_snapshot_at timestamptz default null
)
returns table (
  source_id uuid,
  source_code text,
  runtime_source_key text,
  status_code text,
  last_heartbeat_at timestamptz,
  last_snapshot_at timestamptz
)
language plpgsql
set search_path = ''
as $$
begin
  insert into app.browser_runtime_source (
    runtime_source_key,
    browser_id,
    tab_id,
    provider_code,
    model_code,
    logged_in_email,
    page_kind_code,
    page_url,
    busy,
    status_code,
    last_error_code,
    last_error_message,
    last_heartbeat_at,
    last_snapshot_at
  )
  values (
    btrim(p_runtime_source_key),
    btrim(p_browser_id),
    case when p_tab_id is null or btrim(p_tab_id) = '' then null else btrim(p_tab_id) end,
    upper(btrim(p_provider_code)),
    upper(btrim(p_model_code)),
    case when p_logged_in_email is null or btrim(p_logged_in_email) = '' then null else lower(btrim(p_logged_in_email)) end,
    upper(btrim(p_page_kind_code)),
    case when p_page_url is null or btrim(p_page_url) = '' then null else btrim(p_page_url) end,
    coalesce(p_busy, false),
    upper(btrim(p_status_code)),
    case when p_last_error_code is null or btrim(p_last_error_code) = '' then null else upper(btrim(p_last_error_code)) end,
    case when p_last_error_message is null or btrim(p_last_error_message) = '' then null else btrim(p_last_error_message) end,
    coalesce(p_last_heartbeat_at, timezone('utc', now())),
    p_last_snapshot_at
  )
  on conflict (runtime_source_key)
  do update
  set
    browser_id = excluded.browser_id,
    tab_id = excluded.tab_id,
    provider_code = excluded.provider_code,
    model_code = excluded.model_code,
    logged_in_email = excluded.logged_in_email,
    page_kind_code = excluded.page_kind_code,
    page_url = excluded.page_url,
    busy = excluded.busy,
    status_code = excluded.status_code,
    last_error_code = excluded.last_error_code,
    last_error_message = excluded.last_error_message,
    last_heartbeat_at = excluded.last_heartbeat_at,
    last_snapshot_at = coalesce(excluded.last_snapshot_at, app.browser_runtime_source.last_snapshot_at)
  returning
    browser_runtime_source.id,
    browser_runtime_source.code,
    browser_runtime_source.runtime_source_key,
    browser_runtime_source.status_code,
    browser_runtime_source.last_heartbeat_at,
    browser_runtime_source.last_snapshot_at
  into source_id, source_code, runtime_source_key, status_code, last_heartbeat_at, last_snapshot_at;

  perform app.fn_account_sync_runtime_status(
    upper(btrim(p_provider_code)),
    upper(btrim(p_model_code)),
    'GOOGLE_EMAIL',
    case when p_logged_in_email is null or btrim(p_logged_in_email) = '' then null else lower(btrim(p_logged_in_email)) end
  );

  return next;
end;
$$;

create or replace function app.fn_browser_runtime_session_upsert(
  p_runtime_source_key text,
  p_browser_id text,
  p_tab_id text default null,
  p_provider_code text default 'VEO',
  p_model_code text default 'VEO_3',
  p_logged_in_email text default null,
  p_page_kind_code text default 'UNKNOWN',
  p_page_url text default null,
  p_cookie_value text default null,
  p_access_token text default null,
  p_headers_json jsonb default '{}'::jsonb,
  p_user_agent text default null,
  p_snapshot_at timestamptz default timezone('utc', now()),
  p_expires_at timestamptz default timezone('utc', now()) + interval '2 minutes'
)
returns table (
  session_id uuid,
  session_code text,
  runtime_source_code text,
  runtime_source_key text,
  snapshot_at timestamptz,
  expires_at timestamptz
)
language plpgsql
set search_path = ''
as $$
declare
  v_source record;
  v_logged_in_email text;
begin
  if p_cookie_value is null or btrim(p_cookie_value) = '' then
    raise exception 'Runtime session cookie_value is required';
  end if;

  if p_access_token is null or btrim(p_access_token) = '' then
    raise exception 'Runtime session access_token is required';
  end if;

  v_logged_in_email := case
    when p_logged_in_email is null or btrim(p_logged_in_email) = '' then null
    else lower(btrim(p_logged_in_email))
  end;

  select *
  into v_source
  from app.fn_browser_runtime_source_upsert(
    p_runtime_source_key := p_runtime_source_key,
    p_browser_id := p_browser_id,
    p_tab_id := p_tab_id,
    p_provider_code := p_provider_code,
    p_model_code := p_model_code,
    p_logged_in_email := v_logged_in_email,
    p_page_kind_code := p_page_kind_code,
    p_page_url := p_page_url,
    p_busy := false,
    p_status_code := 'ONLINE',
    p_last_heartbeat_at := coalesce(p_snapshot_at, timezone('utc', now())),
    p_last_snapshot_at := coalesce(p_snapshot_at, timezone('utc', now()))
  );

  insert into app.browser_runtime_session (
    runtime_source_code,
    runtime_source_key,
    provider_code,
    model_code,
    logged_in_email,
    cookie_value,
    access_token,
    headers_json,
    user_agent,
    snapshot_at,
    expires_at
  )
  values (
    v_source.source_code,
    btrim(p_runtime_source_key),
    upper(btrim(p_provider_code)),
    upper(btrim(p_model_code)),
    v_logged_in_email,
    btrim(p_cookie_value),
    btrim(p_access_token),
    coalesce(p_headers_json, '{}'::jsonb),
    case when p_user_agent is null or btrim(p_user_agent) = '' then null else btrim(p_user_agent) end,
    coalesce(p_snapshot_at, timezone('utc', now())),
    coalesce(p_expires_at, timezone('utc', now()) + interval '2 minutes')
  )
  on conflict (runtime_source_key)
  do update
  set
    runtime_source_code = excluded.runtime_source_code,
    provider_code = excluded.provider_code,
    model_code = excluded.model_code,
    logged_in_email = excluded.logged_in_email,
    cookie_value = excluded.cookie_value,
    access_token = excluded.access_token,
    headers_json = excluded.headers_json,
    user_agent = excluded.user_agent,
    snapshot_at = excluded.snapshot_at,
    expires_at = excluded.expires_at
  returning
    browser_runtime_session.id,
    browser_runtime_session.code,
    browser_runtime_session.runtime_source_code,
    browser_runtime_session.runtime_source_key,
    browser_runtime_session.snapshot_at,
    browser_runtime_session.expires_at
  into session_id, session_code, runtime_source_code, runtime_source_key, snapshot_at, expires_at;

  update app.browser_runtime_source
  set
    status_code = 'ONLINE',
    last_snapshot_at = snapshot_at,
    last_heartbeat_at = greatest(
      coalesce(last_heartbeat_at, snapshot_at),
      snapshot_at
    ),
    last_error_code = null,
    last_error_message = null
  where code = runtime_source_code;

  perform app.fn_account_sync_runtime_status(
    upper(btrim(p_provider_code)),
    upper(btrim(p_model_code)),
    'GOOGLE_EMAIL',
    v_logged_in_email
  );

  return next;
end;
$$;

create or replace function app.fn_browser_runtime_expire_stale()
returns table (
  deleted_session_count integer,
  stale_source_count integer,
  synced_account_count integer
)
language plpgsql
set search_path = ''
as $$
declare
  v_now timestamptz := timezone('utc', now());
begin
  delete from app.browser_runtime_session brs
  where brs.expires_at <= v_now;
  get diagnostics deleted_session_count = row_count;

  update app.browser_runtime_source src
  set
    status_code = case
      when src.last_error_code is not null then 'ERROR'
      else 'STALE'
    end
  where (
      coalesce(src.last_heartbeat_at, '-infinity'::timestamptz) <= v_now - interval '45 seconds'
      or not exists (
        select 1
        from app.browser_runtime_session sess
        where sess.runtime_source_code = src.code
          and sess.expires_at > v_now
      )
    )
    and src.status_code <> case
      when src.last_error_code is not null then 'ERROR'
      else 'STALE'
    end;
  get diagnostics stale_source_count = row_count;

  select count(*)::integer
  into synced_account_count
  from app.fn_account_sync_runtime_status();

  return next;
end;
$$;

create or replace view app.v_browser_runtime_ready
as
select
  src.id as source_id,
  src.code as source_code,
  src.runtime_source_key,
  src.browser_id,
  src.tab_id,
  src.provider_code,
  src.model_code,
  src.logged_in_email,
  src.page_kind_code,
  src.page_url,
  src.busy,
  src.last_heartbeat_at,
  src.last_snapshot_at,
  src.last_error_code,
  src.last_error_message,
  sess.id as session_id,
  sess.code as session_code,
  sess.snapshot_at,
  sess.expires_at,
  sess.cookie_value,
  sess.access_token,
  sess.headers_json,
  sess.user_agent
from app.browser_runtime_source src
join app.browser_runtime_session sess
  on sess.runtime_source_code = src.code
where src.status_code = 'ONLINE'
  and coalesce(src.last_heartbeat_at, '-infinity'::timestamptz) > timezone('utc', now()) - interval '45 seconds'
  and sess.expires_at > timezone('utc', now());

create or replace view app.v_provider_account_runtime_ready
as
with ranked as (
  select
    pa.id as account_id,
    pa.code as account_code,
    pa.provider_code,
    pa.model_code,
    pa.label,
    pa.status_code,
    pa.runtime_status_code,
    pa.runtime_principal_type_code,
    pa.runtime_principal_value,
    vbr.source_code as runtime_source_code,
    vbr.runtime_source_key,
    vbr.browser_id,
    vbr.tab_id,
    vbr.logged_in_email,
    vbr.page_kind_code,
    vbr.page_url,
    vbr.busy,
    vbr.snapshot_at,
    vbr.expires_at,
    vbr.last_heartbeat_at,
    row_number() over (
      partition by pa.code
      order by vbr.snapshot_at desc, vbr.last_heartbeat_at desc
    ) as rn
  from app.provider_account pa
  join app.v_browser_runtime_ready vbr
    on vbr.provider_code = pa.provider_code
   and vbr.model_code = pa.model_code
   and pa.runtime_principal_type_code = 'GOOGLE_EMAIL'
   and lower(coalesce(vbr.logged_in_email, '')) = lower(coalesce(pa.runtime_principal_value, ''))
  where pa.status_code = 'ACTIVE'
    and pa.runtime_status_code = 'READY'
)
select
  account_id,
  account_code,
  provider_code,
  model_code,
  label,
  status_code,
  runtime_status_code,
  runtime_principal_type_code,
  runtime_principal_value,
  runtime_source_code,
  runtime_source_key,
  browser_id,
  tab_id,
  logged_in_email,
  page_kind_code,
  page_url,
  busy,
  snapshot_at,
  expires_at,
  last_heartbeat_at
from ranked
where rn = 1;

create or replace view app.v_account_capacity
as
select
  pa.id,
  pa.code,
  pa.provider_code,
  pa.model_code,
  pa.label,
  pa.status_code,
  pa.cookie_status_code,
  pa.runtime_status_code,
  pa.runtime_principal_type_code,
  pa.runtime_principal_value,
  pa.runtime_last_seen_at,
  pa.runtime_last_source_key,
  pa.runtime_last_error_code,
  pa.runtime_last_error_message,
  pa.cooldown_until,
  pa.max_video_concurrency,
  pa.active_video_count,
  greatest(pa.max_video_concurrency - pa.active_video_count, 0) as available_video_slots,
  case
    when pa.status_code <> 'ACTIVE' then false
    when pa.runtime_status_code <> 'READY' then false
    when coalesce(pa.cooldown_until, '-infinity'::timestamptz) > timezone('utc', now()) then false
    when pa.active_video_count >= pa.max_video_concurrency then false
    else true
  end as is_assignable,
  pa.last_assigned_at,
  pa.last_error_code,
  pa.last_error_message,
  pa.created_at,
  pa.updated_at
from app.provider_account pa;

create or replace function app.fn_job_claim_next(
  p_provider_code text default 'VEO',
  p_model_code text default 'VEO_3'
)
returns table (
  job_id uuid,
  job_code text,
  account_code text,
  operation_code text,
  prompt_text text,
  aspect_ratio_code text,
  retry_count integer
)
language plpgsql
set search_path = ''
as $$
declare
  v_now timestamptz := timezone('utc', now());
  v_job app.execution_job%rowtype;
  v_account app.provider_account%rowtype;
begin
  select pa.*
  into v_account
  from app.provider_account pa
  where pa.provider_code = upper(btrim(p_provider_code))
    and pa.model_code = upper(btrim(p_model_code))
    and pa.status_code = 'ACTIVE'
    and pa.runtime_status_code = 'READY'
    and coalesce(pa.cooldown_until, '-infinity'::timestamptz) <= v_now
    and pa.active_video_count < pa.max_video_concurrency
  order by pa.active_video_count asc, pa.last_assigned_at asc nulls first, pa.code asc
  for update skip locked
  limit 1;

  if not found then
    return;
  end if;

  select ej.*
  into v_job
  from app.execution_job ej
  where ej.provider_code = upper(btrim(p_provider_code))
    and ej.model_code = upper(btrim(p_model_code))
    and ej.status_code in ('QUEUED', 'RETRY_WAIT')
    and coalesce(ej.next_run_at, ej.created_at) <= v_now
  order by coalesce(ej.next_run_at, ej.created_at) asc, ej.created_at asc, ej.code asc
  for update skip locked
  limit 1;

  if not found then
    return;
  end if;

  update app.execution_job
  set
    status_code = 'RUNNING',
    leased_account_code = v_account.code,
    retry_count = execution_job.retry_count + 1,
    next_run_at = null
  where execution_job.code = v_job.code
  returning
    execution_job.id,
    execution_job.code,
    execution_job.leased_account_code,
    execution_job.operation_code,
    execution_job.prompt_text,
    execution_job.aspect_ratio_code,
    execution_job.retry_count
  into job_id, job_code, account_code, operation_code, prompt_text, aspect_ratio_code, retry_count;

  update app.provider_account
  set last_assigned_at = v_now
  where provider_account.code = v_account.code;

  perform app.fn_job_add_event(
    job_code,
    'JOB_RUNNING',
    'Job claimed and moved to running',
    jsonb_build_object(
      'account_code', account_code,
      'retry_count', retry_count
    )
  );

  return next;
end;
$$;

create or replace function app.fn_job_block_next_if_unrunnable(
  p_provider_code text default 'VEO',
  p_model_code text default 'VEO_3'
)
returns table (
  job_id uuid,
  job_code text,
  status_code text,
  reason_code text
)
language plpgsql
set search_path = ''
as $$
declare
  v_now timestamptz := timezone('utc', now());
  v_job app.execution_job%rowtype;
  v_has_active_account boolean;
  v_has_ready_runtime_account boolean;
  v_waiting_job_id uuid;
  v_waiting_job_code text;
  v_waiting_status_code text;
begin
  select ej.*
  into v_job
  from app.execution_job ej
  where ej.provider_code = upper(btrim(p_provider_code))
    and ej.model_code = upper(btrim(p_model_code))
    and ej.status_code in ('QUEUED', 'RETRY_WAIT')
    and coalesce(ej.next_run_at, ej.created_at) <= v_now
  order by coalesce(ej.next_run_at, ej.created_at) asc, ej.created_at asc, ej.code asc
  for update skip locked
  limit 1;

  if not found then
    return;
  end if;

  if exists (
    select 1
    from app.provider_account pa
    where pa.provider_code = upper(btrim(p_provider_code))
      and pa.model_code = upper(btrim(p_model_code))
      and pa.status_code = 'ACTIVE'
      and pa.runtime_status_code = 'READY'
      and coalesce(pa.cooldown_until, '-infinity'::timestamptz) <= v_now
      and pa.active_video_count < pa.max_video_concurrency
  ) then
    return;
  end if;

  select exists (
    select 1
    from app.provider_account pa
    where pa.provider_code = upper(btrim(p_provider_code))
      and pa.model_code = upper(btrim(p_model_code))
      and pa.status_code = 'ACTIVE'
  )
  into v_has_active_account;

  if not v_has_active_account then
    select waiting.job_id, waiting.job_code, waiting.status_code
    into v_waiting_job_id, v_waiting_job_code, v_waiting_status_code
    from app.fn_job_mark_awaiting_account(
      v_job.code,
      'ACCOUNT_UNAVAILABLE',
      'Waiting for an active account'
    ) waiting;

    job_id := v_waiting_job_id;
    job_code := v_waiting_job_code;
    status_code := v_waiting_status_code;
    reason_code := 'ACCOUNT_UNAVAILABLE';
    return next;
    return;
  end if;

  select exists (
    select 1
    from app.provider_account pa
    where pa.provider_code = upper(btrim(p_provider_code))
      and pa.model_code = upper(btrim(p_model_code))
      and pa.status_code = 'ACTIVE'
      and pa.runtime_status_code = 'READY'
  )
  into v_has_ready_runtime_account;

  if not v_has_ready_runtime_account then
    select waiting.job_id, waiting.job_code, waiting.status_code
    into v_waiting_job_id, v_waiting_job_code, v_waiting_status_code
    from app.fn_job_mark_awaiting_cookie(
      v_job.code,
      null,
      'RUNTIME_UNAVAILABLE',
      'Waiting for a ready browser runtime'
    ) waiting;

    job_id := v_waiting_job_id;
    job_code := v_waiting_job_code;
    status_code := v_waiting_status_code;
    reason_code := 'RUNTIME_UNAVAILABLE';
    return next;
    return;
  end if;
end;
$$;

create or replace function app.fn_resume_waiting_jobs_for_provider(
  p_provider_code text,
  p_model_code text
)
returns table (
  resumed_awaiting_account_count integer,
  resumed_awaiting_cookie_count integer
)
language plpgsql
set search_path = ''
as $$
declare
  v_provider_code text := upper(btrim(p_provider_code));
  v_model_code text := upper(btrim(p_model_code));
  v_now timestamptz := timezone('utc', now());
begin
  resumed_awaiting_account_count := 0;
  resumed_awaiting_cookie_count := 0;

  if exists (
    select 1
    from app.provider_account pa
    where pa.provider_code = v_provider_code
      and pa.model_code = v_model_code
      and pa.status_code = 'ACTIVE'
  ) then
    with moved as (
      update app.execution_job ej
      set
        status_code = 'QUEUED',
        next_run_at = v_now,
        last_error_code = null,
        last_error_message = null
      where ej.provider_code = v_provider_code
        and ej.model_code = v_model_code
        and ej.status_code = 'AWAITING_ACCOUNT'
      returning ej.code
    )
    insert into app.job_event (
      job_code,
      event_type_code,
      message_text,
      event_data
    )
    select
      moved.code,
      'JOB_REQUEUED',
      'Job resumed after an account became available',
      jsonb_build_object('previous_status', 'AWAITING_ACCOUNT')
    from moved;

    get diagnostics resumed_awaiting_account_count = row_count;
  end if;

  if exists (
    select 1
    from app.provider_account pa
    where pa.provider_code = v_provider_code
      and pa.model_code = v_model_code
      and pa.status_code = 'ACTIVE'
      and pa.runtime_status_code = 'READY'
  ) then
    with moved as (
      update app.execution_job ej
      set
        status_code = 'QUEUED',
        next_run_at = v_now,
        last_error_code = null,
        last_error_message = null
      where ej.provider_code = v_provider_code
        and ej.model_code = v_model_code
        and ej.status_code = 'AWAITING_COOKIE'
      returning ej.code
    )
    insert into app.job_event (
      job_code,
      event_type_code,
      message_text,
      event_data
    )
    select
      moved.code,
      'JOB_REQUEUED',
      'Job resumed after a ready browser runtime became available',
      jsonb_build_object('previous_status', 'AWAITING_COOKIE')
    from moved;

    get diagnostics resumed_awaiting_cookie_count = row_count;
  end if;

  return next;
end;
$$;

drop trigger if exists provider_account_resume_waiting_jobs_trg on app.provider_account;
create trigger provider_account_resume_waiting_jobs_trg
after insert or update of status_code, runtime_status_code, provider_code, model_code
on app.provider_account
for each row
execute function app.fn_provider_account_resume_waiting_jobs();

do $$
declare
  v_job_id bigint;
begin
  select jobid
  into v_job_id
  from cron.job
  where jobname = 'app-browser-runtime-expire-stale';

  if v_job_id is null then
    perform cron.schedule(
      'app-browser-runtime-expire-stale',
      '* * * * *',
      'select app.fn_browser_runtime_expire_stale();'
    );
  else
    perform cron.alter_job(
      job_id := v_job_id,
      schedule := '* * * * *',
      command := 'select app.fn_browser_runtime_expire_stale();',
      active := true
    );
  end if;
end;
$$;
