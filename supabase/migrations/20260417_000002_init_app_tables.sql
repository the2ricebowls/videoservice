create sequence if not exists app.seq_provider_account_code start with 1 increment by 1;
create sequence if not exists app.seq_execution_job_code start with 1 increment by 1;
create sequence if not exists app.seq_job_media_code start with 1 increment by 1;
create sequence if not exists app.seq_job_event_code start with 1 increment by 1;

create table if not exists app.provider_account (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,
  provider_code text not null,
  model_code text not null,
  label text not null,
  status_code text not null default 'ACTIVE',
  cookie_value text null,
  cookie_status_code text not null default 'MISSING',
  cooldown_until timestamptz null,
  max_video_concurrency integer not null default 1,
  active_video_count integer not null default 0,
  last_assigned_at timestamptz null,
  last_error_code text null,
  last_error_message text null,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  constraint provider_account_code_format_chk check (code ~ '^ACC[0-9]{8}$'),
  constraint provider_account_provider_chk check (provider_code ~ '^[A-Z][A-Z0-9_]{1,31}$'),
  constraint provider_account_model_chk check (model_code ~ '^[A-Z][A-Z0-9_]{1,63}$'),
  constraint provider_account_status_chk check (status_code in ('ACTIVE', 'DISABLED')),
  constraint provider_account_cookie_status_chk check (cookie_status_code in ('READY', 'MISSING', 'INVALID')),
  constraint provider_account_label_chk check (char_length(btrim(label)) > 0),
  constraint provider_account_concurrency_chk check (max_video_concurrency >= 0),
  constraint provider_account_active_video_chk check (active_video_count >= 0)
);

create index if not exists provider_account_lookup_idx
  on app.provider_account (provider_code, model_code, status_code, cookie_status_code);

create index if not exists provider_account_capacity_idx
  on app.provider_account (provider_code, model_code, cooldown_until, active_video_count, max_video_concurrency, last_assigned_at);

create table if not exists app.execution_job (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,
  provider_code text not null,
  model_code text not null,
  operation_code text not null,
  status_code text not null default 'QUEUED',
  prompt_text text not null,
  aspect_ratio_code text not null,
  leased_account_code text null,
  retry_count integer not null default 0,
  next_run_at timestamptz null default timezone('utc', now()),
  last_error_code text null,
  last_error_message text null,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  started_at timestamptz null,
  completed_at timestamptz null,
  cancelled_at timestamptz null,
  constraint execution_job_code_format_chk check (code ~ '^JOB[0-9]{8}$'),
  constraint execution_job_provider_chk check (provider_code ~ '^[A-Z][A-Z0-9_]{1,31}$'),
  constraint execution_job_model_chk check (model_code ~ '^[A-Z][A-Z0-9_]{1,63}$'),
  constraint execution_job_operation_chk check (operation_code ~ '^[A-Z][A-Z0-9_]{2,63}$'),
  constraint execution_job_status_chk check (status_code in ('QUEUED', 'RUNNING', 'RETRY_WAIT', 'AWAITING_ACCOUNT', 'AWAITING_COOKIE', 'COMPLETED', 'FAILED', 'CANCELLED')),
  constraint execution_job_aspect_ratio_chk check (aspect_ratio_code ~ '^[0-9]{1,2}:[0-9]{1,2}$'),
  constraint execution_job_prompt_chk check (char_length(btrim(prompt_text)) >= 10),
  constraint execution_job_retry_chk check (retry_count >= 0),
  constraint execution_job_leased_account_code_format_chk check (leased_account_code is null or leased_account_code ~ '^ACC[0-9]{8}$')
);

create index if not exists execution_job_queue_idx
  on app.execution_job (provider_code, model_code, status_code, next_run_at, created_at);

create index if not exists execution_job_account_idx
  on app.execution_job (leased_account_code, status_code, updated_at);

create index if not exists execution_job_partial_ready_idx
  on app.execution_job (next_run_at, created_at)
  where status_code in ('QUEUED', 'RETRY_WAIT');

