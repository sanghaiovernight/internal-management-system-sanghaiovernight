begin;

create table if not exists public.pos_payment_signals (
  transfer_code text primary key check (transfer_code ~ '^SH[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{4,10}$'),
  amount numeric not null check (amount > 0),
  raw_text text not null default '',
  received_at timestamptz not null default now()
);

create index if not exists pos_payment_signals_received_idx on public.pos_payment_signals(received_at desc);

alter table public.pos_payment_signals enable row level security;

drop policy if exists pos_payment_signals_read on public.pos_payment_signals;
create policy pos_payment_signals_read on public.pos_payment_signals for select to anon, authenticated using (true);

drop policy if exists pos_payment_signals_insert on public.pos_payment_signals;
create policy pos_payment_signals_insert on public.pos_payment_signals for insert to anon, authenticated with check (amount > 0);

drop policy if exists pos_payment_signals_update on public.pos_payment_signals;
create policy pos_payment_signals_update on public.pos_payment_signals for update to anon, authenticated using (true) with check (amount > 0);

grant select, insert, update on public.pos_payment_signals to anon, authenticated;

notify pgrst, 'reload schema';
commit;
