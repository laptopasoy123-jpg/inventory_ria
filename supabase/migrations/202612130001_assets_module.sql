-- ============================================================================
-- MIGRATION: 202612130001_assets_module.sql
-- Modul Manajemen Aset (Kategori Prefix Kode Otomatis, Lokasi, PIC, Daftar Aset & Rekap Keluar)
-- ============================================================================

create table if not exists public.asset_categories (
  id uuid primary key default gen_random_uuid(),
  prefix text not null unique check (prefix ~ '^[A-Z]{1,4}$'),
  name text not null unique,
  description text,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.asset_locations (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.asset_pics (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.assets (
  id uuid primary key default gen_random_uuid(),
  category_id uuid not null references public.asset_categories(id),
  code text not null unique,
  sequence_no integer not null check (sequence_no > 0),
  name text not null,
  brand_type text,
  pic text not null,
  location text not null,
  entry_date date not null default current_date,
  photo_key text,
  notes text,
  status text not null default 'active' check (status in ('active', 'sold', 'disposed', 'other_out')),
  exit_date date,
  exit_type text check (exit_type in ('sold', 'disposed', 'other_out')),
  exit_destination text,
  exit_value numeric(14,2) not null default 0 check (exit_value >= 0),
  exit_notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_assets_category_seq on public.assets(category_id, sequence_no);
create index if not exists idx_assets_status on public.assets(status);
create index if not exists idx_assets_entry_date on public.assets(entry_date);
create index if not exists idx_assets_exit_date on public.assets(exit_date);

-- RLS & Grants
alter table public.asset_categories enable row level security;
alter table public.asset_locations enable row level security;
alter table public.asset_pics enable row level security;
alter table public.assets enable row level security;

drop policy if exists "asset_categories_select" on public.asset_categories;
create policy "asset_categories_select" on public.asset_categories for select to authenticated using (true);

drop policy if exists "asset_locations_select" on public.asset_locations;
create policy "asset_locations_select" on public.asset_locations for select to authenticated using (true);

drop policy if exists "asset_pics_select" on public.asset_pics;
create policy "asset_pics_select" on public.asset_pics for select to authenticated using (true);

drop policy if exists "assets_select" on public.assets;
create policy "assets_select" on public.assets for select to authenticated using (true);

grant usage on schema public to postgres, anon, authenticated, service_role;
grant all privileges on public.asset_categories to postgres, service_role;
grant all privileges on public.asset_locations to postgres, service_role;
grant all privileges on public.asset_pics to postgres, service_role;
grant all privileges on public.assets to postgres, service_role;
grant select on public.asset_categories to authenticated;
grant select on public.asset_locations to authenticated;
grant select on public.asset_pics to authenticated;
grant select on public.assets to authenticated;

-- Seed Kategori Aset Default (Idempoten)
insert into public.asset_categories (prefix, name, active) values
  ('A', 'Elektronik', true),
  ('B', 'IT & Komputer', true),
  ('C', 'Furnitur & Kantor', true),
  ('D', 'Mesin & Peralatan', true),
  ('E', 'Kendaraan', true)
on conflict (prefix) do nothing;

-- Seed Lokasi Aset Default (Idempoten)
insert into public.asset_locations (name, active) values
  ('Kantor Pusat', true),
  ('Gudang Utama', true),
  ('Ruang Meeting', true),
  ('Workshop / Lapangan', true),
  ('Pos Security', true)
on conflict (name) do nothing;

-- Seed PIC Aset Default (Idempoten)
insert into public.asset_pics (name, active) values
  ('General Affairs (GA)', true),
  ('IT Support', true),
  ('Kepala Gudang', true),
  ('Tim Operasional', true),
  ('HSE / K3', true)
on conflict (name) do nothing;
