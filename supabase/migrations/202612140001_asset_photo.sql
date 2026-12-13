-- ============================================================================
-- MIGRATION: 202612140001_asset_photo.sql
-- Tambah kolom foto per aset (photo_key) pada tabel public.assets
-- ============================================================================

alter table public.assets
  add column if not exists photo_key text;
