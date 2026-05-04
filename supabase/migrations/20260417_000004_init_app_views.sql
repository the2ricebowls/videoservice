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
  pa.cooldown_until,
  pa.max_video_concurrency,
  pa.active_video_count,
  greatest(pa.max_video_concurrency - pa.active_video_count, 0) as available_video_slots,
  case
    when pa.status_code <> 'ACTIVE' then false
    when pa.cookie_status_code <> 'READY' then false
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

create or replace view app.v_job_queue
as
select
  ej.id,
  ej.code,
  ej.provider_code,
  ej.model_code,
  ej.operation_code,
  ej.status_code,
  ej.prompt_text,
  ej.aspect_ratio_code,
  ej.leased_account_code,
  ej.retry_count,
  ej.next_run_at,
  ej.last_error_code,
  ej.last_error_message,
  coalesce(ej.next_run_at, ej.created_at) as runnable_at,
  ej.created_at,
  ej.updated_at,
  ej.started_at,
  ej.completed_at,
  ej.cancelled_at
from app.execution_job ej
where ej.status_code in ('QUEUED', 'RETRY_WAIT', 'RUNNING', 'AWAITING_ACCOUNT', 'AWAITING_COOKIE');

create or replace view app.v_job_detail
as
select
  ej.id,
  ej.code,
  ej.provider_code,
  ej.model_code,
  ej.operation_code,
  ej.status_code,
  ej.prompt_text,
  ej.aspect_ratio_code,
  ej.leased_account_code,
  pa.label as leased_account_label,
  ej.retry_count,
  ej.next_run_at,
  ej.last_error_code,
  ej.last_error_message,
  ej.created_at,
  ej.updated_at,
  ej.started_at,
  ej.completed_at,
  ej.cancelled_at,
  coalesce(media_agg.media_items, '[]'::jsonb) as media_items,
  coalesce(event_agg.event_items, '[]'::jsonb) as event_items
from app.execution_job ej
left join app.provider_account pa
  on pa.code = ej.leased_account_code
left join lateral (
  select jsonb_agg(
    jsonb_build_object(
      'code', jm.code,
      'job_code', jm.job_code,
      'media_role_code', jm.media_role_code,
      'storage_provider_code', jm.storage_provider_code,
      'bucket_name', jm.bucket_name,
      'object_name', jm.object_name,
      'media_url', jm.media_url,
      'mime_type', jm.mime_type,
      'byte_size', jm.byte_size,
      'checksum_sha256', jm.checksum_sha256,
      'status_code', jm.status_code,
      'created_at', jm.created_at
    )
    order by jm.created_at asc
  ) as media_items
  from app.job_media jm
  where jm.job_code = ej.code
) media_agg on true
left join lateral (
  select jsonb_agg(
    jsonb_build_object(
      'code', je.code,
      'job_code', je.job_code,
      'event_type_code', je.event_type_code,
      'message_text', je.message_text,
      'event_data', je.event_data,
      'created_at', je.created_at
    )
    order by je.created_at asc
  ) as event_items
  from app.job_event je
  where je.job_code = ej.code
) event_agg on true;
