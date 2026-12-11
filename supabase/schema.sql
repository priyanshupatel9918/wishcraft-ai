-- WishCraft AI - Supabase schema.
-- Run this once: Supabase dashboard > SQL Editor > New query > paste > Run. Safe to re-run.
--
-- Security model: Row Level Security is ON and there are NO policies, so the public (anon)
-- key can read/write nothing. Only your server, using the secret/service_role key stored in
-- Render's environment variables, can access these tables and the photo bucket.

create table if not exists public.orders (
  id text primary key,
  created_at timestamptz not null default now(),
  status text not null default 'new' check (status in ('new','confirmed','paid','in_progress','delivered','cancelled')),
  product_id text not null,
  product_name text not null,
  product_price numeric(10,2) not null,
  currency text not null default 'USD',
  customer_name text not null,
  email text not null,
  receiver_name text not null,
  occasion text not null,
  message text not null,
  photo text,
  notes text not null default '',
  delivered_at timestamptz
);
create index if not exists orders_created_at_idx on public.orders (created_at desc);
alter table public.orders enable row level security;

create table if not exists public.messages (
  id text primary key,
  created_at timestamptz not null default now(),
  name text not null,
  email text not null,
  message text not null
);
create index if not exists messages_created_at_idx on public.messages (created_at desc);
alter table public.messages enable row level security;

-- Make sure the public roles have no direct table access at all.
revoke all on public.orders from anon, authenticated;
revoke all on public.messages from anon, authenticated;

-- Private bucket for customer photos (5 MB limit, images only). Never make this public.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('order-photos', 'order-photos', false, 5242880, array['image/jpeg','image/png','image/webp'])
on conflict (id) do update set public = false, file_size_limit = 5242880,
  allowed_mime_types = array['image/jpeg','image/png','image/webp'];
