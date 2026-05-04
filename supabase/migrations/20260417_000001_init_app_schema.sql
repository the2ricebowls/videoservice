create schema if not exists app;

create extension if not exists pgcrypto;

create or replace function app.fn_set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at := timezone('utc', now());
  return new;
end;
$$;

create or replace function app.fn_generate_code(
  p_sequence_name text,
  p_prefix text,
  p_padding integer default 8
)
returns text
language plpgsql
as $$
declare
  v_next_value bigint;
begin
  execute format('select nextval(%L)', p_sequence_name) into v_next_value;
  return upper(btrim(p_prefix)) || lpad(v_next_value::text, p_padding, '0');
end;
$$;

create or replace function app.fn_assign_code_from_sequence()
returns trigger
language plpgsql
as $$
declare
  v_sequence_name text;
  v_prefix text;
begin
  v_sequence_name := tg_argv[0];
  v_prefix := tg_argv[1];

  if new.code is null or btrim(new.code) = '' then
    new.code := app.fn_generate_code(v_sequence_name, v_prefix);
  end if;

  new.code := upper(btrim(new.code));
  return new;
end;
$$;

create or replace function app.fn_apply_job_status_timestamps()
returns trigger
language plpgsql
as $$
begin
  if new.status_code = 'RUNNING' and coalesce(old.status_code, '') <> 'RUNNING' and new.started_at is null then
    new.started_at := timezone('utc', now());
  end if;

  if new.status_code = 'COMPLETED' and new.completed_at is null then
    new.completed_at := timezone('utc', now());
  end if;

  if new.status_code = 'CANCELLED' and new.cancelled_at is null then
    new.cancelled_at := timezone('utc', now());
  end if;

  return new;
end;
$$;

create or replace function app.fn_assert_account_exists(
  p_account_code text
)
returns void
language plpgsql
as $$
begin
  if p_account_code is null or btrim(p_account_code) = '' then
    raise exception 'Account code is required';
  end if;

  if not exists (
    select 1
    from app.provider_account pa
    where pa.code = upper(btrim(p_account_code))
  ) then
    raise exception 'Unknown account code: %', p_account_code;
  end if;
end;
$$;

create or replace function app.fn_assert_job_exists(
  p_job_code text
)
returns void
language plpgsql
as $$
begin
  if p_job_code is null or btrim(p_job_code) = '' then
    raise exception 'Job code is required';
  end if;

  if not exists (
    select 1
    from app.execution_job ej
    where ej.code = upper(btrim(p_job_code))
  ) then
    raise exception 'Unknown job code: %', p_job_code;
  end if;
end;
$$;
