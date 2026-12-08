-- 0017 Identity: the user's chosen language pack, so it follows them to any device.
-- Null until the user chooses; no language is a default (docs/spec/channels.md).

alter table identity.users
  add column language text
  check (language is null or language ~ '^[a-z]{2,3}(-[A-Z]{2})?$');
comment on column identity.users.language is
  'Language pack code the user chose, such as en or ha; null until they choose.';
