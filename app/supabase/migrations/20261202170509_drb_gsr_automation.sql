begin;

create table pos_import_private.drb_automation_credentials (
  token_digest bytea primary key check (octet_length(token_digest)=32),
  actor uuid not null,
  created_at timestamptz not null default now(),
  revoked_at timestamptz
);
alter table pos_import_private.drb_automation_credentials enable row level security;
revoke all on pos_import_private.drb_automation_credentials from public,anon,authenticated,service_role;

alter table pos_import_private.center_attempts
  drop constraint center_attempts_state_check,
  add constraint center_attempts_state_check check (state in ('Saved','Already imported','Import Failed','Needs Admin Review')),
  add column automation_request text unique,
  add column automation_payload_digest bytea,
  add constraint center_attempts_automation_pair check ((automation_request is null)=(automation_payload_digest is null));

-- The token authorizes this endpoint only. The audit actor must remain an active
-- Admin. Its identity is used transaction-locally for the existing writer and
-- journal, and is never returned to the device or used to issue a session.
create function public.pos_drb_automation_save(p_token text,p_file_name text,p_sha text,p_day date,p_rows jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  actor_id uuid;
  old_sub text;
  old_claims text;
  request_id text;
  payload_digest bytea;
  previous pos_import_private.center_attempts;
  locs uuid[];
  new_rows jsonb;
  duplicate_count integer;
  conflicts text[];
  batch_id uuid;
  outcome jsonb;
  summary jsonb;
  status text;
begin
  if p_token is null or p_token !~ '^[0-9a-f]{64}$' then
    raise exception 'DRB automation credential denied' using errcode='42501';
  end if;
  select k.actor into actor_id
  from pos_import_private.drb_automation_credentials k
  join public.user_profiles p on p.id=k.actor and p.role='admin' and p.is_active and p.deleted_at is null
  where k.token_digest=sha256(convert_to(p_token,'UTF8')) and k.revoked_at is null
  for share of k,p;
  if actor_id is null then
    raise exception 'DRB automation credential denied' using errcode='42501';
  end if;

  if p_day is null or not isfinite(p_day) or p_day < date '2026-11-01'
    or p_day >= (now() at time zone 'America/Chicago')::date
    or coalesce(p_sha,'') !~ '^[0-9a-f]{64}$'
    or coalesce(length(btrim(p_file_name)),0) not between 1 and 255
    or coalesce(p_file_name,'') !~* '\.xlsx$'
    or jsonb_typeof(p_rows) is distinct from 'array' or pg_column_size(p_rows)>2000000 then
    raise exception 'Invalid DRB automation workbook metadata' using errcode='22023';
  end if;

  request_id:=p_day::text||':'||p_sha;
  payload_digest:=sha256(convert_to(p_rows::text,'UTF8'));
  -- Same lock as manual saves/reprocessing. Protect classification and the result
  -- journal together, so a lost response is safe to retry.
  perform pg_advisory_xact_lock(1481659401);
  select * into previous from pos_import_private.center_attempts where automation_request=request_id;
  if found then
    if previous.automation_payload_digest<>payload_digest then
      raise exception 'DRB request was already used with different records' using errcode='PT409';
    end if;
    return jsonb_build_object('requestId',request_id,'status',previous.state,'results',previous.results);
  end if;

  status:='Import Failed';
  summary:=jsonb_build_object('source','DRB automation');
  begin
    if jsonb_array_length(p_rows)<>13 or exists (
      select 1 from jsonb_array_elements(p_rows) x
      where jsonb_typeof(x) is distinct from 'object' or x-array['sourceId','document'] <> '{}'::jsonb
        or pos_import_private.site_code('DRB',x->>'sourceId') is null
        or jsonb_typeof(x->'document') is distinct from 'object' or not ((x->'document') ? 'quality')
    ) or (select count(distinct pos_import_private.site_code('DRB',x->>'sourceId')) from jsonb_array_elements(p_rows) x)<>13 then
      raise exception 'Expected one DRB GSR record per operating location' using errcode='22023';
    end if;

    with mapped as (
      select l.id,x->>'sourceId' source,x->'document' document,l.site_code
      from jsonb_array_elements(p_rows) x
      join public.locations l on split_part(l.site_code,'-',1)=pos_import_private.site_code('DRB',x->>'sourceId')
        and l.exclude_from_reporting is not true
        and (select count(*) from public.locations other
          where split_part(other.site_code,'-',1)=split_part(l.site_code,'-',1))=1
    )
    select array_agg(m.id order by m.site_code),
      coalesce(jsonb_agg(jsonb_build_object('locationId',m.id,'sourceId',m.source,'document',m.document,'expectedRevision',0)
        order by m.site_code) filter(where c.revision is null),'[]'),
      count(*) filter(where b.system='DRB' and r.document=m.document),
      coalesce(array_agg(m.site_code order by m.site_code) filter(where c.revision is not null
        and (b.system is distinct from 'DRB' or r.document is distinct from m.document)),'{}')
    into locs,new_rows,duplicate_count,conflicts
    from mapped m
    left join pos_import_private.current_records c on c.location_id=m.id and c.business_date=p_day
    left join pos_import_private.revisions r on (r.location_id,r.business_date,r.revision)=(c.location_id,c.business_date,c.revision)
    left join pos_import_private.batches b on b.id=r.batch_id;
    if coalesce(cardinality(locs),0)<>13 or (select count(distinct split_part(site_code,'-',1))
      from public.locations where id=any(locs))<>13 then
      raise exception 'DRB workbook location mapping is incomplete or ambiguous' using errcode='22023';
    end if;

    perform pos_import_private.validate_document(x->'document','DRB') from jsonb_array_elements(p_rows) x;
    if jsonb_array_length(new_rows)>0 then
      old_sub:=current_setting('request.jwt.claim.sub',true);
      old_claims:=current_setting('request.jwt.claims',true);
      perform set_config('request.jwt.claim.sub',actor_id::text,true);
      perform set_config('request.jwt.claims',jsonb_build_object('sub',actor_id)::text,true);

      outcome:=public.pos_daily_commit(btrim(p_file_name),p_sha,'daily-pos-v3.1.0','DRB',p_day,new_rows);

      perform set_config('request.jwt.claim.sub',coalesce(old_sub,''),true);
      perform set_config('request.jwt.claims',coalesce(old_claims,''),true);
      batch_id:=(outcome->>'batchId')::uuid;
      if (outcome->>'imported')::integer is distinct from jsonb_array_length(new_rows) then
        raise exception 'Workbook checksum is associated with different saved coverage' using errcode='PT409';
      end if;
    end if;

    status:=case when cardinality(conflicts)>0 then 'Needs Admin Review'
      when batch_id is not null then 'Saved' else 'Already imported' end;
    summary:=summary||jsonb_build_object('imported',jsonb_array_length(new_rows),'identical',duplicate_count,
      'conflicts',cardinality(conflicts),'sites for review',array_to_string(conflicts,', '));
  exception
    -- Network or transactional failures escape and can be retried. A rejected
    -- workbook rolls back data writes in this block and journals one outcome.
    when raise_exception or integrity_constraint_violation or data_exception or sqlstate 'PT409' then
      batch_id:=null;
      summary:=summary||jsonb_build_object('code',sqlstate);
  end;

  insert into pos_import_private.center_attempts(kind,file_name,locations,starts,ends,state,source_id,results,actor,
    automation_request,automation_payload_digest)
  values ('gsr',btrim(p_file_name),coalesce(locs,'{}'),p_day,p_day,status,batch_id,summary,actor_id,request_id,payload_digest);
  return jsonb_build_object('requestId',request_id,'status',status,'results',summary);
end;
$$;

revoke all on function public.pos_drb_automation_save(text,text,text,date,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.pos_drb_automation_save(text,text,text,date,jsonb) to anon;
commit;
