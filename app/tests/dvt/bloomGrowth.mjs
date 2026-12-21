// From app/ with @electric-sql/pglite installed, run node tests/dvt/bloomGrowth.mjs
import {PGlite} from '@electric-sql/pglite'
import fs from 'node:fs'
import assert from 'node:assert/strict'
const db=new PGlite()
const sql=s=>fs.readFileSync('supabase/migrations/'+s+'.sql','utf8')
const orig=sql('20261209210000_site_performance_reporting_and_widths')
await db.exec(`create schema auth;create schema configuration_private;create schema dvt_private;create role anon;create role authenticated;
create function auth.uid() returns uuid language sql as $$select '00000000-0000-0000-0000-000000000001'::uuid$$;
create table user_profiles(id uuid,role text,is_active boolean,deleted_at timestamptz);
insert into user_profiles values(auth.uid(),'admin',true,null);
create table locations(id uuid,exclude_from_reporting boolean);
insert into locations values(auth.uid(),false);
create table dvt_private.snapshots(id uuid,status text,source_at timestamptz);
insert into dvt_private.snapshots values(auth.uid(),'published',now());
create table dvt_private.snapshot_sites(snapshot_id uuid,location_id uuid,site_code text);
insert into dvt_private.snapshot_sites values(auth.uid(),auth.uid(),'1234');
create table dvt_private.combined_customer_reviews(id bigint,site_code text,review_date date,source text,rating smallint);
insert into dvt_private.combined_customer_reviews values(1,'1234',current_date-extract(dow from current_date)::int-1,'Google',5),(2,'1234',current_date-extract(dow from current_date)::int-1,'Yelp',1);
create table configuration_private.super_admins(user_id uuid);
create function configuration_private.is_super_admin(uuid) returns boolean language sql as $$select true$$;
create table configuration_private.site_performance_layout(singleton bool, layout jsonb,updated_at timestamptz,updated_by uuid);
insert into configuration_private.site_performance_layout(singleton) values(true);`)
await db.exec(orig.slice(orig.indexOf('create or replace'),orig.indexOf('create or replace function dvt_private.report_official_metrics')))
await db.exec(sql('20261221220000_starting_members_layout'))
await db.exec(`select public.site_performance_company_layout('{"order":["name","startingMembers","members"],"hidden":[],"sort":{"col":"startingMembers","dir":"desc"}}')`)
const read=()=>db.query('select reviews,stars from bloom_google_week(array[auth.uid()],current_date-extract(dow from current_date)::int-1)')
assert.deepEqual((await read()).rows,[{reviews:1,stars:5}])
await db.exec("update user_profiles set role='store'")
await assert.rejects(read(),/insufficient_privilege|permission|42501/i)
await db.close()
console.log('OK')
