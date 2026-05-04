create or replace function app.fn_account_upsert(
  p_label text,
  p_code text default null,
  p_provider_code text default 'VEO',
  p_model_code text default 'VEO_3',
  p_status_code text default 'ACTIVE',
  p_cookie_value text default null,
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
as $$
declare
  v_code text;
begin
  v_code := case
    when p_code is null or btrim(p_code) = '' then null
    else upper(btrim(p_code))
  end;

  if v_code is null then
    insert into app.provider_account (
      provider_code,
      model_code,
      label,
      status_code,
      cookie_value,
      cookie_status_code,
      max_video_concurrency
    )
    values (
      upper(btrim(p_provider_code)),
      upper(btrim(p_model_code)),
      btrim(p_label),
      upper(btrim(p_status_code)),
      p_cookie_value,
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

create or replace function app.fn_job_add_event(
  p_job_code text,
  p_event_type_code text,
  p_message_text text,
  p_event_data jsonb default null
)
returns table (
  event_id uuid,
  event_code text,
  job_code text,
  event_type_code text,
  message_text text,
  created_at timestamptz
)
language plpgsql
as $$
begin
  perform app.fn_assert_job_exists(p_job_code);

  insert into app.job_event (
    job_code,
    event_type_code,
    message_text,
    event_data
  )
  values (
    upper(btrim(p_job_code)),
    upper(btrim(p_event_type_code)),
    btrim(p_message_text),
    p_event_data
  )
  returning
    job_event.id,
    job_event.code,
    job_event.job_code,
    job_event.event_type_code,
    job_event.message_text,
    job_event.created_at
  into event_id, event_code, job_code, event_type_code, message_text, created_at;

  return next;
end;
$$;

create or replace function app.fn_job_create(
  p_operation_code text,
  p_prompt_text text,
  p_provider_code text default 'VEO',
  p_model_code text default 'VEO_3',
  p_aspect_ratio_code text default '16:9',
  p_next_run_at timestamptz default timezone('utc', now())
)
returns table (
  job_id uuid,
  job_code text,
  status_code text,
  next_run_at timestamptz
)
language plpgsql
as $$
begin
  insert into app.execution_job (
    provider_code,
    model_code,
    operation_code,
    status_code,
    prompt_text,
    aspect_ratio_code,
    next_run_at
  )
  values (
    upper(btrim(p_provider_code)),
    upper(btrim(p_model_code)),
    upper(btrim(p_operation_code)),
    'QUEUED',
    btrim(p_prompt_text),
    btrim(p_aspect_ratio_code),
    p_next_run_at
  )
  returning
    execution_job.id,
    execution_job.code,
    execution_job.status_code,
    execution_job.next_run_at
  into job_id, job_code, status_code, next_run_at;

  perform app.fn_job_add_event(
    job_code,
    'JOB_CREATED',
    'Execution job created',
    jsonb_build_object(
      'provider_code', upper(btrim(p_provider_code)),
      'model_code', upper(btrim(p_model_code)),
      'operation_code', upper(btrim(p_operation_code))
    )
  );

  return next;
end;
$$;

create or replace function app.fn_job_add_media(
  p_job_code text,
  p_media_role_code text,
  p_bucket_name text,
  p_object_name text,
  p_media_url text,
  p_mime_type text,
  p_byte_size bigint default null,
  p_checksum_sha256 text default null,
  p_status_code text default 'ACTIVE'
)
returns table (
  media_id uuid,
  media_code text,
  job_code text,
  media_role_code text,
  media_url text
)
language plpgsql
as $$
begin
  perform app.fn_assert_job_exists(p_job_code);

  update app.job_media
  set
    media_url = btrim(p_media_url),
    mime_type = btrim(p_mime_type),
    byte_size = p_byte_size,
    checksum_sha256 = p_checksum_sha256,
    status_code = upper(btrim(p_status_code))
  where app.job_media.job_code = upper(btrim(p_job_code))
    and app.job_media.media_role_code = upper(btrim(p_media_role_code))
    and app.job_media.bucket_name = btrim(p_bucket_name)
    and app.job_media.object_name = btrim(p_object_name)
  returning
    job_media.id,
    job_media.code,
    job_media.job_code,
    job_media.media_role_code,
    job_media.media_url
  into media_id, media_code, job_code, media_role_code, media_url;

  if media_id is null then
    insert into app.job_media (
      job_code,
      media_role_code,
      bucket_name,
      object_name,
      media_url,
      mime_type,
      byte_size,
      checksum_sha256,
      status_code
    )
    values (
      upper(btrim(p_job_code)),
      upper(btrim(p_media_role_code)),
      btrim(p_bucket_name),
      btrim(p_object_name),
      btrim(p_media_url),
      btrim(p_mime_type),
      p_byte_size,
      p_checksum_sha256,
      upper(btrim(p_status_code))
    )
    returning
      job_media.id,
      job_media.code,
      job_media.job_code,
      job_media.media_role_code,
      job_media.media_url
    into media_id, media_code, job_code, media_role_code, media_url;
  end if;

  perform app.fn_job_add_event(
    job_code,
    'MEDIA_LINKED',
    'Media linked to job',
    jsonb_build_object(
      'media_code', media_code,
      'media_role_code', media_role_code,
      'media_url', media_url
    )
  );

  return next;
end;
$$;

create or replace function app.fn_assert_job_status_in(
  p_job_code text,
  p_allowed_statuses text[],
  p_action_name text
)
returns text
language plpgsql
as $$
declare
  v_job_code text;
  v_current_status text;
begin
  v_job_code := upper(btrim(p_job_code));

  if v_job_code is null or v_job_code = '' then
    raise exception 'Job code is required';
  end if;

  select ej.status_code
  into v_current_status
  from app.execution_job ej
  where ej.code = v_job_code
  for update;

  if not found then
    raise exception 'Unknown job code: %', p_job_code;
  end if;

  if array_position(p_allowed_statuses, v_current_status) is null then
    raise exception 'Job % cannot % from status %', v_job_code, coalesce(btrim(p_action_name), 'perform this action'), v_current_status;
  end if;

  return v_current_status;
end;
$$;

create or replace function app.fn_release_account_capacity(
  p_account_code text
)
returns void
language plpgsql
as $$
declare
  v_account_code text;
begin
  v_account_code := case
    when p_account_code is null or btrim(p_account_code) = '' then null
    else upper(btrim(p_account_code))
  end;

  if v_account_code is null then
    return;
  end if;

  update app.provider_account
  set active_video_count = greatest(active_video_count - 1, 0)
  where provider_account.code = v_account_code;

  if not found then
    raise exception 'Unknown account code: %', p_account_code;
  end if;
end;
$$;

create or replace function app.fn_resolve_job_account_code(
  p_job_code text,
  p_account_code text default null,
  p_require_leased boolean default false
)
returns text
language plpgsql
as $$
declare
  v_job_code text;
  v_supplied_account_code text;
  v_leased_account_code text;
begin
  v_job_code := upper(btrim(p_job_code));

  select ej.leased_account_code
  into v_leased_account_code
  from app.execution_job ej
  where ej.code = v_job_code;

  if p_require_leased and v_leased_account_code is null then
    raise exception 'Job % is not leased to any account', v_job_code;
  end if;

  v_supplied_account_code := case
    when p_account_code is null or btrim(p_account_code) = '' then null
    else upper(btrim(p_account_code))
  end;

  if v_supplied_account_code is null then
    return v_leased_account_code;
  end if;

  perform app.fn_assert_account_exists(v_supplied_account_code);

  if v_leased_account_code is not null and v_leased_account_code <> v_supplied_account_code then
    raise exception 'Job % is leased to account % not %', v_job_code, v_leased_account_code, v_supplied_account_code;
  end if;

  return coalesce(v_leased_account_code, v_supplied_account_code);
end;
$$;

create or replace function app.fn_job_retry(
  p_job_code text,
  p_message_text text default 'Job re-queued manually'
)
returns table (
  job_id uuid,
  job_code text,
  status_code text,
  next_run_at timestamptz
)
language plpgsql
as $$
declare
  v_current_status text;
  v_account_code text;
begin
  v_current_status := app.fn_assert_job_status_in(
    p_job_code,
    array['RUNNING', 'FAILED', 'RETRY_WAIT', 'AWAITING_ACCOUNT', 'AWAITING_COOKIE'],
    'be retried'
  );

  if v_current_status = 'RUNNING' then
    select execution_job.leased_account_code
    into v_account_code
    from app.execution_job
    where execution_job.code = upper(btrim(p_job_code));

    perform app.fn_release_account_capacity(v_account_code);
  end if;

  update app.execution_job
  set
    status_code = 'QUEUED',
    next_run_at = timezone('utc', now()),
    leased_account_code = null,
    last_error_code = null,
    last_error_message = null
  where execution_job.code = upper(btrim(p_job_code))
  returning
    execution_job.id,
    execution_job.code,
    execution_job.status_code,
    execution_job.next_run_at
  into job_id, job_code, status_code, next_run_at;

  perform app.fn_job_add_event(
    job_code,
    'JOB_RETRIED',
    p_message_text,
    null
  );

  return next;
end;
$$;

create or replace function app.fn_job_cancel(
  p_job_code text,
  p_message_text text default 'Job cancelled manually'
)
returns table (
  job_id uuid,
  job_code text,
  status_code text,
  cancelled_at timestamptz
)
language plpgsql
as $$
declare
  v_account_code text;
begin
  perform app.fn_assert_job_status_in(
    p_job_code,
    array['QUEUED', 'RUNNING', 'RETRY_WAIT', 'AWAITING_ACCOUNT', 'AWAITING_COOKIE'],
    'be cancelled'
  );

  select execution_job.leased_account_code
  into v_account_code
  from app.execution_job
  where execution_job.code = upper(btrim(p_job_code));

  if v_account_code is not null then
    perform app.fn_release_account_capacity(v_account_code);
  end if;

  update app.execution_job
  set
    status_code = 'CANCELLED',
    leased_account_code = null,
    next_run_at = null
  where execution_job.code = upper(btrim(p_job_code))
  returning
    execution_job.id,
    execution_job.code,
    execution_job.status_code,
    execution_job.cancelled_at
  into job_id, job_code, status_code, cancelled_at;

  perform app.fn_job_add_event(
    job_code,
    'JOB_CANCELLED',
    p_message_text,
    null
  );

  return next;
end;
$$;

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
    and pa.cookie_status_code = 'READY'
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

  update app.provider_account
  set
    active_video_count = active_video_count + 1,
    last_assigned_at = v_now
  where provider_account.code = v_account.code;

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

create or replace function app.fn_job_mark_completed(
  p_job_code text,
  p_account_code text default null,
  p_message_text text default 'Job completed'
)
returns table (
  job_id uuid,
  job_code text,
  status_code text,
  completed_at timestamptz
)
language plpgsql
as $$
declare
  v_account_code text;
begin
  perform app.fn_assert_job_status_in(
    p_job_code,
    array['RUNNING'],
    'be completed'
  );

  v_account_code := app.fn_resolve_job_account_code(p_job_code, p_account_code, true);

  perform app.fn_release_account_capacity(v_account_code);

  update app.execution_job
  set
    status_code = 'COMPLETED',
    leased_account_code = null,
    next_run_at = null
  where execution_job.code = upper(btrim(p_job_code))
  returning
    execution_job.id,
    execution_job.code,
    execution_job.status_code,
    execution_job.completed_at
  into job_id, job_code, status_code, completed_at;

  perform app.fn_job_add_event(
    job_code,
    'JOB_COMPLETED',
    p_message_text,
    jsonb_build_object('account_code', v_account_code)
  );

  return next;
end;
$$;

create or replace function app.fn_job_mark_failed(
  p_job_code text,
  p_error_message text,
  p_account_code text default null,
  p_error_code text default null,
  p_retry_at timestamptz default null
)
returns table (
  job_id uuid,
  job_code text,
  status_code text,
  next_run_at timestamptz,
  last_error_code text,
  last_error_message text
)
language plpgsql
as $$
declare
  v_account_code text;
  v_target_status text;
begin
  perform app.fn_assert_job_status_in(
    p_job_code,
    array['RUNNING'],
    'be failed'
  );

  v_account_code := app.fn_resolve_job_account_code(p_job_code, p_account_code, true);

  perform app.fn_release_account_capacity(v_account_code);

  v_target_status := case when p_retry_at is null then 'FAILED' else 'RETRY_WAIT' end;

  update app.execution_job
  set
    status_code = v_target_status,
    leased_account_code = null,
    next_run_at = p_retry_at,
    last_error_code = case when p_error_code is null then null else upper(btrim(p_error_code)) end,
    last_error_message = btrim(p_error_message)
  where execution_job.code = upper(btrim(p_job_code))
  returning
    execution_job.id,
    execution_job.code,
    execution_job.status_code,
    execution_job.next_run_at,
    execution_job.last_error_code,
    execution_job.last_error_message
  into job_id, job_code, status_code, next_run_at, last_error_code, last_error_message;

  perform app.fn_job_add_event(
    job_code,
    case when p_retry_at is null then 'JOB_FAILED' else 'JOB_RETRY_WAIT' end,
    btrim(p_error_message),
    jsonb_build_object(
      'account_code', v_account_code,
      'error_code', case when p_error_code is null then null else upper(btrim(p_error_code)) end,
      'retry_at', p_retry_at
    )
  );

  return next;
end;
$$;

create or replace function app.fn_account_mark_cookie_invalid(
  p_account_code text,
  p_error_message text default 'Cookie invalid'
)
returns table (
  id uuid,
  code text,
  cookie_status_code text,
  last_error_code text,
  last_error_message text
)
language plpgsql
as $$
begin
  perform app.fn_assert_account_exists(p_account_code);

  update app.provider_account
  set
    cookie_status_code = 'INVALID',
    last_error_code = 'COOKIE_INVALID',
    last_error_message = btrim(p_error_message)
  where provider_account.code = upper(btrim(p_account_code))
  returning
    provider_account.id,
    provider_account.code,
    provider_account.cookie_status_code,
    provider_account.last_error_code,
    provider_account.last_error_message
  into id, code, cookie_status_code, last_error_code, last_error_message;

  return next;
end;
$$;

create or replace function app.fn_job_mark_awaiting_cookie(
  p_job_code text,
  p_account_code text default null,
  p_error_code text default 'COOKIE_INVALID',
  p_error_message text default 'Waiting for a usable cookie'
)
returns table (
  job_id uuid,
  job_code text,
  status_code text,
  last_error_code text,
  last_error_message text
)
language plpgsql
as $$
declare
  v_current_status text;
  v_account_code text;
begin
  v_current_status := app.fn_assert_job_status_in(
    p_job_code,
    array['QUEUED', 'RETRY_WAIT', 'RUNNING'],
    'wait for a cookie'
  );

  if v_current_status <> 'RUNNING' and p_account_code is not null and btrim(p_account_code) <> '' then
    raise exception 'Account code can only be supplied when the job is RUNNING';
  end if;

  v_account_code := app.fn_resolve_job_account_code(
    p_job_code,
    p_account_code,
    v_current_status = 'RUNNING'
  );

  if v_account_code is not null then
    perform app.fn_release_account_capacity(v_account_code);
  end if;

  update app.execution_job
  set
    status_code = 'AWAITING_COOKIE',
    leased_account_code = null,
    next_run_at = null,
    last_error_code = upper(btrim(p_error_code)),
    last_error_message = btrim(p_error_message)
  where execution_job.code = upper(btrim(p_job_code))
  returning
    execution_job.id,
    execution_job.code,
    execution_job.status_code,
    execution_job.last_error_code,
    execution_job.last_error_message
  into job_id, job_code, status_code, last_error_code, last_error_message;

  perform app.fn_job_add_event(
    job_code,
    'JOB_AWAITING_COOKIE',
    btrim(p_error_message),
    jsonb_build_object(
      'account_code', v_account_code,
      'error_code', upper(btrim(p_error_code))
    )
  );

  return next;
end;
$$;

create or replace function app.fn_job_mark_awaiting_account(
  p_job_code text,
  p_error_code text default 'ACCOUNT_UNAVAILABLE',
  p_error_message text default 'Waiting for an available account',
  p_account_code text default null
)
returns table (
  job_id uuid,
  job_code text,
  status_code text,
  last_error_code text,
  last_error_message text
)
language plpgsql
as $$
declare
  v_current_status text;
  v_account_code text;
begin
  v_current_status := app.fn_assert_job_status_in(
    p_job_code,
    array['QUEUED', 'RETRY_WAIT', 'RUNNING'],
    'wait for an account'
  );

  if v_current_status <> 'RUNNING' and p_account_code is not null and btrim(p_account_code) <> '' then
    raise exception 'Account code can only be supplied when the job is RUNNING';
  end if;

  v_account_code := app.fn_resolve_job_account_code(
    p_job_code,
    p_account_code,
    v_current_status = 'RUNNING'
  );

  if v_account_code is not null then
    perform app.fn_release_account_capacity(v_account_code);
  end if;

  update app.execution_job
  set
    status_code = 'AWAITING_ACCOUNT',
    leased_account_code = null,
    next_run_at = null,
    last_error_code = upper(btrim(p_error_code)),
    last_error_message = btrim(p_error_message)
  where execution_job.code = upper(btrim(p_job_code))
  returning
    execution_job.id,
    execution_job.code,
    execution_job.status_code,
    execution_job.last_error_code,
    execution_job.last_error_message
  into job_id, job_code, status_code, last_error_code, last_error_message;

  perform app.fn_job_add_event(
    job_code,
    'JOB_AWAITING_ACCOUNT',
    btrim(p_error_message),
    jsonb_build_object(
      'error_code', upper(btrim(p_error_code))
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
as $$
declare
  v_now timestamptz := timezone('utc', now());
  v_job app.execution_job%rowtype;
  v_has_active_account boolean;
  v_has_ready_cookie_account boolean;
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
      and pa.cookie_status_code = 'READY'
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
      and pa.cookie_status_code = 'READY'
  )
  into v_has_ready_cookie_account;

  if not v_has_ready_cookie_account then
    select waiting.job_id, waiting.job_code, waiting.status_code
    into v_waiting_job_id, v_waiting_job_code, v_waiting_status_code
    from app.fn_job_mark_awaiting_cookie(
      v_job.code,
      null,
      'COOKIE_UNAVAILABLE',
      'Waiting for a ready cookie'
    ) waiting;

    job_id := v_waiting_job_id;
    job_code := v_waiting_job_code;
    status_code := v_waiting_status_code;
    reason_code := 'COOKIE_UNAVAILABLE';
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
      and pa.cookie_status_code = 'READY'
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
      'Job resumed after a ready cookie became available',
      jsonb_build_object('previous_status', 'AWAITING_COOKIE')
    from moved;

    get diagnostics resumed_awaiting_cookie_count = row_count;
  end if;

  return next;
end;
$$;

create or replace function app.fn_provider_account_resume_waiting_jobs()
returns trigger
language plpgsql
as $$
begin
  perform app.fn_resume_waiting_jobs_for_provider(new.provider_code, new.model_code);
  return null;
end;
$$;

create or replace function app.fn_job_mark_rate_limited(
  p_job_code text,
  p_account_code text,
  p_error_message text default 'Provider rate limited',
  p_cooldown_until timestamptz default timezone('utc', now()) + interval '2 minutes'
)
returns table (
  job_id uuid,
  job_code text,
  status_code text,
  next_run_at timestamptz,
  account_code text,
  cooldown_until timestamptz
)
language plpgsql
as $$
declare
  v_account_code text;
begin
  perform app.fn_assert_job_status_in(
    p_job_code,
    array['RUNNING'],
    'be rate limited'
  );

  v_account_code := app.fn_resolve_job_account_code(p_job_code, p_account_code, true);

  update app.provider_account
  set
    cooldown_until = p_cooldown_until,
    active_video_count = greatest(active_video_count - 1, 0),
    last_error_code = 'RATE_LIMITED',
    last_error_message = btrim(p_error_message)
  where provider_account.code = v_account_code
  returning provider_account.code, provider_account.cooldown_until
  into account_code, cooldown_until;

  update app.execution_job
  set
    status_code = 'RETRY_WAIT',
    leased_account_code = null,
    next_run_at = p_cooldown_until,
    last_error_code = 'RATE_LIMITED',
    last_error_message = btrim(p_error_message)
  where execution_job.code = upper(btrim(p_job_code))
  returning
    execution_job.id,
    execution_job.code,
    execution_job.status_code,
    execution_job.next_run_at
  into job_id, job_code, status_code, next_run_at;

  perform app.fn_job_add_event(
    job_code,
    'JOB_RATE_LIMITED',
    btrim(p_error_message),
    jsonb_build_object(
      'account_code', account_code,
      'cooldown_until', cooldown_until
    )
  );

  return next;
end;
$$;

drop trigger if exists provider_account_resume_waiting_jobs_trg on app.provider_account;
create trigger provider_account_resume_waiting_jobs_trg
after insert or update of status_code, cookie_status_code, provider_code, model_code
on app.provider_account
for each row
execute function app.fn_provider_account_resume_waiting_jobs();
