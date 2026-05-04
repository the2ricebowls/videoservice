alter table app.execution_job
  drop constraint if exists execution_job_status_state_chk;

alter table app.execution_job
  add constraint execution_job_status_state_chk
  check (
    case status_code
      when 'QUEUED' then
        leased_account_code is null
        and completed_at is null
        and cancelled_at is null
      when 'RUNNING' then
        leased_account_code is not null
        and next_run_at is null
        and completed_at is null
        and cancelled_at is null
      when 'RETRY_WAIT' then
        leased_account_code is null
        and next_run_at is not null
        and completed_at is null
        and cancelled_at is null
      when 'AWAITING_ACCOUNT' then
        leased_account_code is null
        and next_run_at is null
        and completed_at is null
        and cancelled_at is null
      when 'AWAITING_COOKIE' then
        leased_account_code is null
        and next_run_at is null
        and completed_at is null
        and cancelled_at is null
      when 'FAILED' then
        leased_account_code is null
        and next_run_at is null
        and completed_at is null
        and cancelled_at is null
      when 'COMPLETED' then
        leased_account_code is null
        and next_run_at is null
        and completed_at is not null
        and cancelled_at is null
      when 'CANCELLED' then
        leased_account_code is null
        and next_run_at is null
        and completed_at is null
        and cancelled_at is not null
      else false
    end
  );

alter table app.execution_job
  drop constraint if exists execution_job_started_at_status_chk;

alter table app.execution_job
  add constraint execution_job_started_at_status_chk
  check (
    case
      when status_code in ('RUNNING', 'RETRY_WAIT', 'FAILED', 'COMPLETED') then started_at is not null
      else true
    end
  );

create or replace function app.fn_sync_account_video_count()
returns trigger
language plpgsql
as $$
begin
  if tg_op = 'DELETE' then
    if old.status_code = 'RUNNING'
      and old.leased_account_code is not null then
      update app.provider_account
      set active_video_count = greatest(active_video_count - 1, 0)
      where app.provider_account.code = old.leased_account_code;

      if not found then
        raise exception 'Unknown account code: %', old.leased_account_code;
      end if;
    end if;

    return old;
  end if;

  if tg_op = 'INSERT' then
    if new.status_code = 'RUNNING'
      and new.leased_account_code is not null then
      update app.provider_account
      set active_video_count = active_video_count + 1
      where app.provider_account.code = new.leased_account_code;

      if not found then
        raise exception 'Unknown account code: %', new.leased_account_code;
      end if;
    end if;

    return new;
  end if;

  if old.status_code = 'RUNNING'
    and old.leased_account_code is not null
    and (
      new.status_code <> 'RUNNING'
      or new.leased_account_code is distinct from old.leased_account_code
    ) then
    update app.provider_account
    set active_video_count = greatest(active_video_count - 1, 0)
    where app.provider_account.code = old.leased_account_code;

    if not found then
      raise exception 'Unknown account code: %', old.leased_account_code;
    end if;
  end if;

  if new.status_code = 'RUNNING'
    and new.leased_account_code is not null
    and (
      old.status_code <> 'RUNNING'
      or new.leased_account_code is distinct from old.leased_account_code
    ) then
    update app.provider_account
    set active_video_count = active_video_count + 1
    where app.provider_account.code = new.leased_account_code;

    if not found then
      raise exception 'Unknown account code: %', new.leased_account_code;
    end if;
  end if;

  return new;
end;
$$;

drop trigger if exists execution_job_sync_account_video_count_trg on app.execution_job;
create trigger execution_job_sync_account_video_count_trg
after insert or delete or update of status_code, leased_account_code
on app.execution_job
for each row
execute function app.fn_sync_account_video_count();

create or replace function app.fn_reconcile_account_video_counts(
  p_provider_code text default null,
  p_model_code text default null
)
returns table (
  account_code text,
  previous_active_video_count integer,
  reconciled_active_video_count integer
)
language plpgsql
as $$
begin
  return query
  with actual as (
    select
      pa.code,
      pa.active_video_count as previous_active_video_count,
      count(ej.id)::integer as reconciled_active_video_count
    from app.provider_account pa
    left join app.execution_job ej
      on ej.leased_account_code = pa.code
     and ej.status_code = 'RUNNING'
    where (p_provider_code is null or pa.provider_code = upper(btrim(p_provider_code)))
      and (p_model_code is null or pa.model_code = upper(btrim(p_model_code)))
    group by
      pa.code,
      pa.active_video_count
  ),
  updated as (
    update app.provider_account pa
    set active_video_count = actual.reconciled_active_video_count
    from actual
    where pa.code = actual.code
      and pa.active_video_count is distinct from actual.reconciled_active_video_count
    returning
      pa.code,
      actual.previous_active_video_count,
      pa.active_video_count
  )
  select
    updated.code,
    updated.previous_active_video_count,
    updated.active_video_count
  from updated
  order by updated.code;
