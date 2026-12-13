-- ============================================================================
-- SETUP_ASSET_AND_AUTH.sql (FULL ALL-IN-ONE — AMAN DIJALANKAN ULANG / IDEMPOTEN)
-- Mencakup:
--   1. Modul Aset: asset_categories, asset_locations, asset_pics, assets (+ photo_key)
--   2. Auth & Master Limit (maks. 2 akun Master aktif via trigger database)
--   3. Persetujuan (ceklis) Master untuk akun Staff/User + izin lihat Inventory & Aset
--   4. RLS, Grants, & Seed kategori/lokasi/PIC default
-- TIDAK menghapus data Inventory yang sudah ada!
-- ============================================================================

create extension if not exists pgcrypto;

-- ----------------------------------------------------------------------------
-- 1. TABEL MODUL ASET (Kategori Kode Otomatis, Lokasi, PIC, Daftar & Foto Aset)
-- ----------------------------------------------------------------------------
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
  purchase_value numeric(14,2) not null default 0 check (purchase_value >= 0),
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

alter table public.assets add column if not exists photo_key text;
alter table public.assets add column if not exists purchase_value numeric(14,2) not null default 0;

create index if not exists idx_assets_category_seq on public.assets(category_id, sequence_no);
create index if not exists idx_assets_status on public.assets(status);
create index if not exists idx_assets_entry_date on public.assets(entry_date);
create index if not exists idx_assets_exit_date on public.assets(exit_date);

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

-- Seed default kategori, lokasi, & PIC (idempoten)
insert into public.asset_categories (prefix, name, active) values
  ('A', 'Elektronik', true),
  ('B', 'IT & Komputer', true),
  ('C', 'Furnitur & Kantor', true),
  ('D', 'Mesin & Peralatan', true),
  ('E', 'Kendaraan', true)
on conflict (prefix) do nothing;

insert into public.asset_locations (name, active) values
  ('Kantor Pusat', true),
  ('Gudang Utama', true),
  ('Ruang Meeting', true),
  ('Workshop / Lapangan', true),
  ('Pos Security', true)
on conflict (name) do nothing;

insert into public.asset_pics (name, active) values
  ('General Affairs (GA)', true),
  ('IT Support', true),
  ('Kepala Gudang', true),
  ('Tim Operasional', true),
  ('HSE / K3', true)
on conflict (name) do nothing;

-- ----------------------------------------------------------------------------
-- 2. PROFILES: BATAS MAKSIMAL 2 MASTER + PERSETUJUAN (CEKLIS) USER / STAFF
-- ----------------------------------------------------------------------------
alter table public.profiles add column if not exists email text;
alter table public.profiles add column if not exists avatar_url text;
alter table public.profiles add column if not exists approval_status text not null default 'approved';
alter table public.profiles add column if not exists can_view_inventory boolean not null default true;
alter table public.profiles add column if not exists can_view_assets boolean not null default true;
alter table public.profiles add column if not exists approved_at timestamptz;
alter table public.profiles add column if not exists approved_by uuid;

alter table public.profiles
  drop constraint if exists profiles_approval_status_check;

alter table public.profiles
  add constraint profiles_approval_status_check
  check (approval_status in ('pending', 'approved', 'rejected'));

update public.profiles
set
  approval_status = 'approved',
  can_view_inventory = true,
  can_view_assets = true,
  approved_at = coalesce(approved_at, now())
where role = 'admin'::public.user_role
  and (approval_status is distinct from 'approved');

create index if not exists idx_profiles_approval_status on public.profiles(approval_status);
create index if not exists idx_profiles_role on public.profiles(role);

-- Enforce maksimal 2 akun Master (role = 'admin' & active = true)
create or replace function public.enforce_max_two_masters()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  master_count integer;
begin
  if new.role = 'admin'::public.user_role and coalesce(new.active, true) = true then
    select count(*) into master_count
    from public.profiles
    where role = 'admin'::public.user_role
      and active = true
      and id <> new.id;

    if master_count >= 2 then
      raise exception 'Kuota akun Master sudah penuh (maksimal 2 akun Master).';
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_enforce_max_two_masters on public.profiles;
create trigger trg_enforce_max_two_masters
before insert or update on public.profiles
for each row
execute function public.enforce_max_two_masters();

-- Pastikan user yang belum mendaftar TIDAK otomatis dibuatkan profil saat coba login Google
drop trigger if exists on_auth_user_created on auth.users;
drop function if exists public.handle_new_auth_user();

alter table public.profiles enable row level security;

drop policy if exists "profiles_select_own" on public.profiles;
create policy "profiles_select_own"
on public.profiles
for select
to authenticated
using (auth.uid() = id);

drop policy if exists "profiles_update_own_basic" on public.profiles;
create policy "profiles_update_own_basic"
on public.profiles
for update
to authenticated
using (auth.uid() = id)
with check (auth.uid() = id);

grant all privileges on public.profiles to postgres, service_role;
grant select, update on public.profiles to authenticated;
