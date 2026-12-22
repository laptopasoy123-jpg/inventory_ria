export type AssetStatus = 'active' | 'missing' | 'sold' | 'disposed' | 'other_out'
export type AssetExitType = 'sold' | 'disposed' | 'other_out'
export type AssetAuditResult = 'found' | 'missing' | 'damaged' | 'moved'
export type AssetPaymentStatus = 'paid' | 'partial' | 'unpaid' | 'no_cost'
export type AssetCodeArchiveReason = 'category_changed' | 'prefix_changed' | 'deleted'

export interface AssetCategory {
  id: string
  prefix: string
  name: string
  active: boolean
}

export interface AssetRefOption {
  id: string
  name: string
  active: boolean
}

export interface AssetItemName {
  id: string
  category_id: string | null
  name: string
  active: boolean
  asset_categories?: { id: string; prefix: string; name: string } | null
}

export interface AssetDepartment {
  id: string
  code: string
  name: string
  active: boolean
}

export interface AssetSupplier {
  id: string
  code: string
  name: string
  vendor_type: 'supplier' | 'online_shop'
  contact_name: string | null
  phone: string | null
  address: string | null
  active: boolean
}

export interface AssetCodeArchive {
  id: string
  asset_id: string | null
  category_id: string
  category_name?: string
  prefix: string
  sequence_no: number
  code: string
  asset_name: string
  reason: AssetCodeArchiveReason
  new_code: string | null
  current_code?: string | null
  notes: string | null
  archived_at: string
}

export interface AssetRecord {
  id: string
  category_id: string
  code: string
  sequence_no: number
  name: string
  brand_type: string | null
  pic: string
  location: string
  entry_date: string
  purchase_value?: number
  supplier_name?: string | null
  acquisition_source?: 'procurement' | 'direct'
  procurement_id?: string | null
  procurement_no?: string | null
  po_number?: string | null
  receipt_id?: string | null
  receipt_no?: string | null
  audit_status?: AssetAuditResult | null
  last_audited_at?: string | null
  paid_amount?: number
  remaining_amount?: number
  payment_status?: AssetPaymentStatus
  payment_count?: number
  code_history?: AssetCodeArchive[]
  photo_key?: string | null
  notes: string | null
  status: AssetStatus
  exit_date: string | null
  exit_type: AssetExitType | null
  exit_destination: string | null
  exit_value: number
  exit_notes: string | null
  created_at: string
  updated_at: string
  asset_categories?: { id: string; prefix: string; name: string } | null
}

export interface AssetSummaryPayload {
  categories: AssetCategory[]
  locations: AssetRefOption[]
  pics: AssetRefOption[]
  itemNames: AssetItemName[]
  departments: AssetDepartment[]
  suppliers: AssetSupplier[]
  assets: AssetRecord[]
  codeArchives: AssetCodeArchive[]
  nextCodes: Record<string, string>
  stats: {
    total: number
    active: number
    missing: number
    exited: number
    sold: number
    disposed: number
    other_out: number
    totalAssetValue: number
    activeAssetValue: number
    exitedAssetValue: number
    totalSoldValue: number
    totalPaidValue: number
    totalUnpaidValue: number
    activeProcurements: number
    totalReceipts: number
    totalStocktakes: number
    archivedCodesCount: number
    byCategory: Array<{
      category_id: string
      prefix: string
      name: string
      total: number
      active: number
      missing: number
      exited: number
      totalValue: number
      activeValue: number
    }>
    byLocation: Array<{
      location: string
      total: number
      active: number
      missing: number
      exited: number
      totalValue: number
      activeValue: number
    }>
  }
}

export interface AssetProcurementItem {
  id: string
  procurement_id: string
  category_id: string
  name: string
  brand_type: string | null
  ordered_quantity: number
  received_quantity: number
  unit_price: number
  pic: string | null
  location: string | null
  notes: string | null
  asset_categories?: { id: string; prefix: string; name: string } | null
}

export interface AssetProcurement {
  id: string
  procurement_no: string
  po_number: string | null
  pr_number: string | null
  procurement_date: string
  expected_date: string | null
  supplier_id: string | null
  supplier_name: string
  vendor_type: 'supplier' | 'online_shop'
  department_name: string | null
  reason: string
  funding_source: 'company' | 'advanced'
  payment_method: 'cash' | 'transfer'
  funder_id: string | null
  funder_name: string | null
  total_amount: number
  paid_amount: number
  remaining_amount: number
  payment_status: 'unpaid' | 'partial' | 'paid'
  status: 'draft' | 'ordered' | 'partial' | 'completed' | 'cancelled'
  notes: string | null
  total_ordered: number
  total_received: number
  progress_percent: number
  items: AssetProcurementItem[]
  receipts?: Array<{ id: string; receipt_no: string; received_date: string; total_value: number }>
  linked_assets?: Array<{ id: string; code: string; name: string; status: string; purchase_value: number }>
}