create table if not exists app.job_media (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,
  job_code text not null,
  media_role_code text not null,
  storage_provider_code text not null default 'GCS',
  bucket_name text not null,
  object_name text not null,
  media_url text not null,
  mime_type text not null,
  byte_size bigint null,
  checksum_sha256 text null,
  status_code text not null default 'ACTIVE',
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  constraint job_media_code_format_chk check (code ~ '^MED[0-9]{8}$'),
  constraint job_media_job_code_format_chk check (job_code ~ '^JOB[0-9]{8}$'),
  constraint job_media_role_chk check (media_role_code in ('INPUT_REFERENCE', 'INPUT_START', 'INPUT_END', 'OUTPUT_VIDEO', 'OUTPUT_IMAGE', 'DERIVED_IMAGE')),
  constraint job_media_storage_provider_chk check (storage_provider_code in ('GCS')),
  constraint job_media_url_chk check (char_length(btrim(media_url)) > 0),
  constraint job_media_bucket_chk check (char_length(btrim(bucket_name)) > 0),
  constraint job_media_object_chk check (char_length(btrim(object_name)) > 0),
  constraint job_media_status_chk check (status_code in ('ACTIVE', 'SUPERSEDED', 'DELETED', 'ERROR')),
  constraint job_media_byte_size_chk check (byte_size is null or byte_size >= 0)
);

create index if not exists job_media_job_idx
  on app.job_media (job_code, media_role_code, status_code, created_at);

create unique index if not exists job_media_identity_udx
  on app.job_media (job_code, media_role_code, bucket_name, object_name);

create index if not exists job_media_url_idx
  on app.job_media (media_url);

create table if not exists app.job_event (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,
  job_code text not null,
  event_type_code text not null,
  message_text text not null,
  event_data jsonb null,
  created_at timestamptz not null default timezone('utc', now()),
  constraint job_event_code_format_chk check (code ~ '^EVT[0-9]{8}$'),
  constraint job_event_job_code_format_chk check (job_code ~ '^JOB[0-9]{8}$'),
  constraint job_event_type_chk check (char_length(btrim(event_type_code)) > 0),
  constraint job_event_message_chk check (char_length(btrim(message_text)) > 0)
);

create index if not exists job_event_job_idx
  on app.job_event (job_code, created_at desc, event_type_code);

drop trigger if exists provider_account_assign_code_trg on app.provider_account;
create trigger provider_account_assign_code_trg
before insert on app.provider_account
for each row
execute function app.fn_assign_code_from_sequence('app.seq_provider_account_code', 'ACC');

drop trigger if exists provider_account_set_updated_at_trg on app.provider_account;
create trigger provider_account_set_updated_at_trg
before update on app.provider_account
for each row
execute function app.fn_set_updated_at();

drop trigger if exists execution_job_assign_code_trg on app.execution_job;
create trigger execution_job_assign_code_trg
before insert on app.execution_job
for each row
execute function app.fn_assign_code_from_sequence('app.seq_execution_job_code', 'JOB');

drop trigger if exists execution_job_set_updated_at_trg on app.execution_job;
create trigger execution_job_set_updated_at_trg
before update on app.execution_job
for each row
execute function app.fn_set_updated_at();

drop trigger if exists execution_job_status_timestamps_trg on app.execution_job;
create trigger execution_job_status_timestamps_trg
before update on app.execution_job
for each row
execute function app.fn_apply_job_status_timestamps();

drop trigger if exists job_media_assign_code_trg on app.job_media;
create trigger job_media_assign_code_trg
before insert on app.job_media
for each row
execute function app.fn_assign_code_from_sequence('app.seq_job_media_code', 'MED');

drop trigger if exists job_media_set_updated_at_trg on app.job_media;
create trigger job_media_set_updated_at_trg
before update on app.job_media
for each row
execute function app.fn_set_updated_at();

drop trigger if exists job_event_assign_code_trg on app.job_event;
create trigger job_event_assign_code_trg
before insert on app.job_event
for each row
execute function app.fn_assign_code_from_sequence('app.seq_job_event_code', 'EVT');