end;
$$;

create unique index if not exists job_media_single_active_role_udx
  on app.job_media (job_code, media_role_code)
  where status_code = 'ACTIVE'
    and media_role_code in ('INPUT_START', 'INPUT_END', 'OUTPUT_VIDEO', 'OUTPUT_IMAGE');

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
declare
  v_job_code text := upper(btrim(p_job_code));
  v_media_role_code text := upper(btrim(p_media_role_code));
  v_bucket_name text := btrim(p_bucket_name);
  v_object_name text := btrim(p_object_name);
  v_media_url text := btrim(p_media_url);
  v_mime_type text := btrim(p_mime_type);
  v_status_code text := upper(btrim(p_status_code));
begin
  perform app.fn_assert_job_exists(v_job_code);

  if v_media_role_code in ('INPUT_START', 'INPUT_END', 'OUTPUT_VIDEO', 'OUTPUT_IMAGE')
    and v_status_code = 'ACTIVE' then
    update app.job_media
    set status_code = 'SUPERSEDED'
    where app.job_media.job_code = v_job_code
      and app.job_media.media_role_code = v_media_role_code
      and app.job_media.status_code = 'ACTIVE'
      and (
        app.job_media.bucket_name,
        app.job_media.object_name
      ) is distinct from (
        v_bucket_name,
        v_object_name
      );
  end if;

  update app.job_media
  set
    media_url = v_media_url,
    mime_type = v_mime_type,
    byte_size = p_byte_size,
    checksum_sha256 = p_checksum_sha256,
    status_code = v_status_code
  where app.job_media.job_code = v_job_code
    and app.job_media.media_role_code = v_media_role_code
    and app.job_media.bucket_name = v_bucket_name
    and app.job_media.object_name = v_object_name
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
      v_job_code,
      v_media_role_code,
      v_bucket_name,
      v_object_name,
      v_media_url,
      v_mime_type,
      p_byte_size,
      p_checksum_sha256,
      v_status_code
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
begin
  perform app.fn_assert_job_status_in(
    p_job_code,
    array['RUNNING', 'FAILED', 'RETRY_WAIT', 'AWAITING_ACCOUNT', 'AWAITING_COOKIE'],
    'be retried'
  );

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
begin
  perform app.fn_assert_job_status_in(
    p_job_code,
    array['QUEUED', 'RUNNING', 'RETRY_WAIT', 'AWAITING_ACCOUNT', 'AWAITING_COOKIE'],
    'be cancelled'
  );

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

create or replace view app.v_account_video_load_health
as
select
  pa.id,
  pa.code,
  pa.provider_code,
  pa.model_code,
  pa.label,
  pa.status_code,
  pa.cookie_status_code,
  pa.max_video_concurrency,
  pa.active_video_count as stored_active_video_count,
  count(ej.id)::integer as actual_running_job_count,
  pa.active_video_count - count(ej.id)::integer as count_delta,
  pa.active_video_count = count(ej.id)::integer as is_consistent,
  pa.cooldown_until,
  pa.last_assigned_at,
  pa.last_error_code,
  pa.last_error_message,
  pa.created_at,
  pa.updated_at
from app.provider_account pa
left join app.execution_job ej
  on ej.leased_account_code = pa.code
 and ej.status_code = 'RUNNING'
group by
  pa.id,
  pa.code,
  pa.provider_code,
  pa.model_code,
  pa.label,
  pa.status_code,
  pa.cookie_status_code,
  pa.max_video_concurrency,
  pa.active_video_count,
  pa.cooldown_until,
  pa.last_assigned_at,
  pa.last_error_code,
  pa.last_error_message,
  pa.created_at,
  pa.updated_at;

alter function app.fn_sync_account_video_count() set search_path = '';
alter function app.fn_reconcile_account_video_counts(text, text) set search_path = '';
alter function app.fn_job_add_media(text, text, text, text, text, text, bigint, text, text) set search_path = '';
alter function app.fn_job_retry(text, text) set search_path = '';
alter function app.fn_job_cancel(text, text) set search_path = '';
alter function app.fn_job_claim_next(text, text) set search_path = '';
alter function app.fn_job_mark_completed(text, text, text) set search_path = '';
alter function app.fn_job_mark_failed(text, text, text, text, timestamptz) set search_path = '';
alter function app.fn_job_mark_awaiting_cookie(text, text, text, text) set search_path = '';
alter function app.fn_job_mark_awaiting_account(text, text, text, text) set search_path = '';
alter function app.fn_job_mark_rate_limited(text, text, text, timestamptz) set search_path = '';
