begin;
set local lock_timeout = '3s';
set local statement_timeout = '15s';

-- Micrologic prints the label WAReActive instead of a ticket number on some
-- reactivations. Two at one site rejected the whole workbook, and one on a later
-- date was saved as a correction of the earlier one. Identify these rows by
-- location, business date, plan and position within that plan. Real ticket
-- numbers and the WASignup rule are unchanged.
select pg_advisory_xact_lock(761241,1);
lock table membership_private.events, membership_private.revisions, membership_private.observations in share row exclusive mode;

alter table membership_private.events
 add column identity_product text,
 add column identity_occurrence int,
 drop constraint events_identity_date_kind;

-- Give each saved reactivation its own event. Every fact, batch, reason and
-- attribution is kept. Only the event and revision numbers change.
do $split$
declare saved record; target bigint;
begin
 if exists(
  select 1 from membership_private.events e join membership_private.revisions r on r.event_id=e.id
  where e.system='Micrologic' and lower(e.ticket)='wareactive'
  group by e.id,r.business_date having count(*)>1
 ) then raise exception 'Review same-day WAReActive corrections before separating them.';end if;
 for saved in
  select e.system,e.location_id,r.* from membership_private.events e join membership_private.revisions r on r.event_id=e.id
  where e.system='Micrologic' and lower(e.ticket)='wareactive' order by e.id,r.revision
 loop
  if saved.revision=1 then
   update membership_private.events set identity_date=saved.business_date,
    identity_product=lower(btrim(saved.source->>'product')),identity_occurrence=1 where id=saved.event_id;
   continue;
  end if;
  insert into membership_private.events(system,location_id,ticket,identity_date,identity_product,identity_occurrence)
   values(saved.system,saved.location_id,saved.source->>'ticket',saved.business_date,lower(btrim(saved.source->>'product')),1)
   returning id into target;
  insert into membership_private.revisions values(target,1,saved.batch_id,saved.business_date,saved.source,
   saved.employee_id,saved.employee_name,saved.alias_id,saved.attribution,saved.reason);
  update membership_private.observations set event_id=target,revision=1
   where event_id=saved.event_id and revision=saved.revision;
  delete from membership_private.revisions where event_id=saved.event_id and revision=saved.revision;
 end loop;
end $split$;

alter table membership_private.events
 add constraint events_identity_date_kind check ((identity_date is not null)=(system='Micrologic' and lower(ticket) in ('wasignup','wareactive'))),
 add constraint events_identity_reactivation check (
  (identity_product is not null)=(system='Micrologic' and lower(ticket)='wareactive')
  and (identity_occurrence is not null)=(system='Micrologic' and lower(ticket)='wareactive')
  and identity_occurrence>0);
create unique index membership_micrologic_reactivation_key
 on membership_private.events(location_id,identity_date,identity_product,identity_occurrence)
 where system='Micrologic' and lower(ticket)='wareactive';

-- Patch the installed importer so its grants and every other rule stay as they are.
do $patch$
declare
 target constant regprocedure := 'public.pos_membership_import(text,jsonb)'::regprocedure;
 def text := pg_get_functiondef(target);
 edit record;
begin
 for edit in select * from (values
  (1,$a$collision record; event_day date;$a$,
   $b$collision record; event_day date; event_product text; event_occurrence int;$b$),
  (2,$a$lower(x->>'ticket')='wasignup' then lower(x->>'ticket')$a$,
   $b$lower(x->>'ticket') in ('wasignup','wareactive') then lower(x->>'ticket')$b$),
  (3,$a$lower(x->>'ticket')='wasignup' then x->>'date' end$a$,
   $b$lower(x->>'ticket')='wasignup' then x->>'date' end,
  case when system_code='Micrologic' and lower(x->>'ticket')='wareactive'
   then jsonb_build_array(x->>'date',lower(btrim(x->>'product')),coalesce(x->>'occurrence','1')) end$b$),
  (4,$a$'expectedRevision','blankDrbName'] <> '{}'::jsonb$a$,
   $b$'expectedRevision','blankDrbName','occurrence'] <> '{}'::jsonb
   or (item ? 'occurrence' and (system_code<>'Micrologic' or lower(item->>'ticket')<>'wareactive'
     or jsonb_typeof(item->'occurrence')<>'number' or item->>'occurrence' !~ '^[1-9][0-9]{0,3}$'))$b$),
  (5,$a$fact:=item-array['expectedRevision','eligible','blankDrbName'];$a$,
   $b$fact:=item-array['expectedRevision','eligible','blankDrbName','occurrence'];$b$),
  (6,$a$lower(item->>'ticket')='wasignup' then day_date end;$a$,
   $b$lower(item->>'ticket') in ('wasignup','wareactive') then day_date end;
  event_product:=case when system_code='Micrologic' and lower(item->>'ticket')='wareactive' then lower(btrim(item->>'product')) end;
  event_occurrence:=case when event_product is not null then coalesce((item->>'occurrence')::int,1) end;$b$),
  (7,$a$identity_date=event_day and lower(ticket)='wasignup';$a$,
   $b$identity_date=event_day and lower(ticket)=lower(item->>'ticket')
     and identity_product is not distinct from event_product and identity_occurrence is not distinct from event_occurrence;$b$),
  (8,$a$then prev.attribution else attr.status end));$a$,
   $b$then prev.attribution else attr.status end)
   ||case when event_product is null then '{}'::jsonb else jsonb_build_object('product',item->>'product','occurrence',event_occurrence) end);$b$),
  (9,$a$events(system,location_id,ticket,identity_date) values(system_code,loc,item->>'ticket',event_day)$a$,
   $b$events(system,location_id,ticket,identity_date,identity_product,identity_occurrence)
     values(system_code,loc,item->>'ticket',event_day,event_product,event_occurrence)$b$)
 ) t(step,old,new) order by step loop
  if array_length(string_to_array(def,edit.old),1) is distinct from 2 then
   raise exception 'Review installed % before separating reactivation labels (step %)',target,edit.step;
  end if;
  def:=replace(def,edit.old,edit.new);
 end loop;
 execute def;
end $patch$;

commit;
