-- After release authorization, use a trusted SQL connection. Bind the verified
-- production Auth UUID and confirmed sign-in email via session settings
-- tmops.owner_id and tmops.owner_email. Never use editable profile fields.
-- Deploy checklist-access and confirm the Data API hook before activation.
do $$
declare verified uuid;
begin
 if current_setting('tmops.owner_email')='' then raise exception 'Owner email required'; end if;
 select u.id into strict verified from auth.users u join public.user_profiles p on p.id=u.id
 where u.id=current_setting('tmops.owner_id')::uuid
   and lower(u.email)=lower(current_setting('tmops.owner_email'))
   and u.email_confirmed_at is not null and u.deleted_at is null
   and (u.banned_until is null or u.banned_until<=now())
   and p.is_active and p.deleted_at is null and p.role='admin';
 insert into configuration_private.impersonation_owner(user_id) values(verified);
end $$;
-- Verify on the deployed API with a disposable target. Confirm the target ID,
-- allowed and denied writes, operator audit, stop, and ordinary account routing.
-- To disable, clear the singleton and expire all tickets BEFORE removing the hook.
