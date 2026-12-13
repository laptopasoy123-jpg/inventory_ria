-- ============================================================================
-- MIGRATION: 202612140004_asset_value.sql
-- Tambah kolom nilai rupiah / harga perolehan aset (purchase_value) pada public.assets
-- ============================================================================

alter table public.assets
  add column if not exists purchase_value numeric(14,2) not null default 0 check (purchase_value >= 0);
