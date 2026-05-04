create or replace view app.v_account_capacity
as
select
  pa.id,
  pa.code,
  pa.provider_code,
  pa.model_code,
  pa.label,
  pa.status_code,
  case
    when pa.runtime_status_code = 'READY' then 'READY'
    else pa.cookie_status_code
  end as cookie_status_code,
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
