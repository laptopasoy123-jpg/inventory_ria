import type { SupabaseClient } from '@supabase/supabase-js'
import type {
  AssetCategoryInput,
  AssetCodeArchiveReason,
  AssetDepartmentInput,
  AssetExitInput,
  AssetInput,
  AssetItemNameInput,
  AssetLocationInput,
  AssetPaymentInput,
  AssetPicInput,
  AssetProcurementInput,
  AssetReceiptInput,
  AssetStocktakeCreateInput,
  AssetSupplierInput,
  CategoryInput,
  ConditionTransferInput,
  DepartmentInput,
  EmployeeInput,
  FunderInput,
  IssuanceInput,
  ItemInput,
  OfficerInput,
  OpeningStockInput,
  ProcurementInput,
  ProcurementPaymentInput,
  PurchaseInput,
  ReimbursementInput,
  ReturnInput,
  StocktakeCreateInput,
  SupplierInput,
} from '@inventaris/contracts'
import type { InventoryRow, InventoryService } from './service-types'

export class SupabaseInventoryService implements InventoryService {
  constructor(private db: SupabaseClient) {}

  private async resolveActorId(): Promise<string | null> {
    const { data } = await this.db.from('profiles').select('id').eq('active', true).order('created_at').limit(1).maybeSingle()
    return data?.id ?? null
  }

  private toErr(error: unknown, fallback = 'Terjadi kesalahan database'): Error {
    if (error instanceof Error) return error
    const e = error as { message?: string; details?: string } | null
    return new Error(e?.message || e?.details || fallback)
  }

  private async getCurrentBalance(variantId: string, condition: string): Promise<number> {
    const { data, error } = await this.db
      .from('stock_balances')
      .select('quantity')
      .eq('variant_id', variantId)
      .eq('condition', condition)
      .maybeSingle()
    if (error) throw this.toErr(error)
    return Number(data?.quantity ?? 0)
  }

  private async applyStockMovementDirect(
    variantId: string,
    condition: string,
    delta: number,
    movementType: string,
    referenceType: string,
    referenceId: string,
    actorId: string | null,
    notes: string | null,
    occurredAt: string = new Date().toISOString(),
  ): Promise<number> {
    if (delta === 0) return this.getCurrentBalance(variantId, condition)
    const currentQty = await this.getCurrentBalance(variantId, condition)
    const nextQty = currentQty + delta
    if (nextQty < 0) {
      throw new Error(`Stok tidak mencukupi. Stok saat ini ${currentQty}, perubahan ${delta}`)
    }

    const { error: upsErr } = await this.db
      .from('stock_balances')
      .upsert(
        { variant_id: variantId, condition, quantity: nextQty, updated_at: new Date().toISOString() },
        { onConflict: 'variant_id,condition' },
      )
    if (upsErr) throw this.toErr(upsErr)

    const { error: movErr } = await this.db.from('stock_movements').insert({
      variant_id: variantId,
      condition,
      quantity_delta: delta,
      balance_after: nextQty,
      movement_type: movementType,
      reference_type: referenceType,
      reference_id: referenceId,
      notes,
      occurred_at: occurredAt,
      created_by: actorId,
    })
    if (movErr) throw this.toErr(movErr)
    return nextQty
  }

