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
