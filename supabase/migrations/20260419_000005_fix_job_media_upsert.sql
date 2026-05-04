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
