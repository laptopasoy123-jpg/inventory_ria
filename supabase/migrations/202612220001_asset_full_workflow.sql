-- ============================================================================
-- MIGRATION: 202612220001_asset_full_workflow.sql
-- Alur Lengkap Modul Aset:
-- 1. Arsip Kode Aset Terpakai (asset_code_archives) agar kode lama tidak pernah terpakai ulang
-- 2. Pengadaan Aset (asset_procurements & asset_procurement_items)
-- 3. Barang Masuk Aset Via PO & Langsung Non-PO (asset_receipts)
-- 4. History Pembayaran Per Unit Aset (asset_payments)
-- 5. Stok Opname Unit Aset (asset_stocktakes & asset_stocktake_items)
-- 6. Status 'missing' (Hilang) & Audit Tracking pada public.assets
-- ============================================================================

-- 1. Arsip Kode Aset Terpakai (History Kode & Perlindungan Kode Unik Permanen)
create table if not exists public.asset_code_archives (
  id uuid primary key default gen_random_uuid(),
  asset_id uuid references public.assets(id) on delete set null,
  category_id uuid not null references public.asset_categories(id),
  prefix text not null,
  sequence_no integer not null check (sequence_no > 0),
  code text not null unique,
  asset_name text not null,
  reason text not null default 'category_changed' check (reason in ('category_changed', 'prefix_changed', 'deleted')),
  new_code text,
  notes text,
  archived_at timestamptz not null default now()
);

create index if not exists idx_asset_code_archives_cat_seq on public.asset_code_archives(category_id, sequence_no);
create index if not exists idx_asset_code_archives_prefix_seq on public.asset_code_archives(prefix, sequence_no);
create index if not exists idx_asset_code_archives_asset on public.asset_code_archives(asset_id);

