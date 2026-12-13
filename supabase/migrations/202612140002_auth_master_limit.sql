-- ============================================================================
-- MIGRATION: 202612140002_auth_master_limit.sql
-- Auth Profile Enrichment + Batas Maksimal 2 Akun Master (role = 'admin')
-- Aman dijalankan berulang (idempoten) pada database yang sudah ada.
-- ============================================================================

alter table public.profiles
  add column if not exists email text,
  add column if not exists avatar_url text;

-- Enforce maksimal 2 akun Master (role = 'admin' & active = true) di level database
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

-- Hapus auto-insert trigger pada auth.users agar user yang belum mendaftar
-- TIDAK otomatis dibuatkan profil saat mencoba login Google dari tab Masuk.
-- Pembuatan public.profiles hanya dilakukan lewat alur Daftar Akun (API).
drop trigger if exists on_auth_user_created on auth.users;
drop function if exists public.handle_new_auth_user();

-- Pastikan RLS & hak akses profiles bersih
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

grant usage on schema public to postgres, anon, authenticated, service_role;
grant all privileges on public.profiles to postgres, service_role;
grant select, update on public.profiles to authenticated;