export interface AssetReceiptRecord {
  id: string
  receipt_no: string
  procurement_id: string | null
  procurement_no: string | null
  po_number: string | null
  source_type: 'procurement' | 'direct'
  received_date: string
  supplier_id: string | null
  supplier_name: string | null
  delivery_note_number: string | null
  invoice_number: string | null
  receiver_name: string
  reason: string | null
  funding_source: 'company' | 'advanced'
  payment_method: 'cash' | 'transfer'
  funder_name: string | null
  total_value: number
  initial_paid_amount: number
  proof_key: string | null
  notes: string | null
  unit_count: number
  assets: AssetRecord[]
}

export interface AssetPaymentRecord {
  id: string
  payment_no: string
  asset_id: string
  procurement_id: string | null
  paid_at: string
  amount: number
  payment_type: 'dp' | 'installment' | 'full' | 'reimbursement'
  payment_method: 'cash' | 'transfer'
  funding_source: 'company' | 'advanced'
  funder_name: string | null
  reference_no: string | null
  proof_key: string | null
  notes: string | null
  asset_code?: string
  asset_name?: string
  asset_brand?: string | null
  asset_category?: string | null
  asset_purchase_value?: number
  asset_supplier?: string | null
  acquisition_source?: 'procurement' | 'direct'
  procurement_no?: string | null
  po_number?: string | null
}

export interface AssetStocktakeItem {
  id: string
  asset_id: string
  asset_code: string
  asset_name: string
  expected_location: string
  expected_pic: string
  check_result: AssetAuditResult
  actual_location: string | null
  notes: string | null
}

export interface AssetStocktakeRecord {
  id: string
  stocktake_no: string
  reference_at: string
  officer_name: string
  scope_location: string | null
  scope_category_id: string | null
  scope_category_name?: string | null
  status: 'draft' | 'pending_review' | 'completed'
  notes: string | null
  finalized_at: string | null
  created_at: string
  items: AssetStocktakeItem[]
  summary: {
    total: number
    found: number
    missing: number
    damaged: number
    moved: number
  }
}

export function todayIso(): string {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

export function assetStatusLabel(status: string): string {
  const map: Record<string, string> = {
    active: 'Aktif',
    missing: 'Hilang',
    sold: 'Dijual',
    disposed: 'Dimusnahkan',
    other_out: 'Keluar Lain',
  }
  return map[status] || status
}

export function assetExitLabel(type?: string | null): string {
  const map: Record<string, string> = {
    sold: 'Dijual',
    disposed: 'Dimusnahkan',
    other_out: 'Keluar Lainnya',
  }
  return (type && map[type]) || '-'
}

export function assetAuditLabel(res?: string | null): string {
  const map: Record<string, string> = {
    found: 'Ada / Sesuai',
    missing: 'Tidak Ada / Hilang',
    damaged: 'Ada (Rusak)',
    moved: 'Pindah Lokasi',
  }
  return (res && map[res]) || 'Belum Opname'
}

export function assetPaymentStatusLabel(status?: string | null): string {
  const map: Record<string, string> = {
    paid: 'Lunas',
    partial: 'Cicilan / Sebagian',
    unpaid: 'Belum Bayar',
    no_cost: 'Tanpa Nominal',
  }
  return (status && map[status]) || 'Belum Bayar'
}

export function assetPaymentTypeLabel(type?: string | null): string {
  const map: Record<string, string> = {
    dp: 'Uang Muka (DP)',
    installment: 'Cicilan',
    full: 'Pelunasan / Penuh',
    reimbursement: 'Reimbursement',
  }
  return (type && map[type]) || 'Pembayaran'
}

export function assetProcurementStatusLabel(status?: string | null): string {
  const map: Record<string, string> = {
    draft: 'Draft',
    ordered: 'Dipesan',
    partial: 'Diterima Sebagian',
    completed: 'Selesai Diterima',
    cancelled: 'Dibatalkan',
  }
  return (status && map[status]) || status || '-'
}

export function assetArchiveReasonLabel(reason?: string | null): string {
  const map: Record<string, string> = {
    category_changed: 'Pindah Kategori',
    prefix_changed: 'Ubah Prefix Kategori',
    deleted: 'Aset Dihapus',
  }
  return (reason && map[reason]) || 'Arsip'
}

export function formatShortIdr(value: number): string {
  const n = Number(value || 0)
  if (n >= 1_000_000_000) return `Rp ${(n / 1_000_000_000).toFixed(1).replace('.0', '')} M`
  if (n >= 1_000_000) return `Rp ${(n / 1_000_000).toFixed(1).replace('.0', '')} Jt`
  if (n >= 1_000) return `Rp ${Math.round(n / 1_000)} Rb`
  return `Rp ${n}`
}
