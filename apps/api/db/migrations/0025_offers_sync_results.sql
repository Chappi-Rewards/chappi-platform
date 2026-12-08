-- 0025 Offers and stock: an offline sync batch keeps the answer it got, so the same batch sent
-- again gets the same answer and changes nothing. A batch may come from a phone that is not a
-- registered shop device (the owner's own phone), so the device is optional.

alter table offers.sync_batches alter column device_id drop not null;
alter table offers.sync_batches
  add column sent_by uuid,                         -- identity.users(id)
  add column result  jsonb;
alter table offers.sync_batches add constraint sync_batches_result_check
  check (result is not null and jsonb_typeof(result) = 'object');
