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