-- 2. Pengadaan Aset (PO / Rencana Pembelian Aset)
create table if not exists public.asset_procurements (
  id uuid primary key default gen_random_uuid(),
  procurement_no text not null unique,
  po_number text,
  pr_number text,
  procurement_date date not null default current_date,
  expected_date date,
  supplier_id uuid,
  supplier_name text not null,
  vendor_type text not null default 'supplier' check (vendor_type in ('supplier', 'online_shop')),
  department_name text,
  reason text not null,
  funding_source text not null default 'company' check (funding_source in ('company', 'advanced')),
  payment_method text not null default 'transfer' check (payment_method in ('cash', 'transfer')),
  funder_id uuid,
  funder_name text,
  total_amount numeric(14,2) not null default 0 check (total_amount >= 0),
  paid_amount numeric(14,2) not null default 0 check (paid_amount >= 0),
  payment_status text not null default 'unpaid' check (payment_status in ('unpaid', 'partial', 'paid')),
  status text not null default 'ordered' check (status in ('draft', 'ordered', 'partial', 'completed', 'cancelled')),
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.asset_procurement_items (
  id uuid primary key default gen_random_uuid(),
  procurement_id uuid not null references public.asset_procurements(id) on delete cascade,
  category_id uuid not null references public.asset_categories(id),
  name text not null,
  brand_type text,
  ordered_quantity integer not null check (ordered_quantity > 0),
  received_quantity integer not null default 0 check (received_quantity >= 0),
  unit_price numeric(14,2) not null default 0 check (unit_price >= 0),
  pic text,
  location text,
  notes text,
  created_at timestamptz not null default now()
);

create index if not exists idx_asset_proc_items_proc on public.asset_procurement_items(procurement_id);

-- 3. Barang Masuk Aset (Via Pengadaan PO atau Langsung Non-PO)
create table if not exists public.asset_receipts (
  id uuid primary key default gen_random_uuid(),
  receipt_no text not null unique,
  procurement_id uuid references public.asset_procurements(id) on delete set null,
  received_date date not null default current_date,
  supplier_id uuid,
  supplier_name text,
  delivery_note_number text,
  invoice_number text,
  receiver_name text not null,
  reason text,
  funding_source text not null default 'company' check (funding_source in ('company', 'advanced')),
  payment_method text not null default 'transfer' check (payment_method in ('cash', 'transfer')),
  funder_id uuid,
  funder_name text,
  total_value numeric(14,2) not null default 0 check (total_value >= 0),
  initial_paid_amount numeric(14,2) not null default 0 check (initial_paid_amount >= 0),
  proof_key text,
  notes text,
  created_at timestamptz not null default now()
);

create index if not exists idx_asset_receipts_proc on public.asset_receipts(procurement_id);
create index if not exists idx_asset_receipts_date on public.asset_receipts(received_date);

-- 4. Perluasan kolom pada public.assets
alter table public.assets
  add column if not exists procurement_id uuid references public.asset_procurements(id) on delete set null,
  add column if not exists receipt_id uuid references public.asset_receipts(id) on delete set null,
  add column if not exists supplier_name text,
  add column if not exists acquisition_source text not null default 'direct',
  add column if not exists audit_status text,
  add column if not exists last_audited_at timestamptz;

alter table public.assets drop constraint if exists assets_status_check;
alter table public.assets
  add constraint assets_status_check check (status in ('active', 'missing', 'sold', 'disposed', 'other_out'));

create index if not exists idx_assets_procurement on public.assets(procurement_id);
create index if not exists idx_assets_receipt on public.assets(receipt_id);

-- 5. History Pembayaran Per Unit Aset
create table if not exists public.asset_payments (
  id uuid primary key default gen_random_uuid(),
  payment_no text not null unique,
  asset_id uuid not null references public.assets(id) on delete cascade,
  procurement_id uuid references public.asset_procurements(id) on delete set null,
  paid_at date not null default current_date,
  amount numeric(14,2) not null check (amount > 0),
  payment_type text not null default 'full' check (payment_type in ('dp', 'installment', 'full', 'reimbursement')),
  payment_method text not null default 'transfer' check (payment_method in ('cash', 'transfer')),
  funding_source text not null default 'company' check (funding_source in ('company', 'advanced')),
  funder_name text,
  reference_no text,
  proof_key text,
  notes text,
  created_at timestamptz not null default now()
);

create index if not exists idx_asset_payments_asset on public.asset_payments(asset_id);
create index if not exists idx_asset_payments_proc on public.asset_payments(procurement_id);
create index if not exists idx_asset_payments_paid_at on public.asset_payments(paid_at);

-- 6. Stok Opname Unit Aset (Verifikasi Keberadaan Fisik / Hilang)
create table if not exists public.asset_stocktakes (
  id uuid primary key default gen_random_uuid(),
  stocktake_no text not null unique,
  reference_at date not null default current_date,
  officer_name text not null,
  scope_location text,
  scope_category_id uuid references public.asset_categories(id) on delete set null,
  status text not null default 'pending_review' check (status in ('draft', 'pending_review', 'completed')),
  notes text,
  finalized_at timestamptz,
  created_at timestamptz not null default now()
);

create table if not exists public.asset_stocktake_items (
  id uuid primary key default gen_random_uuid(),
  stocktake_id uuid not null references public.asset_stocktakes(id) on delete cascade,
  asset_id uuid not null references public.assets(id) on delete cascade,
  asset_code text not null,
  asset_name text not null,
  expected_location text not null,
  expected_pic text not null,
  check_result text not null default 'found' check (check_result in ('found', 'missing', 'damaged', 'moved')),
  actual_location text,
  notes text,
  created_at timestamptz not null default now()
);

create index if not exists idx_asset_stocktake_items_so on public.asset_stocktake_items(stocktake_id);
create index if not exists idx_asset_stocktake_items_asset on public.asset_stocktake_items(asset_id);

-- RLS & Grants
alter table public.asset_code_archives enable row level security;
alter table public.asset_procurements enable row level security;
alter table public.asset_procurement_items enable row level security;
alter table public.asset_receipts enable row level security;
alter table public.asset_payments enable row level security;
alter table public.asset_stocktakes enable row level security;
alter table public.asset_stocktake_items enable row level security;

drop policy if exists "asset_code_archives_select" on public.asset_code_archives;
create policy "asset_code_archives_select" on public.asset_code_archives for select to authenticated using (true);

drop policy if exists "asset_procurements_select" on public.asset_procurements;
create policy "asset_procurements_select" on public.asset_procurements for select to authenticated using (true);

drop policy if exists "asset_procurement_items_select" on public.asset_procurement_items;
create policy "asset_procurement_items_select" on public.asset_procurement_items for select to authenticated using (true);

drop policy if exists "asset_receipts_select" on public.asset_receipts;
create policy "asset_receipts_select" on public.asset_receipts for select to authenticated using (true);

drop policy if exists "asset_payments_select" on public.asset_payments;
create policy "asset_payments_select" on public.asset_payments for select to authenticated using (true);

drop policy if exists "asset_stocktakes_select" on public.asset_stocktakes;
create policy "asset_stocktakes_select" on public.asset_stocktakes for select to authenticated using (true);

drop policy if exists "asset_stocktake_items_select" on public.asset_stocktake_items;
create policy "asset_stocktake_items_select" on public.asset_stocktake_items for select to authenticated using (true);

grant all privileges on public.asset_code_archives to postgres, service_role;
grant all privileges on public.asset_procurements to postgres, service_role;
grant all privileges on public.asset_procurement_items to postgres, service_role;
grant all privileges on public.asset_receipts to postgres, service_role;
grant all privileges on public.asset_payments to postgres, service_role;
grant all privileges on public.asset_stocktakes to postgres, service_role;
grant all privileges on public.asset_stocktake_items to postgres, service_role;

grant select on public.asset_code_archives to authenticated;
grant select on public.asset_procurements to authenticated;
grant select on public.asset_procurement_items to authenticated;
grant select on public.asset_receipts to authenticated;
grant select on public.asset_payments to authenticated;
grant select on public.asset_stocktakes to authenticated;
grant select on public.asset_stocktake_items to authenticated;

-- ============================================================================
-- 7. Master Referensi Khusus Modul Aset (Selaras dengan Master Inventory)
--    - Daftar Nama Barang Aset (asset_item_names)
--    - Departemen Aset (asset_departments — meniru struktur public.departments)
--    - Supplier Resmi & Toko Online Aset (asset_suppliers — meniru public.suppliers)
-- ============================================================================

create table if not exists public.asset_item_names (
  id uuid primary key default gen_random_uuid(),
  category_id uuid references public.asset_categories(id) on delete set null,
  name text not null unique,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.asset_departments (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,
  name text not null unique,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.asset_suppliers (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,
  name text not null,
  vendor_type text not null default 'supplier' check (vendor_type in ('supplier', 'online_shop')),
  contact_name text,
  phone text,
  address text,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_asset_suppliers_type on public.asset_suppliers(vendor_type);
create index if not exists idx_asset_item_names_cat on public.asset_item_names(category_id);

-- RLS & Grants
alter table public.asset_item_names enable row level security;
alter table public.asset_departments enable row level security;
alter table public.asset_suppliers enable row level security;

drop policy if exists "asset_item_names_select" on public.asset_item_names;
create policy "asset_item_names_select" on public.asset_item_names for select to authenticated using (true);

drop policy if exists "asset_departments_select" on public.asset_departments;
create policy "asset_departments_select" on public.asset_departments for select to authenticated using (true);

drop policy if exists "asset_suppliers_select" on public.asset_suppliers;
create policy "asset_suppliers_select" on public.asset_suppliers for select to authenticated using (true);

grant all privileges on public.asset_item_names to postgres, service_role;
grant all privileges on public.asset_departments to postgres, service_role;
grant all privileges on public.asset_suppliers to postgres, service_role;
grant select on public.asset_item_names to authenticated;
grant select on public.asset_departments to authenticated;
grant select on public.asset_suppliers to authenticated;

-- Seed Master Departemen Aset (meniru & menyalin dari public.departments bila sudah ada)
insert into public.asset_departments (code, name, active)
select code, name, active from public.departments
on conflict (code) do nothing;

insert into public.asset_departments (code, name, active) values
  ('OPS', 'Operasional Produksi', true),
  ('HSE', 'K3 & Keselamatan Kerja', true),
  ('MTC', 'Maintenance & Teknik', true),
  ('LOG', 'Logistik & Gudang', true),
  ('ENG', 'Engineering & Proyek', true)
on conflict (code) do nothing;

-- Seed Supplier Resmi & Toko Online Khusus Aset (Idempoten)
insert into public.asset_suppliers (code, name, vendor_type, contact_name, phone, address, active) values
  ('ASUP-01', 'PT Graha Teknologi Nusantara', 'supplier', 'Andi Pratama', '0812-3000-1100', 'Jakarta Pusat', true),
  ('ASUP-02', 'CV Sentosa Furnitur & Kantor', 'supplier', 'Siti Rahma', '0813-4000-2200', 'Bekasi Barat', true),
  ('ASUP-03', 'PT Armada Niaga Sejahtera', 'supplier', 'Hendra Kusuma', '0811-5000-3300', 'Jakarta Utara', true),
  ('AOL-01', 'Tokopedia (Official Asset Store)', 'online_shop', 'CS Tokopedia', null, 'https://www.tokopedia.com', true),
  ('AOL-02', 'Shopee (Corporate Electronics)', 'online_shop', 'CS Shopee', null, 'https://shopee.co.id', true),
  ('AOL-03', 'Blibli (Business Flagship)', 'online_shop', 'CS Blibli', null, 'https://www.blibli.com', true)
on conflict (code) do nothing;

-- Seed Daftar Nama Barang Aset Default (Idempoten)
insert into public.asset_item_names (name, category_id, active)
select v.name, c.id, true
from (values
  ('AC Split', 'A'),
  ('Televisi / Smart TV', 'A'),
  ('Proyektor', 'A'),
  ('Laptop Kerja', 'B'),
  ('Komputer Desktop / PC', 'B'),
  ('Printer & Scanner', 'B'),
  ('Meja Kerja', 'C'),
  ('Kursi Kantor', 'C'),
  ('Lemari Arsip', 'C'),
  ('Genset / Mesin Peralatan', 'D'),
  ('Mobil Operasional', 'E'),
  ('Motor Operasional', 'E')
) as v(name, prefix)
left join public.asset_categories c on c.prefix = v.prefix
on conflict (name) do nothing;
