-- Auto-provision provider accounts from fresh browser runtime identities.
-- Runtime remains the source of truth for short-lived credentials.
-- provider_account becomes auto-managed scheduler state keyed by runtime principal.

create or replace function app.fn_account_auto_provision_runtime_principals(
  p_provider_code text default null,
  p_model_code text default null,
  p_runtime_principal_type_code text default null,
  p_runtime_principal_value text default null
)
returns integer
language plpgsql
set search_path = ''
as $$
declare
  v_provider_code text := case
    when p_provider_code is null or btrim(p_provider_code) = '' then null
    else upper(btrim(p_provider_code))
  end;
  v_model_code text := case
    when p_model_code is null or btrim(p_model_code) = '' then null
    else upper(btrim(p_model_code))
  end;
  v_principal_type_code text := case
    when p_runtime_principal_type_code is null or btrim(p_runtime_principal_type_code) = '' then null
    else upper(btrim(p_runtime_principal_type_code))
  end;
  v_principal_value text := case
    when p_runtime_principal_value is null or btrim(p_runtime_principal_value) = '' then null
    else lower(btrim(p_runtime_principal_value))
  end;
  v_inserted_count integer := 0;
begin
  if v_principal_type_code is not null and v_principal_type_code <> 'GOOGLE_EMAIL' then
    return 0;
  end if;

  insert into app.provider_account (
    provider_code,
    model_code,
    label,
    status_code,
    cookie_value,
    cookie_status_code,
    max_video_concurrency,
    runtime_principal_type_code,
    runtime_principal_value,
    runtime_status_code
  )
  select distinct
    src.provider_code,
    src.model_code,
    format(
      'AUTO %s %s %s',
      src.provider_code,
      src.model_code,
      lower(btrim(src.logged_in_email))
    ) as label,
    'ACTIVE' as status_code,
    null as cookie_value,
    'MISSING' as cookie_status_code,
    1 as max_video_concurrency,
    'GOOGLE_EMAIL' as runtime_principal_type_code,
    lower(btrim(src.logged_in_email)) as runtime_principal_value,
    'UNBOUND' as runtime_status_code
  from app.browser_runtime_source src
  where src.logged_in_email is not null
    and btrim(src.logged_in_email) <> ''
    and coalesce(src.last_heartbeat_at, '-infinity'::timestamptz) > timezone('utc', now()) - interval '45 seconds'
    and (v_provider_code is null or src.provider_code = v_provider_code)
    and (v_model_code is null or src.model_code = v_model_code)
    and (v_principal_type_code is null or v_principal_type_code = 'GOOGLE_EMAIL')
    and (v_principal_value is null or lower(btrim(src.logged_in_email)) = v_principal_value)
  on conflict do nothing;

  get diagnostics v_inserted_count = row_count;
  return v_inserted_count;
end;
$$;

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
  perform app.fn_account_auto_provision_runtime_principals(
    v_provider_code,
    v_model_code,
    v_principal_type_code,
    v_principal_value
  );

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
