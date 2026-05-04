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
  on conflict on constraint browser_runtime_source_runtime_source_key_key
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
  on conflict on constraint browser_runtime_session_runtime_source_key_key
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