  private async nextStocktakeNo(): Promise<string> {
    const now = new Date()
    const ym = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}`
    const prefix = `SO-${ym}-`
    const { data } = await this.db
      .from('stocktakes')
      .select('stocktake_no')
      .ilike('stocktake_no', `${prefix}%`)
      .order('stocktake_no', { ascending: false })
      .limit(20)
    let maxSeq = 0
    for (const row of data ?? []) {
      const m = String(row.stocktake_no || '').match(/(\d+)$/)
      if (m) maxSeq = Math.max(maxSeq, Number(m[1]))
    }
    return `${prefix}${String(maxSeq + 1).padStart(5, '0')}`
  }

  private extractQcf(docKey?: unknown): string | null {
    const s = String(docKey || '').trim()
    return s.startsWith('qcf:') ? s.slice(4).trim() || null : null
  }

  private encodeQcf(qcfNumber?: string | null): string | null {
    const clean = (qcfNumber || '').trim()
    return clean ? `qcf:${clean}` : null
  }

  private cleanMarketplaceCode(code?: unknown): string {
    return String(code || '').replace(/\s·\s[a-z0-9]{4}$/i, '').trim()
  }

  private makeAutoCode(prefix: string, name: string): string {
    const slug = name.toUpperCase().replace(/[^A-Z0-9]+/g, '').slice(0, 5) || 'ITEM'
    const rand = crypto.randomUUID().replace(/-/g, '').slice(0, 4).toUpperCase()
    return `${prefix}-${slug}-${rand}`
  }

  async getDashboard(month: number, year: number, period: 'all' | 'year' | 'month' = 'all'): Promise<Record<string, unknown>> {
    const [rpcRes, procsRes, unpaidRes, purchasesRes, issuancesRes] = await Promise.all([
      this.db.rpc('dashboard_summary', { p_month: month, p_year: year }),
      this.db
        .from('procurement_progress_view')
        .select('*')
        .in('status', ['ordered', 'partial'])
        .order('procurement_date', { ascending: false })
        .limit(6),
      this.db
        .from('procurement_progress_view')
        .select('remaining_amount')
        .neq('status', 'cancelled')
        .neq('payment_status', 'paid'),
      this.db
        .from('purchases')
        .select('id, received_date, purchase_items(quantity, item_variants(items(unit)))')
        .limit(5000),
      this.db
        .from('issuances')
        .select('id, issued_at, issuance_items(quantity, item_variants(items(unit)))')
        .limit(5000),
    ])
    if (rpcRes.error) throw rpcRes.error
    const baseData = (rpcRes.data as Record<string, unknown>) || {}
    const pendingPaymentAmount = (unpaidRes.data ?? []).reduce(
      (acc: number, row: Record<string, unknown>) => acc + Number(row.remaining_amount || 0),
      0,
    )

    const yearPrefix = `${year}-`
    const monthPrefix = `${year}-${String(month).padStart(2, '0')}`
    const inPeriod = (dateStr?: string | null) => {
      if (period === 'all') return true
      const d = String(dateStr || '').slice(0, 10)
      if (period === 'year') return d.startsWith(yearPrefix)
      return d.startsWith(monthPrefix)
    }

    type TxItemRow = { quantity: number; item_variants?: { items?: { unit?: string } | null } | null }
    const purchasesList = (purchasesRes.data ?? []) as Array<{ id: string; received_date: string; purchase_items?: TxItemRow[] }>
    const issuancesList = (issuancesRes.data ?? []) as Array<{ id: string; issued_at: string; issuance_items?: TxItemRow[] }>

    const flowMap = new Map<string, { unit: string; incoming: number; outgoing: number; incomingTx: number; outgoingTx: number }>()
    const ensureUnit = (unit: string) => {
      let entry = flowMap.get(unit)
      if (!entry) {
        entry = { unit, incoming: 0, outgoing: 0, incomingTx: 0, outgoingTx: 0 }
        flowMap.set(unit, entry)
      }
      return entry
    }

    let incomingTxCount = 0
    for (const pur of purchasesList) {
      if (!inPeriod(pur.received_date)) continue
      incomingTxCount += 1
      const seenUnits = new Set<string>()
      for (const it of pur.purchase_items ?? []) {
        const unit = it.item_variants?.items?.unit || 'pcs'
        const cur = ensureUnit(unit)
        cur.incoming += Number(it.quantity || 0)
        seenUnits.add(unit)
      }
      for (const u of seenUnits) ensureUnit(u).incomingTx += 1
    }

    let outgoingTxCount = 0
    for (const iss of issuancesList) {
      if (!inPeriod(iss.issued_at)) continue
      outgoingTxCount += 1
      const seenUnits = new Set<string>()
      for (const it of iss.issuance_items ?? []) {
        const unit = it.item_variants?.items?.unit || 'pcs'
        const cur = ensureUnit(unit)
        cur.outgoing += Number(it.quantity || 0)
        seenUnits.add(unit)
      }
      for (const u of seenUnits) ensureUnit(u).outgoingTx += 1
    }

    const periodFlow = [...flowMap.values()].sort((a, b) => a.unit.localeCompare(b.unit))

    // Rebuild clean monthlyFlow for the active year from actual purchases & issuances (excluding deleted ghost rows)
    const monthLabels = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
    const stockUnits = Array.isArray(baseData.stockByUnit)
      ? (baseData.stockByUnit as Array<{ unit: string }>).map((x) => x.unit)
      : []
    const allUnits = [...new Set([...stockUnits, ...flowMap.keys()])].sort()
    const monthlyMap = new Map<string, { month: string; unit: string; incoming: number; outgoing: number }>()
    for (const ml of monthLabels) {
      for (const unit of allUnits) {
        monthlyMap.set(`${ml}|${unit}`, { month: ml, unit, incoming: 0, outgoing: 0 })
      }
    }
    for (const pur of purchasesList) {
      const d = String(pur.received_date || '').slice(0, 10)
      if (!d.startsWith(yearPrefix)) continue
      const mIdx = Number(d.slice(5, 7)) - 1
      const ml = monthLabels[mIdx]
      if (!ml) continue
      for (const it of pur.purchase_items ?? []) {
        const unit = it.item_variants?.items?.unit || 'pcs'
        const key = `${ml}|${unit}`
        const cell = monthlyMap.get(key) ?? { month: ml, unit, incoming: 0, outgoing: 0 }
        cell.incoming += Number(it.quantity || 0)
        monthlyMap.set(key, cell)
      }
    }
    for (const iss of issuancesList) {
      const d = String(iss.issued_at || '').slice(0, 10)
      if (!d.startsWith(yearPrefix)) continue
      const mIdx = Number(d.slice(5, 7)) - 1
      const ml = monthLabels[mIdx]
      if (!ml) continue
      for (const it of iss.issuance_items ?? []) {
        const unit = it.item_variants?.items?.unit || 'pcs'
        const key = `${ml}|${unit}`
        const cell = monthlyMap.get(key) ?? { month: ml, unit, incoming: 0, outgoing: 0 }
        cell.outgoing += Number(it.quantity || 0)
        monthlyMap.set(key, cell)
      }
    }
    const monthlyFlow = [...monthlyMap.values()]

    return {
      ...baseData,
      period,
      purchaseCount: incomingTxCount,
      incomingTxCount,
      outgoingTxCount,
      periodFlow,
      monthlyFlow,
      activeProcurements: procsRes.data ?? [],
      activeProcurementCount: (procsRes.data ?? []).length,
      pendingPaymentAmount,
    }
  }

  async getMasterSummary() {
    const [departments, items, variants, employees, suppliers, funders, officers] = await Promise.all([
      this.db.from('departments').select('*').order('name'),
      this.db.from('items').select('*, item_variants(id, size, active)').order('name'),
      this.db.from('inventory_view').select('*').order('name'),
      this.db.from('employees').select('*, departments(name, code)').order('name'),
      this.db.from('suppliers').select('*').order('name'),
      this.db.from('funders').select('*').order('name'),
      this.db.from('system_officers').select('*').order('name'),
    ])
    for (const res of [departments, items, variants, employees, suppliers, funders]) {
      if (res.error) throw res.error
    }
    const cleanedSuppliers = (suppliers.data ?? []).map((s: Record<string, unknown>) => ({
      ...s,
      code: s.vendor_type === 'online_shop' ? this.cleanMarketplaceCode(s.code) : s.code,
    }))
    return {
      categories: [],
      departments: departments.data ?? [],
      items: items.data ?? [],
      variants: variants.data ?? [],
      employees: employees.data ?? [],
      suppliers: cleanedSuppliers,
      funders: funders.data ?? [],
      officers: officers.error ? [] : (officers.data ?? []),
    }
  }

  async saveCategory(_id: string | null, input: CategoryInput) {
    return { id: crypto.randomUUID(), code: input.code, name: input.name }
  }

  async deleteCategory(_id: string) {}

  async saveDepartment(id: string | null, input: DepartmentInput) {
    let code = (input.code || '').trim()
    if (!code) {
      if (id) {
        const { data: existing } = await this.db.from('departments').select('code').eq('id', id).maybeSingle()
        code = existing?.code || this.makeAutoCode('DEPT', input.name)
      } else {
        code = this.makeAutoCode('DEPT', input.name)
      }
    }
    const payload = { code, name: input.name, active: input.active }
    const query = id
      ? this.db.from('departments').update(payload).eq('id', id).select().single()
      : this.db.from('departments').insert(payload).select().single()
    const { data, error } = await query
    if (error) throw error
    return data
  }

  async deleteDepartment(id: string) {
    await this.db.from('procurements').update({ department_id: null }).eq('department_id', id)
    const { error } = await this.db.from('departments').delete().eq('id', id)
    if (error) throw this.toErr(error)
  }

  async saveSupplier(id: string | null, input: SupplierInput) {
    const vendorType = input.vendorType ?? 'supplier'
    let code = (input.code || '').trim()
    if (vendorType === 'online_shop') {
      const baseMarketplace = this.cleanMarketplaceCode(code) || 'Marketplace'
      const { data: conflict } = await this.db
        .from('suppliers')
        .select('id')
        .eq('code', baseMarketplace)
        .limit(5)
      const hasOther = (conflict ?? []).some((r: { id: string }) => r.id !== id)
      code = hasOther
        ? `${baseMarketplace} · ${crypto.randomUUID().replace(/-/g, '').slice(0, 4).toLowerCase()}`
        : baseMarketplace
    } else if (!code) {
      if (id) {
        const { data: existing } = await this.db.from('suppliers').select('code').eq('id', id).maybeSingle()
        code = existing?.code || this.makeAutoCode('SUP', input.name)
      } else {
        code = this.makeAutoCode('SUP', input.name)
      }
    }
    const payload = {
      code,
      name: input.name,
      vendor_type: vendorType,
      contact_name: input.contactName ?? null,
      phone: input.phone ?? null,
      address: input.address ?? null,
      active: input.active,
    }
    const query = id
      ? this.db.from('suppliers').update(payload).eq('id', id).select().single()
      : this.db.from('suppliers').insert(payload).select().single()
    const { data, error } = await query
    if (error) throw error
    return { ...data, code: vendorType === 'online_shop' ? this.cleanMarketplaceCode(data.code) : data.code }
  }

  async deleteSupplier(id: string) {
    const { error } = await this.db.from('suppliers').delete().eq('id', id)
    if (error) throw error
  }

  async saveFunder(id: string | null, input: FunderInput) {
    const payload = { name: input.name, phone: input.phone ?? null, notes: input.notes ?? null, active: input.active }
    const query = id
      ? this.db.from('funders').update(payload).eq('id', id).select().single()
      : this.db.from('funders').insert(payload).select().single()
    const { data, error } = await query
    if (error) throw error
    return data
  }

  async deleteFunder(id: string) {
    await this.db.from('procurements').update({ funder_id: null, funding_source: 'company' }).eq('funder_id', id)
    await this.db.from('purchases').update({ funder_id: null, funding_source: 'company' }).eq('funder_id', id)
    const { error } = await this.db.from('funders').delete().eq('id', id)
    if (error) throw this.toErr(error)
  }

  async saveOfficer(id: string | null, input: OfficerInput) {
    const payload = { name: input.name, role_label: input.roleLabel, active: input.active }
    const query = id
      ? this.db.from('system_officers').update(payload).eq('id', id).select().single()
      : this.db.from('system_officers').insert(payload).select().single()
    const { data, error } = await query
    if (error) throw error
    return data
  }

  async deleteOfficer(id: string) {
    const { error } = await this.db.from('system_officers').delete().eq('id', id)
    if (error) throw error
  }

  async saveEmployee(id: string | null, input: EmployeeInput) {
    const payload = {
      nik: input.nik,
      name: input.name,
      position: input.position,
      department_id: input.departmentId,
      contract_status: input.contractStatus,
    }
    const query = id
      ? this.db.from('employees').update(payload).eq('id', id).select('*, departments(name, code)').single()
      : this.db.from('employees').insert(payload).select('*, departments(name, code)').single()
    const { data, error } = await query
    if (error) throw error
    return data
  }

  async deleteEmployee(id: string) {
    const { data: empReturns } = await this.db.from('returns').select('id').eq('employee_id', id)
    const retIds = (empReturns ?? []).map((r: { id: string }) => r.id)
    if (retIds.length) {
      await this.db.from('return_items').delete().in('return_id', retIds)
      await this.db.from('returns').delete().in('id', retIds)
    }
    const { data: empIss } = await this.db.from('issuances').select('id').eq('employee_id', id)
    const issIds = (empIss ?? []).map((i: { id: string }) => i.id)
    if (issIds.length) {
      const { data: issItems } = await this.db.from('issuance_items').select('id').in('issuance_id', issIds)
      const issItemIds = (issItems ?? []).map((x: { id: string }) => x.id)
      if (issItemIds.length) {
        await this.db.from('return_items').delete().in('issuance_item_id', issItemIds)
      }
      await this.db.from('issuance_items').delete().in('issuance_id', issIds)
      await this.db.from('issuances').delete().in('id', issIds)
    }
    const { error } = await this.db.from('employees').delete().eq('id', id)
    if (error) throw this.toErr(error)
  }

  async saveItem(id: string | null, input: ItemInput) {
    const payload = {
      code: input.code,
      name: input.name,
      specification: input.specification ?? null,
      unit: input.unit,
      minimum_stock: input.minimumStock,
      photo_key: input.photoKey ?? null,
      return_required: input.returnRequired,
      active: input.active,
    }
    const { data: item, error } = id
      ? await this.db.from('items').update(payload).eq('id', id).select().single()
      : await this.db.from('items').insert(payload).select().single()
    if (error) throw error

    const sizes = [...new Set(input.sizes.map((s) => s.trim()).filter(Boolean))]
    if (sizes.length) {
      const rows = sizes.map((size) => ({ item_id: item.id, size, active: true }))
      const { error: varErr } = await this.db
        .from('item_variants')
        .upsert(rows, { onConflict: 'item_id,size' })
      if (varErr) throw varErr
    }
    return item
  }

  async deleteItem(id: string) {
    const { data: variants } = await this.db.from('item_variants').select('id').eq('item_id', id)
    const varIds = (variants ?? []).map((v: { id: string }) => v.id)
    if (varIds.length) {
      const { data: issItems } = await this.db.from('issuance_items').select('id').in('variant_id', varIds)
      const issItemIds = (issItems ?? []).map((x: { id: string }) => x.id)
      if (issItemIds.length) {
        await this.db.from('return_items').delete().in('issuance_item_id', issItemIds)
      }
      await this.db.from('issuance_items').delete().in('variant_id', varIds)
      await this.db.from('purchase_items').delete().in('variant_id', varIds)
      await this.db.from('procurement_items').delete().in('variant_id', varIds)
      await this.db.from('opening_stock_items').delete().in('variant_id', varIds)
      await this.db.from('stocktake_items').delete().in('variant_id', varIds)
      await this.db.from('stock_movements').delete().in('variant_id', varIds)
      await this.db.from('stock_balances').delete().in('variant_id', varIds)
      await this.db.from('item_variants').delete().in('id', varIds)
    }
    const { error } = await this.db.from('items').delete().eq('id', id)
    if (error) throw this.toErr(error)
  }

  async listInventory({ page, limit, search, status }: { page: number; limit: number; search?: string; status?: string; categoryId?: string }) {
    let query = this.db.from('inventory_view').select('*', { count: 'exact' })
    if (search) query = query.or(`code.ilike.%${search}%,name.ilike.%${search}%,size.ilike.%${search}%`)
    if (status && status !== 'all') query = query.eq('stock_status', status)
    const { data, count, error } = await query
      .order('name')
      .range((page - 1) * limit, page * limit - 1)
    if (error) throw error
    return {
      data: (data ?? []) as InventoryRow[],
      pagination: { page, limit, total: count ?? 0, totalPages: Math.ceil((count ?? 0) / limit) },
    }
  }

  async listMovements({ variantId, limit = 100 }: { variantId?: string; limit?: number }) {
    let query = this.db
      .from('stock_movements')
      .select('*, item_variants(size, items(code, name, unit)), profiles(full_name)')
      .order('occurred_at', { ascending: false })
      .order('id', { ascending: false })
      .limit(limit)
    if (variantId) query = query.eq('variant_id', variantId)
    const { data, error } = await query
    if (error) throw error
    return data ?? []
  }

  async listOpeningStocks() {
    const { data, error } = await this.db
      .from('opening_stocks')
      .select('*, opening_stock_items(*, item_variants(size, items(code, name, unit)))')
      .order('recorded_at', { ascending: false })
      .limit(50)
    if (error) throw error
    return data ?? []
  }

  async createOpeningStock(input: OpeningStockInput, idempotencyKey: string): Promise<string> {
    const { data, error } = await this.db.rpc('create_opening_stock', {
      p_payload: { ...input, idempotencyKey },
      p_actor: await this.resolveActorId(),
    })
    if (error) throw error
    return data as string
  }

  async updateOpeningStock(id: string, input: OpeningStockInput): Promise<string> {
    const { data, error } = await this.db.rpc('update_opening_stock', {
      p_id: id,
      p_payload: input,
      p_actor: await this.resolveActorId(),
    })
    if (error) throw error
    return data as string
  }

  async deleteOpeningStock(id: string): Promise<void> {
    const actorId = await this.resolveActorId()
    const { data: opRow, error: fetchErr } = await this.db
      .from('opening_stocks')
      .select('id, transaction_no, opening_stock_items(variant_id, condition, quantity)')
      .eq('id', id)
      .maybeSingle()
    if (fetchErr) throw this.toErr(fetchErr)
    if (!opRow) throw new Error('Data stok awal tidak ditemukan')

    const items = (opRow.opening_stock_items ?? []) as Array<{ variant_id: string; condition: string; quantity: number }>
    for (const line of items) {
      const cur = await this.getCurrentBalance(line.variant_id, line.condition)
      const delta = -Math.min(cur, Number(line.quantity))
      if (delta !== 0) {
        await this.applyStockMovementDirect(
          line.variant_id,
          line.condition,
          delta,
          'opening_stock',
          'opening_stock',
          id,
          actorId,
          `Hapus stok awal ${opRow.transaction_no}`,
        )
      }
    }
    const { error: delItemsErr } = await this.db.from('opening_stock_items').delete().eq('opening_stock_id', id)
    if (delItemsErr) throw this.toErr(delItemsErr)
    const { error: delErr } = await this.db.from('opening_stocks').delete().eq('id', id)
    if (delErr) throw this.toErr(delErr)
  }

  async transferCondition(input: ConditionTransferInput): Promise<string> {
    const { data, error } = await this.db.rpc('transfer_stock_condition', {
      p_payload: input,
      p_actor: await this.resolveActorId(),
    })
    if (error) throw error
    return data as string
  }

  async listProcurements({ status, paymentStatus, search, variantId, onlyPendingReceipt }: {
    status?: string
    paymentStatus?: string
    search?: string
    variantId?: string
    onlyPendingReceipt?: boolean
  }) {
    let query = this.db.from('procurement_progress_view').select('*').order('created_at', { ascending: false })
    if (onlyPendingReceipt) query = query.in('status', ['ordered', 'partial'])
    else if (status && status !== 'all') query = query.eq('status', status)
    if (paymentStatus && paymentStatus !== 'all') query = query.eq('payment_status', paymentStatus)
    if (search) {
      query = query.or(`procurement_no.ilike.%${search}%,po_number.ilike.%${search}%,pr_number.ilike.%${search}%,document_key.ilike.%${search}%,supplier_name.ilike.%${search}%,reason.ilike.%${search}%`)
    }
    const { data: procs, error } = await query.limit(100)
    if (error) throw error
    if (!procs?.length) return []

    const ids = procs.map((p: Record<string, unknown>) => String(p.id))
    const { data: items, error: itemErr } = await this.db
      .from('procurement_items')
      .select('*, item_variants(id, size, items(id, code, name, unit, photo_key))')
      .in('procurement_id', ids)
    if (itemErr) throw itemErr

    const byProc = new Map<string, Record<string, unknown>[]>()
    for (const item of items ?? []) {
      const arr = byProc.get(item.procurement_id) ?? []
      arr.push(item)
      byProc.set(item.procurement_id, arr)
    }

    let result = procs.map((p: Record<string, unknown>) => ({
      ...p,
      qcf_number: p.qcf_number ?? this.extractQcf(p.document_key),
      items: byProc.get(String(p.id)) ?? [],
    }))
    if (variantId) {
      result = result.filter((p: Record<string, unknown> & { items: Record<string, unknown>[] }) =>
        p.items.some((item: Record<string, unknown>) =>
          item.variant_id === variantId && Number(item.ordered_quantity) > Number(item.received_quantity),
        ),
      )
    }
    return result
  }

  async getProcurement(id: string) {
    const [procRes, itemsRes, receiptsRes, paymentsRes] = await Promise.all([
      this.db.from('procurement_progress_view').select('*').eq('id', id).single(),
      this.db.from('procurement_items').select('*, item_variants(id, size, items(id, code, name, unit, photo_key))').eq('procurement_id', id),
      this.db.from('purchases').select('*, purchase_items(*, item_variants(size, items(code, name, unit, photo_key)))').eq('procurement_id', id).order('received_date', { ascending: false }),
      this.db.from('procurement_payments').select('*').eq('procurement_id', id).order('paid_at', { ascending: false }),
    ])
    if (procRes.error) throw procRes.error
    return {
      ...procRes.data,
      qcf_number: (procRes.data as Record<string, unknown>).qcf_number ?? this.extractQcf((procRes.data as Record<string, unknown>).document_key),
      items: itemsRes.data ?? [],
      receipts: receiptsRes.data ?? [],
      payments: paymentsRes.data ?? [],
    }
  }

  async createProcurement(input: ProcurementInput, idempotencyKey: string): Promise<string> {
    const encodedDocKey = input.qcfNumber !== undefined ? this.encodeQcf(input.qcfNumber) : (input.documentKey ?? null)
    const { data, error } = await this.db.rpc('create_procurement', {
      p_payload: { ...input, documentKey: encodedDocKey, idempotencyKey },
      p_actor: await this.resolveActorId(),
    })
    if (error) throw error
    const procId = data as string
    const patch: Record<string, unknown> = {}
    if (encodedDocKey) patch.document_key = encodedDocKey
    if (input.totalAmount !== undefined) patch.total_amount = Number(input.totalAmount)
    if (Object.keys(patch).length) {
      await this.db.from('procurements').update(patch).eq('id', procId)
    }
    return procId
  }

  async updateProcurement(id: string, input: ProcurementInput): Promise<string> {
    const { data: proc, error: fetchErr } = await this.db
      .from('procurements')
      .select('id, status, paid_amount, procurement_items(id, variant_id, ordered_quantity, received_quantity)')
      .eq('id', id)
      .maybeSingle()
    if (fetchErr) throw this.toErr(fetchErr)
    if (!proc) throw new Error('Pengadaan tidak ditemukan')

    const calcTotal = input.items.reduce((s, item) => s + Number(item.orderedQuantity) * Number(item.unitPrice || 0), 0)
    const payloadTotal = input.totalAmount !== undefined ? Number(input.totalAmount) : calcTotal

    const existingItems = (proc.procurement_items ?? []) as Array<{
      id: string; variant_id: string; ordered_quantity: number; received_quantity: number
    }>
    const existingMap = new Map(existingItems.map((it) => [it.id, it]))
    const keptIds: string[] = []

    for (const line of input.items) {
      if (line.id && existingMap.has(line.id)) {
        const old = existingMap.get(line.id)!
        const { error: uErr } = await this.db
          .from('procurement_items')
          .update({
            variant_id: line.variantId,
            ordered_quantity: Number(line.orderedQuantity),
            received_quantity: Math.min(Number(old.received_quantity || 0), Number(line.orderedQuantity)),
            unit_price: Number(line.unitPrice || 0),
            notes: line.notes || null,
          })
          .eq('id', line.id)
        if (uErr) throw this.toErr(uErr)
        keptIds.push(line.id)
      } else {
        const { data: ins, error: iErr } = await this.db
          .from('procurement_items')
          .insert({
            procurement_id: id,
            variant_id: line.variantId,
            ordered_quantity: Number(line.orderedQuantity),
            unit_price: Number(line.unitPrice || 0),
            notes: line.notes || null,
          })
          .select('id')
          .single()
        if (iErr) throw this.toErr(iErr)
        keptIds.push(String(ins.id))
      }
    }

    const removedIds = existingItems.map((it) => it.id).filter((oid) => !keptIds.includes(oid))
    if (removedIds.length) {
      await this.db.from('purchase_items').update({ procurement_item_id: null }).in('procurement_item_id', removedIds)
      await this.db.from('procurement_items').delete().in('id', removedIds)
    }

    const { data: finalItems } = await this.db
      .from('procurement_items')
      .select('ordered_quantity, received_quantity')
      .eq('procurement_id', id)
    const list = (finalItems ?? []) as Array<{ ordered_quantity: number; received_quantity: number }>
    const totalOrd = list.reduce((s, x) => s + Number(x.ordered_quantity || 0), 0)
    const totalRec = list.reduce((s, x) => s + Number(x.received_quantity || 0), 0)
    const paidAmount = Number(proc.paid_amount || 0)
    const nextPayStatus = paidAmount >= payloadTotal && payloadTotal > 0 ? 'paid' : paidAmount > 0 ? 'partial' : 'unpaid'
    const nextStatus = proc.status === 'cancelled'
      ? 'cancelled'
      : totalRec >= totalOrd && totalOrd > 0
        ? 'completed'
        : totalRec > 0
          ? 'partial'
          : 'ordered'

    const { error: updErr } = await this.db
      .from('procurements')
      .update({
        procurement_date: new Date(input.procurementDate).toISOString().slice(0, 10),
        expected_date: input.expectedDate ? new Date(input.expectedDate).toISOString().slice(0, 10) : null,
        pr_number: input.prNumber || null,
        po_number: input.poNumber || null,
        document_key: input.qcfNumber !== undefined ? this.encodeQcf(input.qcfNumber) : undefined,
        department_id: input.departmentId || null,
        supplier_id: input.supplierId,
        reason: input.reason,
        funding_source: input.fundingSource,
        payment_method: input.paymentMethod,
        funder_id: input.fundingSource === 'advanced' ? (input.funderId || null) : null,
        total_amount: payloadTotal,
        payment_status: nextPayStatus,
        status: nextStatus,
        notes: input.notes || null,
      })
      .eq('id', id)
    if (updErr) throw this.toErr(updErr)
    return id
  }

  async deleteProcurement(id: string): Promise<void> {
    const { data: procItems } = await this.db.from('procurement_items').select('id').eq('procurement_id', id)
    const itemIds = (procItems ?? []).map((x: { id: string }) => x.id)
    if (itemIds.length) {
      await this.db.from('purchase_items').update({ procurement_item_id: null }).in('procurement_item_id', itemIds)
    }
    await this.db.from('purchases').update({ procurement_id: null }).eq('procurement_id', id)
    await this.db.from('procurement_payments').delete().eq('procurement_id', id)
    await this.db.from('procurement_items').delete().eq('procurement_id', id)
    const { error } = await this.db.from('procurements').delete().eq('id', id)
    if (error) throw this.toErr(error)
  }

  async updateProcurementStatus(id: string, status: string, cancelNote?: string) {
    const { data: proc, error: fetchErr } = await this.db
      .from('procurements')
      .select('status, notes, procurement_items(ordered_quantity, received_quantity)')
      .eq('id', id)
      .maybeSingle()
    if (fetchErr) throw this.toErr(fetchErr)
    if (!proc) throw new Error('Pengadaan tidak ditemukan')

    if (status === 'cancelled' && proc.status === 'completed') {
      throw new Error('Pengadaan yang sudah terpenuhi 100% tidak dapat dibatalkan')
    }

    let nextStatus = status
    if (status !== 'cancelled') {
      const items = (proc.procurement_items as Array<{ ordered_quantity: number; received_quantity: number }> | null) ?? []
      const totalOrdered = items.reduce((s, i) => s + Number(i.ordered_quantity || 0), 0)
      const totalReceived = items.reduce((s, i) => s + Number(i.received_quantity || 0), 0)
      if (totalOrdered > 0 && totalReceived >= totalOrdered) {
        nextStatus = 'completed'
      } else if (totalReceived > 0) {
        nextStatus = 'partial'
      } else {
        nextStatus = 'ordered'
      }
    }

    const updatePayload: Record<string, unknown> = { status: nextStatus }
    const cleanedPrevNotes = String(proc.notes || '')
      .replace(/(?:\s*·\s*)?\[(?:Alasan Cancel|Batal Cancel):[^\]]*\]/g, '')
      .replace(/^\s*·\s*/, '')
      .trim()

    if (status === 'cancelled') {
      if (cancelNote?.trim()) {
        const tag = `[Alasan Cancel: ${cancelNote.trim()}]`
        updatePayload.notes = cleanedPrevNotes ? `${cleanedPrevNotes} · ${tag}` : tag
      }
    } else {
      if (cancelNote?.trim()) {
        const tag = `[Batal Cancel: ${cancelNote.trim()}]`
        updatePayload.notes = cleanedPrevNotes ? `${cleanedPrevNotes} · ${tag}` : tag
      } else {
        updatePayload.notes = cleanedPrevNotes || null
      }
    }

    const { error } = await this.db.from('procurements').update(updatePayload).eq('id', id)
    if (error) throw this.toErr(error)
  }

  async createProcurementPayment(input: ProcurementPaymentInput): Promise<string> {
    const { data, error } = await this.db.rpc('create_procurement_payment', {
      p_payload: input,
      p_actor: await this.resolveActorId(),
    })
    if (error) throw error
    return data as string
  }

  async updateProcurementPayment(id: string, input: ProcurementPaymentInput): Promise<string> {
    const { data, error } = await this.db.rpc('update_procurement_payment', {
      p_id: id,
      p_payload: input,
      p_actor: await this.resolveActorId(),
    })
    if (error) throw error
    return data as string
  }

  async deleteProcurementPayment(id: string): Promise<void> {
    const { data: pay, error: fetchErr } = await this.db
      .from('procurement_payments')
      .select('id, procurement_id')
      .eq('id', id)
      .maybeSingle()
    if (fetchErr) throw this.toErr(fetchErr)
    if (!pay) throw new Error('Data pembayaran tidak ditemukan')

    const { error: delErr } = await this.db.from('procurement_payments').delete().eq('id', id)
    if (delErr) throw this.toErr(delErr)

    const [{ data: proc }, { data: remainingPays }] = await Promise.all([
      this.db.from('procurements').select('id, total_amount, funding_source').eq('id', pay.procurement_id).maybeSingle(),
      this.db.from('procurement_payments').select('amount, payment_type').eq('procurement_id', pay.procurement_id),
    ])
    if (proc) {
      const list = (remainingPays ?? []) as Array<{ amount: number; payment_type: string }>
      const newPaid = list.filter((x) => x.payment_type !== 'reimbursement').reduce((s, x) => s + Number(x.amount), 0)
      const newReimb = list.filter((x) => x.payment_type === 'reimbursement').reduce((s, x) => s + Number(x.amount), 0)
      const total = Number(proc.total_amount || 0)
      const paymentStatus = newPaid >= total && total > 0 ? 'paid' : newPaid > 0 ? 'partial' : 'unpaid'
      const reimbStatus = proc.funding_source === 'advanced'
        ? (newReimb >= total ? 'paid' : newReimb > 0 ? 'partially_paid' : 'not_submitted')
        : null
      await this.db
        .from('procurements')
        .update({ paid_amount: newPaid, payment_status: paymentStatus, reimbursement_status: reimbStatus })
        .eq('id', proc.id)
    }
  }

  async listPayments() {
    const { data, error } = await this.db
      .from('procurement_payments')
      .select('*, procurements(procurement_no, po_number, total_amount, funding_source, suppliers(name))')
      .order('paid_at', { ascending: false })
      .limit(100)
    if (error) throw error
    return data ?? []
  }

  async listPurchases({ fundingSource, search }: { fundingSource?: string; search?: string }) {
    let query = this.db
      .from('purchases')
      .select('*, suppliers(name, code, vendor_type), procurements(procurement_no, po_number), purchase_items(*, item_variants(size, items(code, name, unit, photo_key)))')
      .order('received_date', { ascending: false })
      .limit(100)
    if (fundingSource && fundingSource !== 'all') query = query.eq('funding_source', fundingSource)
    if (search) query = query.or(`transaction_no.ilike.%${search}%,po_number.ilike.%${search}%,delivery_note_number.ilike.%${search}%,reason.ilike.%${search}%`)
    const { data, error } = await query
    if (error) throw error
    return data ?? []
  }

  async createPurchaseReceipt(input: PurchaseInput, idempotencyKey: string): Promise<string> {
    const { data, error } = await this.db.rpc('create_purchase_receipt', {
      p_payload: { ...input, idempotencyKey },
      p_actor: await this.resolveActorId(),
    })
    if (error) throw error
    const purchaseId = data as string
    await this.db
      .from('purchases')
      .update({
        total_paid: Number(input.totalPaid || 0),
        funding_source: input.fundingSource ?? 'company',
        payment_method: input.paymentMethod ?? 'transfer',
        funder_id: input.fundingSource === 'advanced' ? (input.funderId || null) : null,
      })
      .eq('id', purchaseId)
    return purchaseId
  }

  async updatePurchaseReceipt(id: string, input: PurchaseInput): Promise<string> {
    const { data, error } = await this.db.rpc('update_purchase_receipt', {
      p_id: id,
      p_payload: input,
      p_actor: await this.resolveActorId(),
    })
    if (error) throw error
    await this.db
      .from('purchases')
      .update({
        total_paid: Number(input.totalPaid || 0),
        funding_source: input.fundingSource ?? 'company',
        payment_method: input.paymentMethod ?? 'transfer',
        funder_id: input.fundingSource === 'advanced' ? (input.funderId || null) : null,
      })
      .eq('id', id)
    return data as string
  }

  async deletePurchaseReceipt(id: string): Promise<void> {
    const actorId = await this.resolveActorId()
    const { data: purRow, error: fetchErr } = await this.db
      .from('purchases')
      .select('id, transaction_no, procurement_id, purchase_items(id, variant_id, condition, quantity, procurement_item_id)')
      .eq('id', id)
      .maybeSingle()
    if (fetchErr) throw this.toErr(fetchErr)
    if (!purRow) throw new Error('Transaksi barang masuk tidak ditemukan')

    const items = (purRow.purchase_items ?? []) as Array<{
      id: string; variant_id: string; condition: string; quantity: number; procurement_item_id: string | null
    }>
    for (const line of items) {
      const cur = await this.getCurrentBalance(line.variant_id, line.condition)
      const delta = -Math.min(cur, Number(line.quantity))
      if (delta !== 0) {
        await this.applyStockMovementDirect(
          line.variant_id,
          line.condition,
          delta,
          'receipt',
          'purchase',
          id,
          actorId,
          `Hapus barang masuk ${purRow.transaction_no}`,
        )
      }
      if (line.procurement_item_id) {
        const { data: pi } = await this.db
          .from('procurement_items')
          .select('received_quantity')
          .eq('id', line.procurement_item_id)
          .maybeSingle()
        if (pi) {
          await this.db
            .from('procurement_items')
            .update({ received_quantity: Math.max(0, Number(pi.received_quantity || 0) - Number(line.quantity)) })
            .eq('id', line.procurement_item_id)
        }
      }
    }

    await this.db.from('reimbursements').delete().eq('purchase_id', id)
    const { error: delItemsErr } = await this.db.from('purchase_items').delete().eq('purchase_id', id)
    if (delItemsErr) throw this.toErr(delItemsErr)
    const { error: delErr } = await this.db.from('purchases').delete().eq('id', id)
    if (delErr) throw this.toErr(delErr)

    if (purRow.procurement_id) {
      const [{ data: proc }, { data: procItems }] = await Promise.all([
        this.db.from('procurements').select('id, status').eq('id', purRow.procurement_id).maybeSingle(),
        this.db.from('procurement_items').select('ordered_quantity, received_quantity').eq('procurement_id', purRow.procurement_id),
      ])
      if (proc && proc.status !== 'cancelled') {
        const list = (procItems ?? []) as Array<{ ordered_quantity: number; received_quantity: number }>
        const totalOrd = list.reduce((s, x) => s + Number(x.ordered_quantity || 0), 0)
        const totalRec = list.reduce((s, x) => s + Number(x.received_quantity || 0), 0)
        const nextStatus = totalRec >= totalOrd && totalOrd > 0 ? 'completed' : totalRec > 0 ? 'partial' : 'ordered'
        await this.db.from('procurements').update({ status: nextStatus }).eq('id', proc.id)
      }
    }
  }

  async listIssuances({ search, employeeId }: { search?: string; employeeId?: string }) {
    let query = this.db
      .from('issuances')
      .select('*, employees(nik, name, position, departments(name)), issuance_items(*, item_variants(size, items(code, name, unit, return_required, photo_key)))')
      .order('issued_at', { ascending: false })
      .limit(100)
    if (employeeId) query = query.eq('employee_id', employeeId)
    if (search) query = query.or(`transaction_no.ilike.%${search}%,officer_name.ilike.%${search}%,notes.ilike.%${search}%`)
    const { data, error } = await query
    if (error) throw error
    return data ?? []
  }

  async listOpenIssuanceItemsByEmployee(employeeId: string) {
    const { data, error } = await this.db
      .from('issuance_items')
      .select('*, issuances!inner(id, transaction_no, issued_at, employee_id), item_variants(id, size, items(code, name, unit, return_required))')
      .eq('issuances.employee_id', employeeId)
    if (error) throw error
    return (data ?? []).filter((row: Record<string, unknown>) => Number(row.quantity) - Number(row.returned_quantity) - Number(row.resolved_lost_quantity) > 0)
  }

  async createIssuance(input: IssuanceInput, idempotencyKey: string): Promise<string> {
    const { data, error } = await this.db.rpc('create_issuance', {
      p_payload: { ...input, idempotencyKey },
      p_actor: await this.resolveActorId(),
    })
    if (error) throw error
    return data as string
  }

  private async detachAndReverseReturnsForIssuanceItems(
    issItemIds: string[],
    issItemMap: Map<string, { variant_id: string }>,
    actorId: string | null,
    reasonPrefix: string,
  ): Promise<void> {
    if (!issItemIds.length) return
    const { data: linkedRetItems } = await this.db
      .from('return_items')
      .select('id, return_id, issuance_item_id, quantity, result, reusable')
      .in('issuance_item_id', issItemIds)

    const retItems = (linkedRetItems ?? []) as Array<{
      id: string; return_id: string; issuance_item_id: string; quantity: number; result: string; reusable?: boolean
    }>
    if (!retItems.length) return

    const touchedReturnIds = new Set<string>()
    for (const ri of retItems) {
      touchedReturnIds.add(ri.return_id)
      const parentItem = issItemMap.get(ri.issuance_item_id)
      if (!parentItem || ri.result === 'lost') continue
      const targetCond =
        ri.result === 'used_good' ? 'used_good'
          : ri.result === 'maintenance' ? 'quarantine'
            : ri.result === 'damaged' && ri.reusable ? 'used_good'
              : null
      if (targetCond) {
        const cur = await this.getCurrentBalance(parentItem.variant_id, targetCond)
        const delta = -Math.min(cur, Number(ri.quantity))
        if (delta !== 0) {
          await this.applyStockMovementDirect(
            parentItem.variant_id,
            targetCond,
            delta,
            'return',
            'return',
            ri.return_id,
            actorId,
            reasonPrefix,
          )
        }
      }
    }

    await this.db.from('return_items').delete().in('id', retItems.map((x) => x.id))
    for (const retId of touchedReturnIds) {
      const { count } = await this.db.from('return_items').select('id', { count: 'exact', head: true }).eq('return_id', retId)
      if ((count ?? 0) === 0) {
        await this.db.from('returns').delete().eq('id', retId)
      }
    }
  }

  async updateIssuance(id: string, input: IssuanceInput): Promise<string> {
    const actorId = await this.resolveActorId()
    const { data: issRow, error: fetchErr } = await this.db
      .from('issuances')
      .select('id, transaction_no, handover_proof_key, issuance_items(id, variant_id, condition, quantity, returned_quantity, resolved_lost_quantity)')
      .eq('id', id)
      .maybeSingle()
    if (fetchErr) throw this.toErr(fetchErr)
    if (!issRow) throw new Error('Transaksi barang keluar tidak ditemukan')

    const oldItems = (issRow.issuance_items ?? []) as Array<{
      id: string; variant_id: string; condition: string; quantity: number; returned_quantity: number; resolved_lost_quantity: number
    }>
    const hasReturns = oldItems.some((it) => Number(it.returned_quantity || 0) > 0 || Number(it.resolved_lost_quantity || 0) > 0)

    if (hasReturns) {
      const issItemMap = new Map(oldItems.map((it) => [it.id, { variant_id: it.variant_id }]))
      await this.detachAndReverseReturnsForIssuanceItems(
        oldItems.map((it) => it.id),
        issItemMap,
        actorId,
        `Revisi barang keluar ${issRow.transaction_no} (penyesuaian pengembalian)`,
      )
    }

    for (const old of oldItems) {
      await this.applyStockMovementDirect(
        old.variant_id,
        old.condition,
        Number(old.quantity),
        'issuance',
        'issuance',
        id,
        actorId,
        `Revisi barang keluar ${issRow.transaction_no} (koreksi)`,
      )
    }

    const { error: delItemsErr } = await this.db.from('issuance_items').delete().eq('issuance_id', id)
    if (delItemsErr) throw this.toErr(delItemsErr)

    const issuedDate = new Date(input.issuedAt).toISOString().slice(0, 10)
    const { error: updErr } = await this.db
      .from('issuances')
      .update({
        issued_at: issuedDate,
        employee_id: input.employeeId,
        officer_name: input.officerName,
        handover_proof_key: input.handoverProofKey || issRow.handover_proof_key || null,
        notes: input.notes || null,
      })
      .eq('id', id)
    if (updErr) throw this.toErr(updErr)

    const occurredAt = this.normalizeReferenceAt(input.issuedAt)
    for (const line of input.items) {
      const reqQty = Number(line.quantity)
      if (!line.condition || line.condition === 'auto') {
        const curNew = await this.getCurrentBalance(line.variantId, 'new')
        const curUsed = await this.getCurrentBalance(line.variantId, 'used_good')
        if (curNew + curUsed < reqQty) {
          throw new Error(`Stok tersedia tidak mencukupi (tersedia ${curNew + curUsed})`)
        }
        const takeNew = Math.min(curNew, reqQty)
        const takeUsed = reqQty - takeNew
        if (takeNew > 0) {
          const { error: iErr } = await this.db.from('issuance_items').insert({
            issuance_id: id, variant_id: line.variantId, condition: 'new', quantity: takeNew, purpose: line.purpose, notes: line.notes || null,
          })
          if (iErr) throw this.toErr(iErr)
          await this.applyStockMovementDirect(line.variantId, 'new', -takeNew, 'issuance', 'issuance', id, actorId, line.purpose, occurredAt)
        }
        if (takeUsed > 0) {
          const { error: iErr } = await this.db.from('issuance_items').insert({
            issuance_id: id, variant_id: line.variantId, condition: 'used_good', quantity: takeUsed, purpose: line.purpose, notes: line.notes || null,
          })
          if (iErr) throw this.toErr(iErr)
          await this.applyStockMovementDirect(line.variantId, 'used_good', -takeUsed, 'issuance', 'issuance', id, actorId, line.purpose, occurredAt)
        }
      } else {
        const { error: iErr } = await this.db.from('issuance_items').insert({
          issuance_id: id, variant_id: line.variantId, condition: line.condition, quantity: reqQty, purpose: line.purpose, notes: line.notes || null,
        })
        if (iErr) throw this.toErr(iErr)
        await this.applyStockMovementDirect(line.variantId, line.condition, -reqQty, 'issuance', 'issuance', id, actorId, line.purpose, occurredAt)
      }
    }

    return id
  }

  async deleteIssuance(id: string): Promise<void> {
    const actorId = await this.resolveActorId()
    const { data: issRow, error: fetchErr } = await this.db
      .from('issuances')
      .select('id, transaction_no, issuance_items(id, variant_id, condition, quantity, returned_quantity, resolved_lost_quantity)')
      .eq('id', id)
      .maybeSingle()
    if (fetchErr) throw this.toErr(fetchErr)
    if (!issRow) throw new Error('Transaksi barang keluar tidak ditemukan')

    const items = (issRow.issuance_items ?? []) as Array<{
      id: string; variant_id: string; condition: string; quantity: number; returned_quantity: number; resolved_lost_quantity: number
    }>
    const issItemMap = new Map(items.map((it) => [it.id, { variant_id: it.variant_id }]))
    await this.detachAndReverseReturnsForIssuanceItems(
      items.map((it) => it.id),
      issItemMap,
      actorId,
      `Hapus barang keluar ${issRow.transaction_no} (pembalikan pengembalian)`,
    )

    for (const line of items) {
      await this.applyStockMovementDirect(
        line.variant_id,
        line.condition,
        Number(line.quantity),
        'issuance',
        'issuance',
        id,
        actorId,
        `Hapus barang keluar ${issRow.transaction_no}`,
      )
    }

    const { error: delItemsErr } = await this.db.from('issuance_items').delete().eq('issuance_id', id)
    if (delItemsErr) throw this.toErr(delItemsErr)
    const { error: delErr } = await this.db.from('issuances').delete().eq('id', id)
    if (delErr) throw this.toErr(delErr)
  }

  async listReturns({ result, search }: { result?: string; search?: string }) {
    let query = this.db
      .from('returns')
      .select('*, employees(nik, name, departments(name)), return_items(*, issuance_items(condition, item_variants(size, items(code, name, unit))))')
      .order('returned_at', { ascending: false })
      .limit(100)
    if (search) query = query.or(`transaction_no.ilike.%${search}%,inspector_name.ilike.%${search}%`)
    const { data, error } = await query
    if (error) throw error
    if (!result || result === 'all') return data ?? []
    return (data ?? []).filter((ret: { return_items?: Array<{ result: string }> }) =>
      (ret.return_items ?? []).some((item: { result: string }) => item.result === result),
    )
  }

  async createReturn(input: ReturnInput, idempotencyKey: string): Promise<string> {
    const { data, error } = await this.db.rpc('create_return', {
      p_payload: { ...input, idempotencyKey },
      p_actor: await this.resolveActorId(),
    })
    if (error) throw error
    return data as string
  }

  async updateReturn(id: string, input: ReturnInput): Promise<string> {
    const { data, error } = await this.db.rpc('update_return', {
      p_id: id,
      p_payload: input,
      p_actor: await this.resolveActorId(),
    })
    if (error) throw error
    return data as string
  }

  async deleteReturn(id: string): Promise<void> {
    const actorId = await this.resolveActorId()
    const { data: retRow, error: fetchErr } = await this.db
      .from('returns')
      .select('id, transaction_no, return_items(id, issuance_item_id, quantity, result, reusable)')
      .eq('id', id)
      .maybeSingle()
    if (fetchErr) throw this.toErr(fetchErr)
    if (!retRow) throw new Error('Transaksi pengembalian tidak ditemukan')

    const items = (retRow.return_items ?? []) as Array<{
      id: string; issuance_item_id: string; quantity: number; result: string; reusable?: boolean
    }>
    for (const old of items) {
      const { data: issueLine } = await this.db
        .from('issuance_items')
        .select('id, variant_id, returned_quantity, resolved_lost_quantity')
        .eq('id', old.issuance_item_id)
        .maybeSingle()
      if (!issueLine) continue

      const qty = Number(old.quantity)
      if (old.result === 'lost') {
        await this.db
          .from('issuance_items')
          .update({ resolved_lost_quantity: Math.max(0, Number(issueLine.resolved_lost_quantity || 0) - qty) })
          .eq('id', issueLine.id)
      } else {
        await this.db
          .from('issuance_items')
          .update({ returned_quantity: Math.max(0, Number(issueLine.returned_quantity || 0) - qty) })
          .eq('id', issueLine.id)

        const targetCond =
          old.result === 'used_good' ? 'used_good'
            : old.result === 'maintenance' ? 'quarantine'
              : old.result === 'damaged' && old.reusable ? 'used_good'
                : null
        if (targetCond) {
          const cur = await this.getCurrentBalance(issueLine.variant_id, targetCond)
          const delta = -Math.min(cur, qty)
          if (delta !== 0) {
            await this.applyStockMovementDirect(
              issueLine.variant_id,
              targetCond,
              delta,
              'return',
              'return',
              id,
              actorId,
              `Hapus pengembalian ${retRow.transaction_no}`,
            )
          }
        }
      }
    }

    const { error: delItemsErr } = await this.db.from('return_items').delete().eq('return_id', id)
    if (delItemsErr) throw this.toErr(delItemsErr)
    const { error: delErr } = await this.db.from('returns').delete().eq('id', id)
    if (delErr) throw this.toErr(delErr)
  }

  async listStocktakes({ status }: { status?: string }) {
    let query = this.db
      .from('stocktakes')
      .select('*, stocktake_items(*, item_variants(size, items(code, name, unit)))')
      .order('created_at', { ascending: false })
      .limit(100)
    if (status && status !== 'all') query = query.eq('status', status)
    const { data, error } = await query
    if (error) throw this.toErr(error)
    return data ?? []
  }

  private normalizeReferenceAt(refInput?: Date | string): string {
    const now = new Date()
    if (!refInput) return now.toISOString()
    const d = new Date(refInput)
    if (Number.isNaN(d.getTime())) return now.toISOString()
    const refDatePart = d.toISOString().slice(0, 10)
    const todayUtc = now.toISOString().slice(0, 10)
    const todayWib = new Date(now.getTime() + 7 * 3600 * 1000).toISOString().slice(0, 10)
    return refDatePart === todayUtc || refDatePart === todayWib ? now.toISOString() : d.toISOString()
  }

  async createStocktake(input: StocktakeCreateInput): Promise<string> {
    const actorId = await this.resolveActorId()
    const nowIso = new Date().toISOString()
    const stocktakeNo = await this.nextStocktakeNo()
    const refTs = this.normalizeReferenceAt(input.referenceAt)

    const { data: stRow, error: insErr } = await this.db
      .from('stocktakes')
      .insert({
        stocktake_no: stocktakeNo,
        reference_at: refTs,
        officer_name: input.officerName,
        status: input.finalizeNow ? 'completed' : 'pending_review',
        submitted_at: nowIso,
        finalized_at: input.finalizeNow ? nowIso : null,
        finalized_by: input.finalizeNow ? actorId : null,
        created_by: actorId,
      })
      .select('id')
      .single()
    if (insErr) throw this.toErr(insErr)
    const stId = String(stRow.id)

    const { data: allBalances, error: balErr } = await this.db
      .from('stock_balances')
      .select('variant_id, condition, quantity')
    if (balErr) throw this.toErr(balErr)
    const balMap = new Map<string, number>()
    for (const b of allBalances ?? []) {
      balMap.set(`${b.variant_id}:${b.condition}`, Number(b.quantity ?? 0))
    }

    const itemRows = input.items.map((line) => {
      const sysQty = balMap.get(`${line.variantId}:${line.condition}`) ?? 0
      const physQty = Number(line.physicalQuantity)
      return {
        stocktake_id: stId,
        variant_id: line.variantId,
        condition: line.condition,
        system_quantity: sysQty,
        physical_quantity: physQty,
        reason: line.reason || null,
        adjustment_quantity: physQty - sysQty,
      }
    })

    const { error: itemsErr } = await this.db.from('stocktake_items').insert(itemRows)
    if (itemsErr) throw this.toErr(itemsErr)

    if (input.finalizeNow) {
      for (const row of itemRows) {
        if (row.adjustment_quantity !== 0) {
          await this.applyStockMovementDirect(
            row.variant_id,
            row.condition,
            row.adjustment_quantity,
            'stocktake_adjustment',
            'stocktake',
            stId,
            actorId,
            row.reason || `Penyesuaian ${stocktakeNo}`,
            nowIso,
          )
        }
      }
    }

    return stId
  }

  async updateStocktake(id: string, input: StocktakeCreateInput): Promise<string> {
    const actorId = await this.resolveActorId()
    const nowIso = new Date().toISOString()
    const { data: stRow, error: fetchErr } = await this.db
      .from('stocktakes')
      .select('id, stocktake_no, status, reference_at, stocktake_items(variant_id, condition, system_quantity, physical_quantity, adjustment_quantity)')
      .eq('id', id)
      .maybeSingle()
    if (fetchErr) throw this.toErr(fetchErr)
    if (!stRow) throw new Error('Stok opname tidak ditemukan')

    const wasCompleted = stRow.status === 'completed'
    const shouldApplyStock = wasCompleted || Boolean(input.finalizeNow)
    const refTs = input.referenceAt ? this.normalizeReferenceAt(input.referenceAt) : stRow.reference_at

    const { data: allBalances, error: balErr } = await this.db
      .from('stock_balances')
      .select('variant_id, condition, quantity')
    if (balErr) throw this.toErr(balErr)
    const balMap = new Map<string, number>()
    for (const b of allBalances ?? []) {
      balMap.set(`${b.variant_id}:${b.condition}`, Number(b.quantity ?? 0))
    }

    const oldMap = new Map<string, { system_quantity: number; adjustment_quantity: number }>()
    for (const old of (stRow.stocktake_items ?? []) as Array<{ variant_id: string; condition: string; system_quantity: number; adjustment_quantity: number | null }>) {
      oldMap.set(`${old.variant_id}:${old.condition}`, {
        system_quantity: Number(old.system_quantity ?? 0),
        adjustment_quantity: Number(old.adjustment_quantity ?? 0),
      })
    }

    const { error: updErr } = await this.db
      .from('stocktakes')
      .update({
        officer_name: input.officerName,
        reference_at: refTs,
        status: shouldApplyStock ? 'completed' : stRow.status,
        finalized_at: shouldApplyStock ? nowIso : null,
        finalized_by: shouldApplyStock ? actorId : null,
      })
      .eq('id', id)
    if (updErr) throw this.toErr(updErr)

    const { error: delItemsErr } = await this.db.from('stocktake_items').delete().eq('stocktake_id', id)
    if (delItemsErr) throw this.toErr(delItemsErr)

    const nextRows = input.items.map((line) => {
      const key = `${line.variantId}:${line.condition}`
      const curBal = balMap.get(key) ?? 0
      const oldRec = oldMap.get(key)
      const physQty = Number(line.physicalQuantity)
      // Preserve pre-SO baseline for variance reporting when editing a completed SO
      const sysQty = wasCompleted && oldRec ? oldRec.system_quantity : curBal
      return {
        stocktake_id: id,
        variant_id: line.variantId,
        condition: line.condition,
        system_quantity: sysQty,
        physical_quantity: physQty,
        reason: line.reason || null,
        adjustment_quantity: physQty - sysQty,
        _deltaToApply: physQty - curBal,
      }
    })

    const { error: insItemsErr } = await this.db
      .from('stocktake_items')
      .insert(nextRows.map(({ _deltaToApply: _, ...dbRow }) => dbRow))
    if (insItemsErr) throw this.toErr(insItemsErr)

    if (shouldApplyStock) {
      for (const row of nextRows) {
        if (row._deltaToApply !== 0) {
          await this.applyStockMovementDirect(
            row.variant_id,
            row.condition,
            row._deltaToApply,
            'stocktake_adjustment',
            'stocktake',
            id,
            actorId,
            row.reason || `Revisi ${stRow.stocktake_no}`,
            nowIso,
          )
        }
      }
    }

    return id
  }

  async deleteStocktake(id: string): Promise<void> {
    const actorId = await this.resolveActorId()
    const { data: stRow, error: fetchErr } = await this.db
      .from('stocktakes')
      .select('id, stocktake_no, status, stocktake_items(variant_id, condition, adjustment_quantity)')
      .eq('id', id)
      .maybeSingle()
    if (fetchErr) throw this.toErr(fetchErr)
    if (!stRow) throw new Error('Stok opname tidak ditemukan')

    if (stRow.status === 'completed') {
      const items = (stRow.stocktake_items ?? []) as Array<{
        variant_id: string; condition: string; adjustment_quantity: number | null
      }>
      for (const old of items) {
        const adj = Number(old.adjustment_quantity ?? 0)
        if (adj === 0) continue
        const curBal = await this.getCurrentBalance(old.variant_id, old.condition)
        let reverseDelta = -adj
        if (curBal + reverseDelta < 0) reverseDelta = -curBal
        if (reverseDelta !== 0) {
          await this.applyStockMovementDirect(
            old.variant_id,
            old.condition,
            reverseDelta,
            'stocktake_adjustment',
            'stocktake',
            id,
            actorId,
            `Hapus ${stRow.stocktake_no} (pembalikan stok)`,
          )
        }
      }
    }

    const { error: delItemsErr } = await this.db.from('stocktake_items').delete().eq('stocktake_id', id)
    if (delItemsErr) throw this.toErr(delItemsErr)
    const { error: delErr } = await this.db.from('stocktakes').delete().eq('id', id)
    if (delErr) throw this.toErr(delErr)
  }

  async finalizeStocktake(stocktakeId: string): Promise<string> {
    const actorId = await this.resolveActorId()
    const nowIso = new Date().toISOString()
    const { data: stRow, error: fetchErr } = await this.db
      .from('stocktakes')
      .select('id, stocktake_no, status, stocktake_items(id, variant_id, condition, physical_quantity, reason)')
      .eq('id', stocktakeId)
      .maybeSingle()
    if (fetchErr) throw this.toErr(fetchErr)
    if (!stRow) throw new Error('Stok opname tidak ditemukan')
    if (stRow.status === 'completed') throw new Error('Stok opname sudah difinalisasi')

    const items = (stRow.stocktake_items ?? []) as Array<{
      id: string; variant_id: string; condition: string; physical_quantity: number; reason: string | null
    }>
    for (const line of items) {
      const curQty = await this.getCurrentBalance(line.variant_id, line.condition)
      const adjustment = Number(line.physical_quantity) - curQty
      if (adjustment !== 0) {
        await this.applyStockMovementDirect(
          line.variant_id,
          line.condition,
          adjustment,
          'stocktake_adjustment',
          'stocktake',
          stocktakeId,
          actorId,
          line.reason || `Penyesuaian ${stRow.stocktake_no}`,
          nowIso,
        )
      }
      await this.db
        .from('stocktake_items')
        .update({ system_quantity: curQty, adjustment_quantity: adjustment })
        .eq('id', line.id)
    }

    const { error: updErr } = await this.db
      .from('stocktakes')
      .update({ status: 'completed', finalized_at: nowIso, finalized_by: actorId })
      .eq('id', stocktakeId)
    if (updErr) throw this.toErr(updErr)
    return stocktakeId
  }

  async createReimbursement(input: ReimbursementInput): Promise<string> {
    const { data, error } = await this.db.rpc('create_reimbursement', {
      p_payload: input,
      p_actor: await this.resolveActorId(),
    })
    if (error) throw error
    return data as string
  }

  async getEmployeeLiabilities() {
    const { data, error } = await this.db
      .from('issuance_items')
      .select('*, issuances(id, transaction_no, issued_at, employee_id, employees(id, nik, name, position, department_id, departments(name))), item_variants(id, size, items(id, code, name, unit, return_required))')
      .order('created_at', { ascending: false })
      .limit(2000)
    if (error) throw error
    return (data ?? []).filter((row: Record<string, unknown>) => Number(row.quantity) - Number(row.returned_quantity) - Number(row.resolved_lost_quantity) > 0)
  }

  // ============================================================
  // Asset Management Module
  // ============================================================
  private formatAssetCode(prefix: string, seq: number): string {
    return `${prefix.toUpperCase()}-${String(seq).padStart(3, '0')}`
  }

  private parseAssetCodeSeq(code: string | null | undefined): number {
    const m = String(code || '').match(/(\d+)$/)
    return m ? Number(m[1]) : 0
  }

  private parseAssetCodePrefix(code: string | null | undefined): string {
    const m = String(code || '').match(/^([A-Za-z]+)-/)
    return m ? m[1]!.toUpperCase() : ''
  }

  private generateAssetDocNo(prefix: string): string {
    const now = new Date()
    const ymd = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(now.getDate()).padStart(2, '0')}`
    const rand = String(Math.floor(1000 + Math.random() * 9000))
    return `${prefix}-${ymd}-${rand}`
  }

  private async computeNextAssetSequence(categoryId: string, prefix: string): Promise<{ seq: number; code: string }> {
    const cleanPrefix = prefix.trim().toUpperCase()
    const [assetsRes, archivesRes] = await Promise.all([
      this.db.from('assets').select('category_id, sequence_no, code'),
      this.db.from('asset_code_archives').select('category_id, prefix, sequence_no, code'),
    ])
    if (assetsRes.error) throw this.toErr(assetsRes.error)

    const usedCodes = new Set<string>()
    let maxSeq = 0

    for (const row of assetsRes.data ?? []) {
      const upperCode = String(row.code || '').toUpperCase()
      if (upperCode) usedCodes.add(upperCode)
      if (String(row.category_id || '') === categoryId || this.parseAssetCodePrefix(upperCode) === cleanPrefix) {
        maxSeq = Math.max(maxSeq, Number(row.sequence_no || 0), this.parseAssetCodeSeq(upperCode))
      }
    }

    if (!archivesRes.error) {
      for (const arch of archivesRes.data ?? []) {
        const upperCode = String(arch.code || '').toUpperCase()
        if (upperCode) usedCodes.add(upperCode)
        if (
          String(arch.category_id || '') === categoryId ||
          String(arch.prefix || '').toUpperCase() === cleanPrefix ||
          this.parseAssetCodePrefix(upperCode) === cleanPrefix
        ) {
          maxSeq = Math.max(maxSeq, Number(arch.sequence_no || 0), this.parseAssetCodeSeq(upperCode))
        }
      }
    }

    let nextSeq = maxSeq + 1
    let code = this.formatAssetCode(cleanPrefix, nextSeq)
    while (usedCodes.has(code)) {
      nextSeq += 1
      code = this.formatAssetCode(cleanPrefix, nextSeq)
    }
    return { seq: nextSeq, code }
  }

  private async insertAssetCodeArchive(params: {
    assetId: string | null
    categoryId: string
    prefix: string
    sequenceNo: number
    code: string
    assetName: string
    reason: AssetCodeArchiveReason
    newCode: string | null
    notes?: string | null
  }) {
    const upperCode = params.code.trim().toUpperCase()
    if (!upperCode) return
    const { error } = await this.db.from('asset_code_archives').upsert(
      {
        asset_id: params.assetId,
        category_id: params.categoryId,
        prefix: params.prefix.trim().toUpperCase(),
        sequence_no: Math.max(1, params.sequenceNo),
        code: upperCode,
        asset_name: params.assetName,
        reason: params.reason,
        new_code: params.newCode,
        notes: params.notes || null,
        archived_at: new Date().toISOString(),
      },
      { onConflict: 'code', ignoreDuplicates: true },
    )
    if (error && !/does not exist|relation/i.test(error.message)) {
      console.warn('Archive code warning:', error.message)
    }
  }

  private async syncAssetProcurementFinancialsDb(procurementId: string | null | undefined) {
    if (!procurementId) return
    const { data: proc } = await this.db
      .from('asset_procurements')
      .select('id, total_amount')
      .eq('id', procurementId)
      .maybeSingle()
    if (!proc) return

    const [payRes, assetRes] = await Promise.all([
      this.db.from('asset_payments').select('amount, asset_id, procurement_id'),
      this.db.from('assets').select('id').eq('procurement_id', procurementId),
    ])
    const assetIdSet = new Set((assetRes.data ?? []).map((a: Record<string, unknown>) => String(a.id)))
    const paid = (payRes.data ?? [])
      .filter((p: Record<string, unknown>) => String(p.procurement_id || '') === procurementId || assetIdSet.has(String(p.asset_id || '')))
      .reduce((s: number, p: Record<string, unknown>) => s + Number(p.amount || 0), 0)
    const total = Number(proc.total_amount || 0)
    const paymentStatus = total > 0 && paid >= total ? 'paid' : paid > 0 ? 'partial' : 'unpaid'

    await this.db
      .from('asset_procurements')
      .update({ paid_amount: paid, payment_status: paymentStatus, updated_at: new Date().toISOString() })
      .eq('id', procurementId)
  }

  async getAssetSummary() {
    const [catRes, locRes, picRes, itemNameRes, deptRes, supRes, assetRes, archRes, payRes, procRes, rcvRes, soRes] = await Promise.all([
      this.db.from('asset_categories').select('*').order('prefix', { ascending: true }),
      this.db.from('asset_locations').select('*').order('name', { ascending: true }),
      this.db.from('asset_pics').select('*').order('name', { ascending: true }),
      this.db.from('asset_item_names').select('*, asset_categories(id, prefix, name)').order('name', { ascending: true }),
      this.db.from('asset_departments').select('*').order('name', { ascending: true }),
      this.db.from('asset_suppliers').select('*').order('name', { ascending: true }),
      this.db
        .from('assets')
        .select('*, asset_categories(id, prefix, name)')
        .order('created_at', { ascending: false }),
      this.db.from('asset_code_archives').select('*').order('archived_at', { ascending: false }),
      this.db.from('asset_payments').select('id, asset_id, amount, paid_at'),
      this.db.from('asset_procurements').select('id, procurement_no, po_number, status, total_amount'),
      this.db.from('asset_receipts').select('id, receipt_no, procurement_id, total_value'),
      this.db.from('asset_stocktakes').select('id'),
    ])
    if (catRes.error) throw this.toErr(catRes.error, 'Tabel asset_categories belum tersedia. Jalankan migrasi 202612130001_assets_module.sql di Supabase.')
    if (assetRes.error) throw this.toErr(assetRes.error, 'Tabel assets belum tersedia. Jalankan migrasi 202612130001_assets_module.sql di Supabase.')

    const categories = (catRes.data ?? []) as Array<Record<string, unknown>>
    const locations = (locRes.error ? [] : (locRes.data ?? [])) as Array<Record<string, unknown>>
    const pics = (picRes.error ? [] : (picRes.data ?? [])) as Array<Record<string, unknown>>
    const itemNames = (itemNameRes.error ? [] : (itemNameRes.data ?? [])) as Array<Record<string, unknown>>
    const departments = (deptRes.error ? [] : (deptRes.data ?? [])) as Array<Record<string, unknown>>
    const suppliers = (supRes.error ? [] : (supRes.data ?? [])) as Array<Record<string, unknown>>
    const rawAssets = (assetRes.data ?? []) as Array<Record<string, unknown>>
    const rawArchives = (archRes.error ? [] : (archRes.data ?? [])) as Array<Record<string, unknown>>
    const rawPayments = (payRes.error ? [] : (payRes.data ?? [])) as Array<Record<string, unknown>>
    const rawProcs = (procRes.error ? [] : (procRes.data ?? [])) as Array<Record<string, unknown>>
    const rawReceipts = (rcvRes.error ? [] : (rcvRes.data ?? [])) as Array<Record<string, unknown>>
    const rawStocktakes = (soRes.error ? [] : (soRes.data ?? [])) as Array<Record<string, unknown>>

    const catById = new Map(categories.map((c) => [String(c.id), c]))
    const assetById = new Map(rawAssets.map((a) => [String(a.id), a]))
    const procById = new Map(rawProcs.map((p) => [String(p.id), p]))
    const rcvById = new Map(rawReceipts.map((r) => [String(r.id), r]))

    const paidByAsset = new Map<string, { paid: number; count: number }>()
    for (const p of rawPayments) {
      const aid = String(p.asset_id || '')
      const cur = paidByAsset.get(aid) || { paid: 0, count: 0 }
      cur.paid += Number(p.amount || 0)
      cur.count += 1
      paidByAsset.set(aid, cur)
    }

    const historyByAsset = new Map<string, Array<Record<string, unknown>>>()
    const codeArchives = rawArchives.map((arch) => {
      const cid = String(arch.category_id || '')
      const aid = arch.asset_id ? String(arch.asset_id) : ''
      if (aid) {
        const list = historyByAsset.get(aid) || []
        list.push(arch)
        historyByAsset.set(aid, list)
      }
      const cat = catById.get(cid)
      const linked = aid ? assetById.get(aid) : undefined
      return {
        ...arch,
        category_name: cat ? String(cat.name || '') : String(arch.prefix || ''),
        current_code: linked ? String(linked.code || '') : (arch.new_code ?? null),
      }
    })

    const assets = rawAssets.map((a) => {
      const aid = String(a.id)
      const payInfo = paidByAsset.get(aid) || { paid: 0, count: 0 }
      const purchaseVal = Number(a.purchase_value || 0)
      const remaining = Math.max(0, purchaseVal - payInfo.paid)
      const paymentStatus =
        purchaseVal <= 0
          ? payInfo.paid > 0 ? 'paid' : 'no_cost'
          : payInfo.paid >= purchaseVal
            ? 'paid'
            : payInfo.paid > 0
              ? 'partial'
              : 'unpaid'
      const proc = a.procurement_id ? procById.get(String(a.procurement_id)) : undefined
      const rcv = a.receipt_id ? rcvById.get(String(a.receipt_id)) : undefined
      return {
        ...a,
        acquisition_source: a.acquisition_source || (a.procurement_id ? 'procurement' : 'direct'),
        paid_amount: payInfo.paid,
        remaining_amount: remaining,
        payment_status: paymentStatus,
        payment_count: payInfo.count,
        code_history: historyByAsset.get(aid) || [],
        procurement_no: proc?.procurement_no ?? null,
        po_number: proc?.po_number ?? null,
        receipt_no: rcv?.receipt_no ?? null,
      }
    })

    // Compute nextCodes considering BOTH live assets AND codeArchives
    const usedCodes = new Set<string>()
    const maxSeqByCat = new Map<string, number>()
    const maxSeqByPrefix = new Map<string, number>()

    for (const a of rawAssets) {
      const cid = String(a.category_id || '')
      const upperCode = String(a.code || '').toUpperCase()
      if (upperCode) usedCodes.add(upperCode)
      const seq = Math.max(Number(a.sequence_no || 0), this.parseAssetCodeSeq(upperCode))
      maxSeqByCat.set(cid, Math.max(maxSeqByCat.get(cid) ?? 0, seq))
      const pfx = this.parseAssetCodePrefix(upperCode)
      if (pfx) maxSeqByPrefix.set(pfx, Math.max(maxSeqByPrefix.get(pfx) ?? 0, seq))
    }

    for (const arch of rawArchives) {
      const cid = String(arch.category_id || '')
      const upperCode = String(arch.code || '').toUpperCase()
      if (upperCode) usedCodes.add(upperCode)
      const seq = Math.max(Number(arch.sequence_no || 0), this.parseAssetCodeSeq(upperCode))
      maxSeqByCat.set(cid, Math.max(maxSeqByCat.get(cid) ?? 0, seq))
      const pfx = String(arch.prefix || this.parseAssetCodePrefix(upperCode)).toUpperCase()
      if (pfx) maxSeqByPrefix.set(pfx, Math.max(maxSeqByPrefix.get(pfx) ?? 0, seq))
    }

    const nextCodes: Record<string, string> = {}
    const byCategory: Array<{
      category_id: string; prefix: string; name: string; total: number; active: number; missing: number; exited: number; totalValue: number; activeValue: number
    }> = []

    for (const cat of categories) {
      const cid = String(cat.id)
      const prefix = String(cat.prefix || 'A').toUpperCase()
      let nextSeq = Math.max(maxSeqByCat.get(cid) ?? 0, maxSeqByPrefix.get(prefix) ?? 0) + 1
      let nextCode = this.formatAssetCode(prefix, nextSeq)
      while (usedCodes.has(nextCode)) {
        nextSeq += 1
        nextCode = this.formatAssetCode(prefix, nextSeq)
      }
      nextCodes[cid] = nextCode

      const catAssets = rawAssets.filter((a) => String(a.category_id) === cid)
      const activeAssets = catAssets.filter((a) => a.status === 'active')
      const missingAssets = catAssets.filter((a) => a.status === 'missing')
      const exitedAssets = catAssets.filter((a) => a.status === 'sold' || a.status === 'disposed' || a.status === 'other_out')
      byCategory.push({
        category_id: cid,
        prefix,
        name: String(cat.name || ''),
        total: catAssets.length,
        active: activeAssets.length,
        missing: missingAssets.length,
        exited: exitedAssets.length,
        totalValue: catAssets.reduce((s, a) => s + Number(a.purchase_value || 0), 0),
        activeValue: activeAssets.reduce((s, a) => s + Number(a.purchase_value || 0), 0),
      })
    }

    const locMap = new Map<string, { location: string; total: number; active: number; missing: number; exited: number; totalValue: number; activeValue: number }>()
    for (const a of rawAssets) {
      const loc = String(a.location || 'Tanpa Lokasi').trim() || 'Tanpa Lokasi'
      const cur = locMap.get(loc) || { location: loc, total: 0, active: 0, missing: 0, exited: 0, totalValue: 0, activeValue: 0 }
      const val = Number(a.purchase_value || 0)
      cur.total += 1
      cur.totalValue += val
      if (a.status === 'active') {
        cur.active += 1
        cur.activeValue += val
      } else if (a.status === 'missing') {
        cur.missing += 1
      } else {
        cur.exited += 1
      }
      locMap.set(loc, cur)
    }
    const byLocation = Array.from(locMap.values()).sort((a, b) => b.total - a.total)

    const active = rawAssets.filter((a) => a.status === 'active').length
    const missing = rawAssets.filter((a) => a.status === 'missing').length
    const sold = rawAssets.filter((a) => a.status === 'sold').length
    const disposed = rawAssets.filter((a) => a.status === 'disposed').length
    const other_out = rawAssets.filter((a) => a.status === 'other_out').length
    const totalAssetValue = rawAssets.reduce((sum, a) => sum + Number(a.purchase_value || 0), 0)
    const activeAssetValue = rawAssets
      .filter((a) => a.status === 'active')
      .reduce((sum, a) => sum + Number(a.purchase_value || 0), 0)
    const exitedAssetValue = rawAssets
      .filter((a) => a.status === 'sold' || a.status === 'disposed' || a.status === 'other_out')
      .reduce((sum, a) => sum + Number(a.purchase_value || 0), 0)
    const totalSoldValue = rawAssets
      .filter((a) => a.status === 'sold')
      .reduce((sum, a) => sum + Number(a.exit_value || 0), 0)
    const poNominal = rawProcs
      .filter((p) => p.status !== 'cancelled')
      .reduce((sum, p) => sum + Number(p.total_amount || 0), 0)
    const directReceiptNominal = rawReceipts
      .filter((r) => !r.procurement_id)
      .reduce((sum, r) => sum + Number(r.total_value || 0), 0)
    const directAssetNominal = rawAssets
      .filter((a) => !a.procurement_id && !a.receipt_id)
      .reduce((sum, a) => sum + Number(a.purchase_value || 0), 0)
    const totalPaidValue = poNominal + directReceiptNominal + directAssetNominal
    const totalUnpaidValue = 0
    const activeProcurements = rawProcs.filter((p) => p.status === 'ordered' || p.status === 'partial').length

    return {
      categories,
      locations,
      pics,
      itemNames,
      departments,
      suppliers,
      assets,
      codeArchives,
      nextCodes,
      stats: {
        total: rawAssets.length,
        active,
        missing,
        exited: sold + disposed + other_out,
        sold,
        disposed,
        other_out,
        totalAssetValue,
        activeAssetValue,
        exitedAssetValue,
        totalSoldValue,
        totalPaidValue,
        totalUnpaidValue,
        activeProcurements,
        totalReceipts: rawReceipts.length,
        totalStocktakes: rawStocktakes.length,
        archivedCodesCount: codeArchives.length,
        byCategory,
        byLocation,
      },
    }
  }

  async listAssetCodeArchives() {
    const summary = await this.getAssetSummary()
    return summary.codeArchives
  }

  async saveAssetCategory(id: string | null, input: AssetCategoryInput) {
    const prefix = input.prefix.trim().toUpperCase()
    const payload = {
      prefix,
      name: input.name.trim(),
      active: input.active ?? true,
      updated_at: new Date().toISOString(),
    }

    if (id) {
      const { data: oldCat } = await this.db
        .from('asset_categories')
        .select('prefix')
        .eq('id', id)
        .maybeSingle()

      const { data, error } = await this.db
        .from('asset_categories')
        .update(payload)
        .eq('id', id)
        .select('*')
        .single()
      if (error) throw this.toErr(error)

      if (oldCat && oldCat.prefix !== prefix) {
        const { data: existingAssets } = await this.db
          .from('assets')
          .select('id, code, name, sequence_no')
          .eq('category_id', id)
          .order('sequence_no', { ascending: true })
        for (const row of existingAssets ?? []) {
          const next = await this.computeNextAssetSequence(id, prefix)
          await this.insertAssetCodeArchive({
            assetId: String(row.id),
            categoryId: id,
            prefix: String(oldCat.prefix),
            sequenceNo: Number(row.sequence_no || 1),
            code: String(row.code),
            assetName: String(row.name || 'Aset'),
            reason: 'prefix_changed',
            newCode: next.code,
            notes: `Prefix kategori diubah dari ${oldCat.prefix} ke ${prefix}`,
          })
          await this.db
            .from('assets')
            .update({ code: next.code, sequence_no: next.seq, updated_at: new Date().toISOString() })
            .eq('id', row.id)
        }
      }
      return data as Record<string, unknown>
    }

    const { data, error } = await this.db
      .from('asset_categories')
      .insert(payload)
      .select('*')
      .single()
    if (error) throw this.toErr(error)
    return data as Record<string, unknown>
  }

  async deleteAssetCategory(id: string) {
    const { count, error: cntErr } = await this.db
      .from('assets')
      .select('id', { count: 'exact', head: true })
      .eq('category_id', id)
    if (cntErr) throw this.toErr(cntErr)
    if ((count ?? 0) > 0) {
      throw new Error('Kategori tidak dapat dihapus karena sudah dipakai oleh data aset.')
    }
    const { count: archCnt } = await this.db
      .from('asset_code_archives')
      .select('id', { count: 'exact', head: true })
      .eq('category_id', id)
    if ((archCnt ?? 0) > 0) {
      throw new Error('Kategori memiliki arsip kode terpakai sehingga tidak dapat dihapus (nonaktifkan saja).')
    }
    const { error } = await this.db.from('asset_categories').delete().eq('id', id)
    if (error) throw this.toErr(error)
  }

  async saveAssetLocation(id: string | null, input: AssetLocationInput) {
    const name = input.name.trim()
    const payload = { name, active: input.active ?? true, updated_at: new Date().toISOString() }
    if (id) {
      const { data: oldRow } = await this.db.from('asset_locations').select('name').eq('id', id).maybeSingle()
      const { data, error } = await this.db.from('asset_locations').update(payload).eq('id', id).select('*').single()
      if (error) throw this.toErr(error)
      if (oldRow && oldRow.name !== name) {
        await this.db.from('assets').update({ location: name, updated_at: payload.updated_at }).eq('location', oldRow.name)
      }
      return data as Record<string, unknown>
    }
    const { data, error } = await this.db.from('asset_locations').insert(payload).select('*').single()
    if (error) throw this.toErr(error, 'Tabel asset_locations belum tersedia. Jalankan migrasi 202612130001_assets_module.sql.')
    return data as Record<string, unknown>
  }

  async deleteAssetLocation(id: string) {
    const { error } = await this.db.from('asset_locations').delete().eq('id', id)
    if (error) throw this.toErr(error)
  }

  async saveAssetPic(id: string | null, input: AssetPicInput) {
    const name = input.name.trim()
    const payload = { name, active: input.active ?? true, updated_at: new Date().toISOString() }
    if (id) {
      const { data: oldRow } = await this.db.from('asset_pics').select('name').eq('id', id).maybeSingle()
      const { data, error } = await this.db.from('asset_pics').update(payload).eq('id', id).select('*').single()
      if (error) throw this.toErr(error)
      if (oldRow && oldRow.name !== name) {
        await this.db.from('assets').update({ pic: name, updated_at: payload.updated_at }).eq('pic', oldRow.name)
      }
      return data as Record<string, unknown>
    }
    const { data, error } = await this.db.from('asset_pics').insert(payload).select('*').single()
    if (error) throw this.toErr(error, 'Tabel asset_pics belum tersedia. Jalankan migrasi 202612130001_assets_module.sql.')
    return data as Record<string, unknown>
  }

  async deleteAssetPic(id: string) {
    const { error } = await this.db.from('asset_pics').delete().eq('id', id)
    if (error) throw this.toErr(error)
  }

  async saveAssetItemName(id: string | null, input: AssetItemNameInput) {
    const payload = {
      name: input.name.trim(),
      category_id: input.categoryId || null,
      active: input.active ?? true,
      updated_at: new Date().toISOString(),
    }
    if (id) {
      const { data, error } = await this.db
        .from('asset_item_names')
        .update(payload)
        .eq('id', id)
        .select('*, asset_categories(id, prefix, name)')
        .single()
      if (error) throw this.toErr(error)
      return data as Record<string, unknown>
    }
    const { data, error } = await this.db
      .from('asset_item_names')
      .insert(payload)
      .select('*, asset_categories(id, prefix, name)')
      .single()
    if (error) throw this.toErr(error, 'Jalankan migrasi 202612220001_asset_full_workflow.sql di Supabase.')
    return data as Record<string, unknown>
  }

  async deleteAssetItemName(id: string) {
    const { error } = await this.db.from('asset_item_names').delete().eq('id', id)
    if (error) throw this.toErr(error)
  }

  async saveAssetDepartment(id: string | null, input: AssetDepartmentInput) {
    const name = input.name.trim()
    const rawCode = (input.code || '').trim().toUpperCase()
    const autoCode = rawCode || name.replace(/[^A-Za-z0-9]/g, '').slice(0, 4).toUpperCase() || `DPT${Math.floor(10 + Math.random() * 89)}`
    const now = new Date().toISOString()
    if (id) {
      const { data: oldRow } = await this.db.from('asset_departments').select('name, code').eq('id', id).maybeSingle()
      const { data, error } = await this.db
        .from('asset_departments')
        .update({ code: rawCode || oldRow?.code || autoCode, name, active: input.active ?? true, updated_at: now })
        .eq('id', id)
        .select('*')
        .single()
      if (error) throw this.toErr(error)
      if (oldRow && oldRow.name !== name) {
        await this.db.from('asset_procurements').update({ department_name: name }).eq('department_name', oldRow.name)
      }
      return data as Record<string, unknown>
    }
    const { data, error } = await this.db
      .from('asset_departments')
      .insert({ code: autoCode, name, active: input.active ?? true, updated_at: now })
      .select('*')
      .single()
    if (error) throw this.toErr(error, 'Jalankan migrasi 202612220001_asset_full_workflow.sql di Supabase.')
    return data as Record<string, unknown>
  }

  async deleteAssetDepartment(id: string) {
    const { error } = await this.db.from('asset_departments').delete().eq('id', id)
    if (error) throw this.toErr(error)
  }

  async saveAssetSupplier(id: string | null, input: AssetSupplierInput) {
    const name = input.name.trim()
    const vendorType = input.vendorType || 'supplier'
    const rawCode = (input.code || '').trim()
    const now = new Date().toISOString()
    const prefix = vendorType === 'online_shop' ? 'AOL' : 'ASUP'
    const autoCode = rawCode || `${prefix}-${Math.floor(100 + Math.random() * 900)}`
    if (id) {
      const { data: oldRow } = await this.db.from('asset_suppliers').select('name, code').eq('id', id).maybeSingle()
      const { data, error } = await this.db
        .from('asset_suppliers')
        .update({
          code: rawCode || oldRow?.code || autoCode,
          name,
          vendor_type: vendorType,
          contact_name: input.contactName?.trim() || null,
          phone: input.phone?.trim() || null,
          address: input.address?.trim() || null,
          active: input.active ?? true,
          updated_at: now,
        })
        .eq('id', id)
        .select('*')
        .single()
      if (error) throw this.toErr(error)
      if (oldRow && oldRow.name !== name) {
        await Promise.all([
          this.db.from('asset_procurements').update({ supplier_name: name }).eq('supplier_name', oldRow.name),
          this.db.from('asset_receipts').update({ supplier_name: name }).eq('supplier_name', oldRow.name),
          this.db.from('assets').update({ supplier_name: name }).eq('supplier_name', oldRow.name),
        ])
      }
      return data as Record<string, unknown>
    }
    const { data, error } = await this.db
      .from('asset_suppliers')
      .insert({
        code: autoCode,
        name,
        vendor_type: vendorType,
        contact_name: input.contactName?.trim() || null,
        phone: input.phone?.trim() || null,
        address: input.address?.trim() || null,
        active: input.active ?? true,
        updated_at: now,
      })
      .select('*')
      .single()
    if (error) throw this.toErr(error, 'Jalankan migrasi 202612220001_asset_full_workflow.sql di Supabase.')
    return data as Record<string, unknown>
  }

  async deleteAssetSupplier(id: string) {
    const { error } = await this.db.from('asset_suppliers').delete().eq('id', id)
    if (error) throw this.toErr(error)
  }

  async saveAsset(id: string | null, input: AssetInput) {
    const { data: cat, error: catErr } = await this.db
      .from('asset_categories')
      .select('id, prefix, name')
      .eq('id', input.categoryId)
      .maybeSingle()
    if (catErr) throw this.toErr(catErr)
    if (!cat) throw new Error('Kategori aset tidak ditemukan.')

    const entryDate = new Date(input.entryDate).toISOString().slice(0, 10)
    const nowIso = new Date().toISOString()

    if (id) {
      const { data: existing, error: exErr } = await this.db
        .from('assets')
        .select('*, asset_categories(id, prefix, name)')
        .eq('id', id)
        .maybeSingle()
      if (exErr) throw this.toErr(exErr)
      if (!existing) throw new Error('Data aset tidak ditemukan.')

      let code = String(existing.code)
      let sequenceNo = Number(existing.sequence_no)
      let archivedOldCode: string | null = null

      if (String(existing.category_id) !== input.categoryId) {
        const next = await this.computeNextAssetSequence(input.categoryId, String(cat.prefix))
        archivedOldCode = code
        const oldCat = existing.asset_categories as { prefix?: string; name?: string } | null
        await this.insertAssetCodeArchive({
          assetId: id,
          categoryId: String(existing.category_id),
          prefix: oldCat?.prefix || this.parseAssetCodePrefix(code) || 'A',
          sequenceNo,
          code,
          assetName: String(existing.name || input.name),
          reason: 'category_changed',
          newCode: next.code,
          notes: `Pindah kategori dari ${oldCat ? `${oldCat.prefix} (${oldCat.name})` : existing.category_id} ke ${cat.prefix} (${cat.name})`,
        })
        code = next.code
        sequenceNo = next.seq
      }

      const updatePayload: Record<string, unknown> = {
        category_id: input.categoryId,
        code,
        sequence_no: sequenceNo,
        name: input.name.trim(),
        brand_type: input.brandType?.trim().toUpperCase() || null,
        pic: input.pic.trim(),
        location: input.location.trim(),
        entry_date: entryDate,
        purchase_value: Number(input.purchaseValue || 0),
        photo_key: input.photoKey?.trim() || null,
        notes: input.notes?.trim() || null,
        updated_at: nowIso,
      }
      if (input.supplierName !== undefined) {
        updatePayload.supplier_name = input.supplierName?.trim() || null
      }

      const { data, error } = await this.db
        .from('assets')
        .update(updatePayload)
        .eq('id', id)
        .select('*, asset_categories(id, prefix, name)')
        .single()
      if (error) throw this.toErr(error, 'Jika error kolom baru, jalankan migrasi 202612220001_asset_full_workflow.sql di Supabase.')
      const result = data as Record<string, unknown>
      if (archivedOldCode) result._archived_old_code = archivedOldCode
      return result
    }

    const next = await this.computeNextAssetSequence(input.categoryId, String(cat.prefix))
    const { data, error } = await this.db
      .from('assets')
      .insert({
        category_id: input.categoryId,
        code: next.code,
        sequence_no: next.seq,
        name: input.name.trim(),
        brand_type: input.brandType?.trim().toUpperCase() || null,
        pic: input.pic.trim(),
        location: input.location.trim(),
        entry_date: entryDate,
        purchase_value: Number(input.purchaseValue || 0),
        supplier_name: input.supplierName?.trim() || null,
        acquisition_source: 'direct',
        photo_key: input.photoKey?.trim() || null,
        notes: input.notes?.trim() || null,
        status: 'active',
        updated_at: nowIso,
      })
      .select('*, asset_categories(id, prefix, name)')
      .single()
    if (error) throw this.toErr(error, 'Jika error kolom baru, jalankan migrasi 202612220001_asset_full_workflow.sql di Supabase.')
    return data as Record<string, unknown>
  }

  async deleteAsset(id: string) {
    const { data: existing } = await this.db
      .from('assets')
      .select('id, category_id, code, sequence_no, name, procurement_id, asset_categories(prefix)')
      .eq('id', id)
      .maybeSingle()
    if (existing) {
      const cat = existing.asset_categories as { prefix?: string } | null
      await this.insertAssetCodeArchive({
        assetId: null,
        categoryId: String(existing.category_id),
        prefix: cat?.prefix || this.parseAssetCodePrefix(String(existing.code)) || 'A',
        sequenceNo: Number(existing.sequence_no || 1),
        code: String(existing.code),
        assetName: String(existing.name || 'Aset'),
        reason: 'deleted',
        newCode: null,
        notes: 'Unit aset dihapus dari daftar aktif',
      })
    }
    const { error } = await this.db.from('assets').delete().eq('id', id)
    if (error) throw this.toErr(error)
    if (existing?.procurement_id) {
      await this.syncAssetProcurementFinancialsDb(String(existing.procurement_id))
    }
  }

  async recordAssetExit(id: string, input: AssetExitInput) {
    const exitDate = new Date(input.exitDate).toISOString().slice(0, 10)
    const { data, error } = await this.db
      .from('assets')
      .update({
        status: input.exitType,
        exit_type: input.exitType,
        exit_date: exitDate,
        exit_destination: input.exitDestination?.trim() || null,
        exit_value: input.exitType === 'sold' ? Number(input.exitValue || 0) : 0,
        exit_notes: input.exitNotes?.trim() || null,
        updated_at: new Date().toISOString(),
      })
      .eq('id', id)
      .select('*, asset_categories(id, prefix, name)')
      .single()
    if (error) throw this.toErr(error)
    return data as Record<string, unknown>
  }

  async restoreAsset(id: string) {
    const { data, error } = await this.db
      .from('assets')
      .update({
        status: 'active',
        exit_type: null,
        exit_date: null,
        exit_destination: null,
        exit_value: 0,
        exit_notes: null,
        audit_status: 'found',
        updated_at: new Date().toISOString(),
      })
      .eq('id', id)
      .select('*, asset_categories(id, prefix, name)')
      .single()
    if (error) throw this.toErr(error)
    return data as Record<string, unknown>
  }

  // ---- Asset Procurements (Pengadaan Aset) ----
  async listAssetProcurements(params?: { status?: string; search?: string }) {
    const [procRes, rcvRes, assetRes] = await Promise.all([
      this.db
        .from('asset_procurements')
        .select('*, items:asset_procurement_items(*, asset_categories(id, prefix, name))')
        .order('procurement_date', { ascending: false })
        .order('created_at', { ascending: false }),
      this.db.from('asset_receipts').select('id, receipt_no, procurement_id, received_date, total_value'),
      this.db.from('assets').select('id, code, name, status, purchase_value, procurement_id'),
    ])
    if (procRes.error) throw this.toErr(procRes.error, 'Jalankan migrasi 202612220001_asset_full_workflow.sql di Supabase.')

    const q = (params?.search || '').trim().toLowerCase()
    const receipts = (rcvRes.error ? [] : (rcvRes.data ?? [])) as Array<Record<string, unknown>>
    const assets = (assetRes.error ? [] : (assetRes.data ?? [])) as Array<Record<string, unknown>>

    return ((procRes.data ?? []) as Array<Record<string, unknown>>)
      .filter((p) => {
        if (params?.status && params.status !== 'all' && p.status !== params.status) return false
        if (!q) return true
        const items = (p.items as Array<Record<string, unknown>> | undefined) ?? []
        return (
          String(p.procurement_no || '').toLowerCase().includes(q) ||
          String(p.po_number || '').toLowerCase().includes(q) ||
          String(p.supplier_name || '').toLowerCase().includes(q) ||
          String(p.reason || '').toLowerCase().includes(q) ||
          items.some((it) => String(it.name || '').toLowerCase().includes(q))
        )
      })
      .map((p) => {
        const items = (p.items as Array<Record<string, unknown>> | undefined) ?? []
        const totalOrdered = items.reduce((s, it) => s + Number(it.ordered_quantity || 0), 0)
        const totalReceived = items.reduce((s, it) => s + Number(it.received_quantity || 0), 0)
        const progressPercent = totalOrdered > 0 ? Math.min(100, Math.round((totalReceived / totalOrdered) * 100)) : 0
        return {
          ...p,
          items,
          total_ordered: totalOrdered,
          total_received: totalReceived,
          progress_percent: progressPercent,
          remaining_amount: Math.max(0, Number(p.total_amount || 0) - Number(p.paid_amount || 0)),
          receipts: receipts.filter((r) => r.procurement_id === p.id),
          linked_assets: assets.filter((a) => a.procurement_id === p.id),
        }
      })
  }

  async createAssetProcurement(input: AssetProcurementInput) {
    const procurementNo = this.generateAssetDocNo('PR-AST')
    const poNumber = input.poNumber?.trim() || this.generateAssetDocNo('PO-AST')
    const totalAmount = input.items.reduce((s, it) => s + Number(it.orderedQuantity) * Number(it.unitPrice || 0), 0)

    const { data: proc, error: procErr } = await this.db
      .from('asset_procurements')
      .insert({
        procurement_no: procurementNo,
        po_number: poNumber,
        pr_number: input.prNumber?.trim() || null,
        procurement_date: new Date(input.procurementDate).toISOString().slice(0, 10),
        expected_date: input.expectedDate ? new Date(input.expectedDate).toISOString().slice(0, 10) : null,
        supplier_id: input.supplierId || null,
        supplier_name: input.supplierName.trim(),
        vendor_type: input.vendorType || 'supplier',
        department_name: input.departmentName?.trim() || null,
        reason: input.reason.trim(),
        funding_source: input.fundingSource || 'company',
        payment_method: input.paymentMethod || 'transfer',
        funder_id: input.fundingSource === 'advanced' ? (input.funderId || null) : null,
        funder_name: input.fundingSource === 'advanced' ? (input.funderName?.trim() || null) : null,
        total_amount: totalAmount,
        paid_amount: 0,
        payment_status: 'unpaid',
        status: 'ordered',
        notes: input.notes?.trim() || null,
      })
      .select('*')
      .single()
    if (procErr) throw this.toErr(procErr, 'Jalankan migrasi 202612220001_asset_full_workflow.sql di Supabase.')

    const itemRows = input.items.map((it) => ({
      procurement_id: proc.id,
      category_id: it.categoryId,
      name: it.name.trim(),
      brand_type: it.brandType?.trim().toUpperCase() || null,
      ordered_quantity: Number(it.orderedQuantity),
      received_quantity: 0,
      unit_price: Number(it.unitPrice || 0),
      pic: it.pic?.trim() || null,
      location: it.location?.trim() || null,
      notes: it.notes?.trim() || null,
    }))
    const { error: itemErr } = await this.db.from('asset_procurement_items').insert(itemRows)
    if (itemErr) throw this.toErr(itemErr)
    return proc as Record<string, unknown>
  }

  async updateAssetProcurement(id: string, input: AssetProcurementInput) {
    const { data: existing, error: exErr } = await this.db
      .from('asset_procurements')
      .select('*, items:asset_procurement_items(*)')
      .eq('id', id)
      .maybeSingle()
    if (exErr) throw this.toErr(exErr)
    if (!existing) throw new Error('Pengadaan aset tidak ditemukan.')

    const oldItems = (existing.items as Array<Record<string, unknown>> | undefined) ?? []
    const oldMap = new Map(oldItems.map((it) => [String(it.id), it]))

    const totalAmount = input.items.reduce((s, it) => s + Number(it.orderedQuantity) * Number(it.unitPrice || 0), 0)
    let allDone = true
    let anyRecv = false

    const nextItems = input.items.map((it) => {
      const old = it.id ? oldMap.get(it.id) : undefined
      const recv = old ? Number(old.received_quantity || 0) : 0
      if (Number(it.orderedQuantity) < recv) {
        throw new Error(`Jumlah pesanan "${it.name}" tidak boleh kurang dari yang sudah diterima (${recv} unit).`)
      }
      if (recv < Number(it.orderedQuantity)) allDone = false
      if (recv > 0) anyRecv = true
      return {
        procurement_id: id,
        category_id: it.categoryId,
        name: it.name.trim(),
        brand_type: it.brandType?.trim() || null,
        ordered_quantity: Number(it.orderedQuantity),
        received_quantity: recv,
        unit_price: Number(it.unitPrice || 0),
        pic: it.pic?.trim() || null,
        location: it.location?.trim() || null,
        notes: it.notes?.trim() || null,
      }
    })

    const nextStatus = existing.status === 'cancelled' ? 'cancelled' : allDone ? 'completed' : anyRecv ? 'partial' : 'ordered'
    const { data: updated, error: updErr } = await this.db
      .from('asset_procurements')
      .update({
        procurement_date: new Date(input.procurementDate).toISOString().slice(0, 10),
        expected_date: input.expectedDate ? new Date(input.expectedDate).toISOString().slice(0, 10) : null,
        pr_number: input.prNumber?.trim() || null,
        po_number: input.poNumber?.trim() || existing.po_number,
        supplier_id: input.supplierId || null,
        supplier_name: input.supplierName.trim(),
        vendor_type: input.vendorType || 'supplier',
        department_name: input.departmentName?.trim() || null,
        reason: input.reason.trim(),
        funding_source: input.fundingSource || 'company',
        payment_method: input.paymentMethod || 'transfer',
        funder_id: input.fundingSource === 'advanced' ? (input.funderId || null) : null,
        funder_name: input.fundingSource === 'advanced' ? (input.funderName?.trim() || null) : null,
        total_amount: totalAmount,
        status: nextStatus,
        notes: input.notes?.trim() || null,
        updated_at: new Date().toISOString(),
      })
      .eq('id', id)
      .select('*')
      .single()
    if (updErr) throw this.toErr(updErr)

    await this.db.from('asset_procurement_items').delete().eq('procurement_id', id)
    await this.db.from('asset_procurement_items').insert(nextItems)
    await this.syncAssetProcurementFinancialsDb(id)
    return updated as Record<string, unknown>
  }

  async updateAssetProcurementStatus(id: string, status: string, cancelNote?: string) {
    const { data: proc } = await this.db.from('asset_procurements').select('notes').eq('id', id).maybeSingle()
    const nextNotes = cancelNote
      ? proc?.notes ? `${proc.notes}\n[Alasan batal]: ${cancelNote}` : `[Alasan batal]: ${cancelNote}`
      : proc?.notes ?? null
    const { error } = await this.db
      .from('asset_procurements')
      .update({ status, notes: nextNotes, updated_at: new Date().toISOString() })
      .eq('id', id)
    if (error) throw this.toErr(error)
  }

  async deleteAssetProcurement(id: string) {
    const { count } = await this.db
      .from('asset_receipts')
      .select('id', { count: 'exact', head: true })
      .eq('procurement_id', id)
    if ((count ?? 0) > 0) {
      throw new Error('Pengadaan tidak dapat dihapus karena sudah memiliki riwayat barang masuk aset.')
    }
    const { error } = await this.db.from('asset_procurements').delete().eq('id', id)
    if (error) throw this.toErr(error)
  }

  // ---- Asset Receipts (Barang Masuk Via PO & Langsung Non-PO) ----
  async listAssetReceipts(params?: { search?: string }) {
    const [rcvRes, procRes, assetRes] = await Promise.all([
      this.db.from('asset_receipts').select('*').order('received_date', { ascending: false }).order('created_at', { ascending: false }),
      this.db.from('asset_procurements').select('id, procurement_no, po_number'),
      this.db.from('assets').select('*, asset_categories(id, prefix, name)'),
    ])
    if (rcvRes.error) throw this.toErr(rcvRes.error, 'Jalankan migrasi 202612220001_asset_full_workflow.sql di Supabase.')

    const q = (params?.search || '').trim().toLowerCase()
    const procById = new Map(((procRes.data ?? []) as Array<Record<string, unknown>>).map((p) => [String(p.id), p]))
    const assets = (assetRes.data ?? []) as Array<Record<string, unknown>>

    return ((rcvRes.data ?? []) as Array<Record<string, unknown>>)
      .map((r) => {
        const proc = r.procurement_id ? procById.get(String(r.procurement_id)) : undefined
        const unitList = assets.filter((a) => a.receipt_id === r.id)
        return {
          ...r,
          source_type: r.procurement_id ? 'procurement' : 'direct',
          procurement_no: proc?.procurement_no ?? null,
          po_number: proc?.po_number ?? null,
          unit_count: unitList.length,
          assets: unitList,
        } as Record<string, unknown> & { assets: Array<Record<string, unknown>> }
      })
      .filter((r) => {
        if (!q) return true
        return (
          String(r.receipt_no || '').toLowerCase().includes(q) ||
          String(r.procurement_no || '').toLowerCase().includes(q) ||
          String(r.supplier_name || '').toLowerCase().includes(q) ||
          String(r.receiver_name || '').toLowerCase().includes(q) ||
          String(r.delivery_note_number || '').toLowerCase().includes(q) ||
          r.assets.some((a) => String(a.code || '').toLowerCase().includes(q) || String(a.name || '').toLowerCase().includes(q))
        )
      })
  }

  async createAssetReceipt(input: AssetReceiptInput) {
    const receivedDate = new Date(input.receivedDate).toISOString().slice(0, 10)
    const receiptNo = this.generateAssetDocNo('RCV-AST')

    let proc: Record<string, unknown> | null = null
    let procItems: Array<Record<string, unknown>> = []
    if (input.procurementId) {
      const { data: p, error: pErr } = await this.db
        .from('asset_procurements')
        .select('*, items:asset_procurement_items(*)')
        .eq('id', input.procurementId)
        .maybeSingle()
      if (pErr) throw this.toErr(pErr)
      if (!p) throw new Error('Data pengadaan aset tidak ditemukan.')
      if (p.status === 'cancelled') throw new Error('Pengadaan ini sudah dibatalkan.')
      proc = p as Record<string, unknown>
      procItems = ((p.items as Array<Record<string, unknown>> | undefined) ?? [])
    }

    const totalValue = input.items.reduce((s, it) => s + Number(it.quantity) * Number(it.unitPrice || 0), 0)
    const supplierName = input.supplierName?.trim() || (proc?.supplier_name ? String(proc.supplier_name) : null)
    const funderName = input.fundingSource === 'advanced'
      ? (input.funderName?.trim() || (proc?.funder_name ? String(proc.funder_name) : null))
      : null

    const { data: receipt, error: rErr } = await this.db
      .from('asset_receipts')
      .insert({
        receipt_no: receiptNo,
        procurement_id: proc ? String(proc.id) : null,
        received_date: receivedDate,
        supplier_id: input.supplierId || (proc?.supplier_id ? String(proc.supplier_id) : null),
        supplier_name: supplierName,
        delivery_note_number: input.deliveryNoteNumber?.trim() || null,
        invoice_number: input.invoiceNumber?.trim() || null,
        receiver_name: input.receiverName.trim(),
        reason: input.reason?.trim() || (proc?.reason ? String(proc.reason) : null),
        funding_source: input.fundingSource || 'company',
        payment_method: input.paymentMethod || 'transfer',
        funder_id: input.fundingSource === 'advanced' ? (input.funderId || null) : null,
        funder_name: funderName,
        total_value: totalValue,
        initial_paid_amount: 0,
        proof_key: input.proofKey?.trim() || null,
        notes: input.notes?.trim() || null,
      })
      .select('*')
      .single()
    if (rErr) throw this.toErr(rErr, 'Jalankan migrasi 202612220001_asset_full_workflow.sql di Supabase.')

    const { data: catRows } = await this.db.from('asset_categories').select('id, prefix, name')
    const catMap = new Map(((catRows ?? []) as Array<Record<string, unknown>>).map((c) => [String(c.id), c]))
    const createdAssets: Array<Record<string, unknown>> = []

    for (const item of input.items) {
      const cat = catMap.get(item.categoryId)
      if (!cat) throw new Error('Kategori aset tidak ditemukan.')

      if (proc && item.procurementItemId) {
        const pi = procItems.find((x) => String(x.id) === item.procurementItemId)
        if (!pi) throw new Error(`Item pengadaan untuk "${item.name}" tidak ditemukan.`)
        const rem = Number(pi.ordered_quantity || 0) - Number(pi.received_quantity || 0)
        if (item.quantity > rem) {
          throw new Error(`Jumlah diterima "${item.name}" (${item.quantity}) melebihi sisa pengadaan (${rem} unit).`)
        }
        const nextRecv = Number(pi.received_quantity || 0) + item.quantity
        pi.received_quantity = nextRecv
        await this.db.from('asset_procurement_items').update({ received_quantity: nextRecv }).eq('id', String(pi.id))
      }

      for (let i = 0; i < item.quantity; i += 1) {
        const next = await this.computeNextAssetSequence(item.categoryId, String(cat.prefix))
        const { data: unit, error: uErr } = await this.db
          .from('assets')
          .insert({
            category_id: item.categoryId,
            code: next.code,
            sequence_no: next.seq,
            name: item.name.trim(),
            brand_type: item.brandType?.trim().toUpperCase() || null,
            pic: item.pic.trim(),
            location: item.location.trim(),
            entry_date: receivedDate,
            purchase_value: Number(item.unitPrice || 0),
            supplier_name: supplierName,
            acquisition_source: proc ? 'procurement' : 'direct',
            procurement_id: proc ? String(proc.id) : null,
            receipt_id: String(receipt.id),
            photo_key: item.photoKey?.trim() || null,
            notes: item.notes?.trim() || null,
            status: 'active',
          })
          .select('*, asset_categories(id, prefix, name)')
          .single()
        if (uErr) throw this.toErr(uErr)
        createdAssets.push(unit as Record<string, unknown>)
      }
    }

    if (proc) {
      const allDone = procItems.every((pi) => Number(pi.received_quantity || 0) >= Number(pi.ordered_quantity || 0))
      await this.db
        .from('asset_procurements')
        .update({ status: allDone ? 'completed' : 'partial', updated_at: new Date().toISOString() })
        .eq('id', String(proc.id))
    }

    let actualInitialPaid = 0
    if (input.paidNow || Number(input.initialPaidAmount || 0) > 0) {
      let budget = input.paidNow && Number(input.initialPaidAmount || 0) <= 0 ? totalValue : Number(input.initialPaidAmount || 0)
      for (let i = 0; i < createdAssets.length && budget > 0; i += 1) {
        const u = createdAssets[i]!
        const uVal = Number(u.purchase_value || 0)
        const isLast = i === createdAssets.length - 1
        const payAmt = isLast
          ? budget
          : uVal > 0
            ? Math.min(budget, uVal)
            : Math.round(budget / (createdAssets.length - i))
        if (payAmt <= 0) continue
        const isFull = uVal > 0 && payAmt >= uVal
        await this.db.from('asset_payments').insert({
          payment_no: `${this.generateAssetDocNo('PAY-AST')}-${i + 1}`,
          asset_id: String(u.id),
          procurement_id: proc ? String(proc.id) : null,
          paid_at: receivedDate,
          amount: payAmt,
          payment_type: isFull ? 'full' : 'dp',
          payment_method: input.paymentMethod || 'transfer',
          funding_source: input.fundingSource || 'company',
          funder_name: funderName,
          reference_no: input.paymentReferenceNo?.trim() || input.invoiceNumber?.trim() || receiptNo,
          proof_key: input.proofKey?.trim() || null,
          notes: `Pembayaran saat barang masuk (${receiptNo})`,
        })
        actualInitialPaid += payAmt
        budget -= payAmt
      }
      if (actualInitialPaid > 0) {
        await this.db.from('asset_receipts').update({ initial_paid_amount: actualInitialPaid }).eq('id', String(receipt.id))
      }
    }

    if (proc) await this.syncAssetProcurementFinancialsDb(String(proc.id))
    return { receipt: { ...(receipt as Record<string, unknown>), initial_paid_amount: actualInitialPaid }, assets: createdAssets }
  }

  async updateAssetReceipt(id: string, input: Partial<AssetReceiptInput> & { totalValue?: number }) {
    const patch: Record<string, unknown> = {}
    if (input.receivedDate) patch.received_date = new Date(input.receivedDate).toISOString().slice(0, 10)
    if (input.supplierId !== undefined) patch.supplier_id = input.supplierId || null
    if (input.supplierName !== undefined) patch.supplier_name = input.supplierName?.trim() || null
    if (input.fundingSource) patch.funding_source = input.fundingSource
    if (input.paymentMethod) patch.payment_method = input.paymentMethod
    if (input.funderName !== undefined) patch.funder_name = input.fundingSource === 'company' ? null : (input.funderName?.trim() || null)
    if (input.reason !== undefined) patch.reason = input.reason?.trim() || null
    if (input.notes !== undefined) patch.notes = input.notes?.trim() || null
    if (input.totalValue !== undefined) patch.total_value = Number(input.totalValue || 0)
    const { data, error } = await this.db.from('asset_receipts').update(patch).eq('id', id).select('*').single()
    if (error) throw this.toErr(error)
    if (typeof patch.supplier_name === 'string' && patch.supplier_name) {
      await this.db.from('assets').update({ supplier_name: patch.supplier_name }).eq('receipt_id', id)
    }
    return data as Record<string, unknown>
  }

  async deleteAssetReceipt(id: string) {
    const { data: receipt } = await this.db.from('asset_receipts').select('*').eq('id', id).maybeSingle()
    if (!receipt) return
    const { data: linkedAssets } = await this.db
      .from('assets')
      .select('id, category_id, code, sequence_no, name, asset_categories(prefix)')
      .eq('receipt_id', id)

    for (const u of linkedAssets ?? []) {
      const cat = u.asset_categories as { prefix?: string } | null
      await this.insertAssetCodeArchive({
        assetId: null,
        categoryId: String(u.category_id),
        prefix: cat?.prefix || this.parseAssetCodePrefix(String(u.code)) || 'A',
        sequenceNo: Number(u.sequence_no || 1),
        code: String(u.code),
        assetName: String(u.name || 'Aset'),
        reason: 'deleted',
        newCode: null,
        notes: `Dihapus bersama barang masuk ${String(receipt.receipt_no || '')}`,
      })
    }

    if (receipt.procurement_id) {
      const { data: procItems } = await this.db
        .from('asset_procurement_items')
        .select('*')
        .eq('procurement_id', receipt.procurement_id)
      const items = (procItems ?? []) as Array<Record<string, unknown>>
      for (const u of linkedAssets ?? []) {
        const match = items.find((pi) => pi.category_id === u.category_id && pi.name === u.name && Number(pi.received_quantity || 0) > 0)
        if (match) {
          match.received_quantity = Math.max(0, Number(match.received_quantity || 0) - 1)
          await this.db.from('asset_procurement_items').update({ received_quantity: match.received_quantity }).eq('id', String(match.id))
        }
      }
      const allDone = items.every((pi) => Number(pi.received_quantity || 0) >= Number(pi.ordered_quantity || 0))
      const anyRecv = items.some((pi) => Number(pi.received_quantity || 0) > 0)
      await this.db
        .from('asset_procurements')
        .update({ status: allDone ? 'completed' : anyRecv ? 'partial' : 'ordered', updated_at: new Date().toISOString() })
        .eq('id', receipt.procurement_id)
    }

    await this.db.from('assets').delete().eq('receipt_id', id)
    await this.db.from('asset_receipts').delete().eq('id', id)
    if (receipt.procurement_id) {
      await this.syncAssetProcurementFinancialsDb(String(receipt.procurement_id))
    }
  }

  // ---- Asset Payments Per Unit ----
  async listAssetPayments(params?: { assetId?: string; procurementId?: string }) {
    let query = this.db
      .from('asset_payments')
      .select('*, assets(id, code, name, brand_type, purchase_value, supplier_name, acquisition_source, asset_categories(prefix, name)), asset_procurements(id, procurement_no, po_number, supplier_name)')
      .order('paid_at', { ascending: false })
      .order('created_at', { ascending: false })
    if (params?.assetId) query = query.eq('asset_id', params.assetId)
    if (params?.procurementId) query = query.eq('procurement_id', params.procurementId)
    const { data, error } = await query
    if (error) throw this.toErr(error, 'Jalankan migrasi 202612220001_asset_full_workflow.sql di Supabase.')

    return ((data ?? []) as Array<Record<string, unknown>>).map((p) => {
      const a = p.assets as Record<string, unknown> | null
      const cat = a?.asset_categories as { prefix?: string; name?: string } | null
      const proc = p.asset_procurements as Record<string, unknown> | null
      return {
        ...p,
        asset_code: a?.code ?? '—',
        asset_name: a?.name ?? 'Unit Aset',
        asset_brand: a?.brand_type ?? null,
        asset_category: cat ? `${cat.prefix} · ${cat.name}` : null,
        asset_purchase_value: Number(a?.purchase_value || 0),
        asset_supplier: a?.supplier_name ?? proc?.supplier_name ?? null,
        acquisition_source: a?.acquisition_source ?? (p.procurement_id ? 'procurement' : 'direct'),
        procurement_no: proc?.procurement_no ?? null,
        po_number: proc?.po_number ?? null,
      }
    })
  }

  async createAssetPayment(input: AssetPaymentInput) {
    const { data: asset } = await this.db.from('assets').select('id, procurement_id').eq('id', input.assetId).maybeSingle()
    if (!asset) throw new Error('Unit aset tidak ditemukan.')
    const procId = input.procurementId || (asset.procurement_id ? String(asset.procurement_id) : null)
    const { data, error } = await this.db
      .from('asset_payments')
      .insert({
        payment_no: this.generateAssetDocNo('PAY-AST'),
        asset_id: input.assetId,
        procurement_id: procId,
        paid_at: new Date(input.paidAt).toISOString().slice(0, 10),
        amount: Number(input.amount),
        payment_type: input.paymentType || 'full',
        payment_method: input.paymentMethod || 'transfer',
        funding_source: input.fundingSource || 'company',
        funder_name: input.fundingSource === 'advanced' ? (input.funderName?.trim() || null) : null,
        reference_no: input.referenceNo?.trim() || null,
        proof_key: input.proofKey?.trim() || null,
        notes: input.notes?.trim() || null,
      })
      .select('*')
      .single()
    if (error) throw this.toErr(error, 'Jalankan migrasi 202612220001_asset_full_workflow.sql di Supabase.')
    await this.syncAssetProcurementFinancialsDb(procId)
    return data as Record<string, unknown>
  }

  async updateAssetPayment(id: string, input: AssetPaymentInput) {
    const { data: oldRow } = await this.db.from('asset_payments').select('procurement_id').eq('id', id).maybeSingle()
    const { data: asset } = await this.db.from('assets').select('id, procurement_id').eq('id', input.assetId).maybeSingle()
    if (!asset) throw new Error('Unit aset tidak ditemukan.')
    const procId = input.procurementId || (asset.procurement_id ? String(asset.procurement_id) : null)
    const { data, error } = await this.db
      .from('asset_payments')
      .update({
        asset_id: input.assetId,
        procurement_id: procId,
        paid_at: new Date(input.paidAt).toISOString().slice(0, 10),
        amount: Number(input.amount),
        payment_type: input.paymentType || 'full',
        payment_method: input.paymentMethod || 'transfer',
        funding_source: input.fundingSource || 'company',
        funder_name: input.fundingSource === 'advanced' ? (input.funderName?.trim() || null) : null,
        reference_no: input.referenceNo?.trim() || null,
        proof_key: input.proofKey?.trim() || null,
        notes: input.notes?.trim() || null,
      })
      .eq('id', id)
      .select('*')
      .single()
    if (error) throw this.toErr(error)
    if (oldRow?.procurement_id) await this.syncAssetProcurementFinancialsDb(String(oldRow.procurement_id))
    await this.syncAssetProcurementFinancialsDb(procId)
    return data as Record<string, unknown>
  }

  async deleteAssetPayment(id: string) {
    const { data: oldRow } = await this.db.from('asset_payments').select('procurement_id').eq('id', id).maybeSingle()
    const { error } = await this.db.from('asset_payments').delete().eq('id', id)
    if (error) throw this.toErr(error)
    if (oldRow?.procurement_id) await this.syncAssetProcurementFinancialsDb(String(oldRow.procurement_id))
  }

  // ---- Asset Stocktakes (Stok Opname Keberadaan Unit Aset) ----
  private async applyAssetStocktakeToUnitsDb(items: Array<{ asset_id: string; check_result: string; actual_location?: string | null }>) {
    const now = new Date().toISOString()
    for (const it of items) {
      const { data: cur } = await this.db.from('assets').select('status, location').eq('id', it.asset_id).maybeSingle()
      if (!cur) continue
      const patch: Record<string, unknown> = {
        audit_status: it.check_result,
        last_audited_at: now,
        updated_at: now,
      }
      if (it.check_result === 'missing') {
        patch.status = 'missing'
      } else {
        if (cur.status === 'missing') patch.status = 'active'
        if (it.check_result === 'moved' && it.actual_location) {
          patch.location = it.actual_location
        }
      }
      await this.db.from('assets').update(patch).eq('id', it.asset_id)
    }
  }

  async listAssetStocktakes(params?: { status?: string }) {
    let query = this.db
      .from('asset_stocktakes')
      .select('*, scope_category:asset_categories(prefix, name), items:asset_stocktake_items(*)')
      .order('reference_at', { ascending: false })
      .order('created_at', { ascending: false })
    if (params?.status && params.status !== 'all') query = query.eq('status', params.status)
    const { data, error } = await query
    if (error) throw this.toErr(error, 'Jalankan migrasi 202612220001_asset_full_workflow.sql di Supabase.')

    return ((data ?? []) as Array<Record<string, unknown>>).map((st) => {
      const items = (st.items as Array<Record<string, unknown>> | undefined) ?? []
      const cat = st.scope_category as { prefix?: string; name?: string } | null
      return {
        ...st,
        items,
        scope_category_name: cat ? `${cat.prefix} · ${cat.name}` : null,
        summary: {
          total: items.length,
          found: items.filter((i) => i.check_result === 'found').length,
          missing: items.filter((i) => i.check_result === 'missing').length,
          damaged: items.filter((i) => i.check_result === 'damaged').length,
          moved: items.filter((i) => i.check_result === 'moved').length,
        },
      }
    })
  }

  async createAssetStocktake(input: AssetStocktakeCreateInput) {
    const now = new Date().toISOString()
    const { data: assetRows } = await this.db
      .from('assets')
      .select('id, code, name, location, pic')
      .in('id', input.items.map((i) => i.assetId))
    const assetMap = new Map(((assetRows ?? []) as Array<Record<string, unknown>>).map((a) => [String(a.id), a]))

    const { data: st, error: stErr } = await this.db
      .from('asset_stocktakes')
      .insert({
        stocktake_no: this.generateAssetDocNo('SO-AST'),
        reference_at: input.referenceAt ? new Date(input.referenceAt).toISOString().slice(0, 10) : now.slice(0, 10),
        officer_name: input.officerName.trim(),
        scope_location: input.scopeLocation?.trim() || null,
        scope_category_id: input.scopeCategoryId || null,
        status: input.finalizeNow ? 'completed' : 'pending_review',
        notes: input.notes?.trim() || null,
        finalized_at: input.finalizeNow ? now : null,
      })
      .select('*')
      .single()
    if (stErr) throw this.toErr(stErr, 'Jalankan migrasi 202612220001_asset_full_workflow.sql di Supabase.')

    const itemRows = input.items.map((it) => {
      const a = assetMap.get(it.assetId)
      return {
        stocktake_id: st.id,
        asset_id: it.assetId,
        asset_code: String(a?.code || '—'),
        asset_name: String(a?.name || 'Aset'),
        expected_location: String(a?.location || '-'),
        expected_pic: String(a?.pic || '-'),
        check_result: it.checkResult,
        actual_location: it.actualLocation?.trim() || null,
        notes: it.notes?.trim() || null,
      }
    })
    const { error: iErr } = await this.db.from('asset_stocktake_items').insert(itemRows)
    if (iErr) throw this.toErr(iErr)

    if (input.finalizeNow) {
      await this.applyAssetStocktakeToUnitsDb(itemRows)
    }
    return st as Record<string, unknown>
  }

  async updateAssetStocktake(id: string, input: AssetStocktakeCreateInput) {
    const now = new Date().toISOString()
    const { data: existing } = await this.db.from('asset_stocktakes').select('status').eq('id', id).maybeSingle()
    if (!existing) throw new Error('Sesi stok opname aset tidak ditemukan.')
    const nextStatus = input.finalizeNow ? 'completed' : existing.status

    const { data: assetRows } = await this.db
      .from('assets')
      .select('id, code, name, location, pic')
      .in('id', input.items.map((i) => i.assetId))
    const assetMap = new Map(((assetRows ?? []) as Array<Record<string, unknown>>).map((a) => [String(a.id), a]))

    const { data: st, error: stErr } = await this.db
      .from('asset_stocktakes')
      .update({
        officer_name: input.officerName.trim(),
        reference_at: input.referenceAt ? new Date(input.referenceAt).toISOString().slice(0, 10) : now.slice(0, 10),
        scope_location: input.scopeLocation?.trim() || null,
        scope_category_id: input.scopeCategoryId || null,
        status: nextStatus,
        notes: input.notes?.trim() || null,
        finalized_at: nextStatus === 'completed' ? now : null,
      })
      .eq('id', id)
      .select('*')
      .single()
    if (stErr) throw this.toErr(stErr)

    await this.db.from('asset_stocktake_items').delete().eq('stocktake_id', id)
    const itemRows = input.items.map((it) => {
      const a = assetMap.get(it.assetId)
      return {
        stocktake_id: id,
        asset_id: it.assetId,
        asset_code: String(a?.code || '—'),
        asset_name: String(a?.name || 'Aset'),
        expected_location: String(a?.location || '-'),
        expected_pic: String(a?.pic || '-'),
        check_result: it.checkResult,
        actual_location: it.actualLocation?.trim() || null,
        notes: it.notes?.trim() || null,
      }
    })
    await this.db.from('asset_stocktake_items').insert(itemRows)

    if (nextStatus === 'completed') {
      await this.applyAssetStocktakeToUnitsDb(itemRows)
    }
    return st as Record<string, unknown>
  }

  async finalizeAssetStocktake(id: string) {
    const now = new Date().toISOString()
    const { data: items } = await this.db
      .from('asset_stocktake_items')
      .select('asset_id, check_result, actual_location')
      .eq('stocktake_id', id)
    const { data: st, error } = await this.db
      .from('asset_stocktakes')
      .update({ status: 'completed', finalized_at: now })
      .eq('id', id)
      .select('*')
      .single()
    if (error) throw this.toErr(error)
    await this.applyAssetStocktakeToUnitsDb(
      ((items ?? []) as Array<{ asset_id: string; check_result: string; actual_location?: string | null }>),
    )
    return st as Record<string, unknown>
  }

  async deleteAssetStocktake(id: string) {
    const { error } = await this.db.from('asset_stocktakes').delete().eq('id', id)
    if (error) throw this.toErr(error)
  }
}
