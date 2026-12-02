-- Negative production-scope contract: deferred policy and storage surfaces remain absent.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = extensions, public;
select plan(9);
select is(to_regclass('kc_private.storage_deletion_intents')::text, null, 'no account storage re-sweep table');
select is(to_regprocedure('kc_private.account_keep_counterpart_records(uuid)')::text, null, 'no retained-counterpart deletion hook');
select is(to_regprocedure('kc_private.account_cancel_live_handoffs(uuid)')::text, null, 'no immediate pending-deletion handoff cancellation');
select is(to_regprocedure('kc_private.avatar_object_key(text)')::text, null, 'no expanded avatar orphan helper');
select is((select count(*) from storage.buckets where id in ('post-uploads','kc-native-evidence')),0::bigint,'no deferred storage bucket');
select is((select count(*) from information_schema.columns where table_schema='kc_private' and table_name='post_media_processing' and column_name='source_bucket'),0::bigint,'no private-upload source column');
select is((select count(*) from pg_policies where policyname='kc_native_evidence_client_deny'),0::bigint,'no DEV evidence policy');
select is((select attnotnull from pg_attribute where attrelid='public.posts'::regclass and attname='owner_id'),true,'post owner remains required');
select ok(pg_get_functiondef('public.request_account_deletion()'::regprocedure) like '%30 days%', 'account grace remains 30 days');
select * from finish();
rollback;
