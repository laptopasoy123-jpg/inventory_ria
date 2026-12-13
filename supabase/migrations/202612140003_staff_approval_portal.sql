-- ============================================================================
-- MIGRATION: 202612140003_staff_approval_portal.sql
-- Persetujuan (ceklis) Master untuk akun Staff/User + izin lihat Inventory & Aset
-- Aman dijalankan berulang (idempoten).
-- ============================================================================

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

-- Pastikan akun Master/Admin yang sudah ada selalu berstatus approved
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
