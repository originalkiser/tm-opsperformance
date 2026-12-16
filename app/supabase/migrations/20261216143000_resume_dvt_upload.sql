-- Extend the existing authenticated importer in place. No data rewrite,
-- new grants, or changes to the publish and comparison checks.
begin;
set local lock_timeout = '3s';
do $install$
declare
  def text := pg_get_functiondef('dvt_private.manage(text,jsonb)'::regprocedure);
  gate text := $old$  if p_action = 'begin' then$old$;
  abandon text := $old$    update dvt_private.snapshots set status = 'abandoned' where actor = actor_id and status = 'staged';$old$;
  resume text := $new$
    if p_action = 'begin_upload' then
      select s.* into snapshot from dvt_private.snapshots s
      where s.actor=actor_id and s.status='staged' and s.sha256=p_request->>'sha256'
      order by s.captured_at desc limit 1;
      if found then
        if snapshot.source_at is distinct from source_time
           or snapshot.source_date is distinct from source_day
           or snapshot.layout is distinct from (p_request->>'layout')
           or (select array_agg(x.site_code order by x.site_code)
               from dvt_private.snapshot_sites x where x.snapshot_id=snapshot.id)
               is distinct from expected_codes
           or exists (
             select from jsonb_array_elements(p_request->'sites') j
             left join public.locations l on split_part(l.site_code,'-',1)=j->>'code'
             left join dvt_private.snapshot_sites x on x.snapshot_id=snapshot.id and x.site_code=j->>'code'
             where (x.location_id,x.sheet,x.provider,x.takeover,x.cutoff,x.closed_in_workbook,x.expected_records)
               is distinct from
               (l.id,j->>'sheet',j->>'provider',(j->>'takeover')::date,(j->>'cutoff')::date,
                (j->>'closed')::boolean,(j->>'expected')::integer)
           ) then
          raise exception 'Staged DVT metadata changed. Verify the original workbook and location roster.';
        end if;
        -- Return worksheet coordinates only. Never infer an offset from a
        -- count: an interrupted or out-of-order batch can leave gaps.
        return jsonb_build_object('id',snapshot.id,'saved',coalesce((
          select jsonb_object_agg(m.site_code,jsonb_build_object(
            'rows',m.source_rows,'dates',m.ends,'grains',m.grains))
          from dvt_private.period_maps m where m.snapshot_id=snapshot.id
        ),'{}'::jsonb));
      end if;
    end if;
$new$;
begin
  if not pg_try_advisory_xact_lock(98351171) then raise exception 'DVT busy'; end if;
  if cardinality(string_to_array(def,gate)) <> 2
    or cardinality(string_to_array(def,abandon)) <> 2
    or position('begin_upload' in def)>0
    or position('configuration_private.is_super_admin(actor_id)' in def)=0
    or position('dvt_private.write_periods(' in def)=0
    or position('pg_advisory_xact_lock(98351171)' in def)=0
    then raise exception 'Unexpected DVT importer. Review before installing.'; end if;
  def := replace(def,gate,$new$  if p_action in ('begin','begin_upload') then
    if p_action='begin_upload' then
      if not pg_try_advisory_xact_lock(98351171) then raise exception 'DVT busy. Try again later.'; end if;
      select array_agg(site_code order by site_code) into expected_codes from dvt_private.expected_sites;
    end if;$new$);
  execute replace(def,abandon,resume || abandon);
end $install$;
commit;
