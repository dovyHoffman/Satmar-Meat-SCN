-- b883: delivery photo (POD) for meat orders. Each order has a private key for the QR code on its delivery slip.
alter table meat_invoices add column if not exists pod_key text not null default (md5(random()::text || clock_timestamp()::text) || md5(random()::text));
create unique index if not exists meat_invoices_pod_key on meat_invoices(pod_key);
insert into storage.buckets (id, name, public) values ('meat-pod', 'meat-pod', false) on conflict (id) do nothing;
drop policy if exists "meat pod read" on storage.objects;
create policy "meat pod read" on storage.objects for select to authenticated using (bucket_id = 'meat-pod' and (app_has_page('meatbill') or app_has_page('shipping')));
notify pgrst, 'reload schema';
select count(*) filter (where pod_key is not null) as with_key, count(*) as total from meat_invoices;
