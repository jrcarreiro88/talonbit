create table if not exists chain_snapshot (
  id integer primary key,
  body text not null,
  updated_at bigint not null default 0
);
