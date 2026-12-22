import { Hono } from 'hono'
import { zValidator } from '@hono/zod-validator'
import { z } from 'zod'
import {
  assetCategorySchema,
  assetDepartmentSchema,
  assetExitSchema,
  assetItemNameSchema,
  assetLocationSchema,
  assetPaymentSchema,
  assetPicSchema,
  assetProcurementSchema,
  assetReceiptSchema,
  assetSchema,
  assetStocktakeCreateSchema,
  assetSupplierSchema,
} from '@inventaris/contracts'
import type { AppEnv } from '../types'

export const assetRoutes = new Hono<AppEnv>()

assetRoutes.get('/summary', async (c) => {
  const data = await c.get('service').getAssetSummary()
  return c.json({ data, mode: c.get('mode') })
})

assetRoutes.get('/code-archives', async (c) => {
  const data = await c.get('service').listAssetCodeArchives()
  return c.json({ data })
})

// Asset Categories (Prefix + Name)
assetRoutes.post('/categories', zValidator('json', assetCategorySchema), async (c) => {
  const data = await c.get('service').saveAssetCategory(null, c.req.valid('json'))
  return c.json({ data, message: 'Kategori aset berhasil ditambahkan' }, 201)
})

assetRoutes.put('/categories/:id', zValidator('json', assetCategorySchema), async (c) => {
  const data = await c.get('service').saveAssetCategory(c.req.param('id'), c.req.valid('json'))
  return c.json({ data, message: 'Kategori aset berhasil diperbarui' })
})

assetRoutes.delete('/categories/:id', async (c) => {
  await c.get('service').deleteAssetCategory(c.req.param('id'))
  return c.json({ message: 'Kategori aset berhasil dihapus' })
})

// Asset Locations (Dropdown options)
assetRoutes.post('/locations', zValidator('json', assetLocationSchema), async (c) => {
  const data = await c.get('service').saveAssetLocation(null, c.req.valid('json'))
  return c.json({ data, message: 'Lokasi aset berhasil ditambahkan' }, 201)
})

assetRoutes.put('/locations/:id', zValidator('json', assetLocationSchema), async (c) => {
  const data = await c.get('service').saveAssetLocation(c.req.param('id'), c.req.valid('json'))
  return c.json({ data, message: 'Lokasi aset berhasil diperbarui' })
})

assetRoutes.delete('/locations/:id', async (c) => {
  await c.get('service').deleteAssetLocation(c.req.param('id'))
  return c.json({ message: 'Lokasi aset berhasil dihapus' })
})

// Asset PICs (Dropdown options)
assetRoutes.post('/pics', zValidator('json', assetPicSchema), async (c) => {
  const data = await c.get('service').saveAssetPic(null, c.req.valid('json'))
  return c.json({ data, message: 'PIC aset berhasil ditambahkan' }, 201)
})

assetRoutes.put('/pics/:id', zValidator('json', assetPicSchema), async (c) => {
  const data = await c.get('service').saveAssetPic(c.req.param('id'), c.req.valid('json'))
  return c.json({ data, message: 'PIC aset berhasil diperbarui' })
})

assetRoutes.delete('/pics/:id', async (c) => {
  await c.get('service').deleteAssetPic(c.req.param('id'))
  return c.json({ message: 'PIC aset berhasil dihapus' })
})

// Asset Item Names (Master Nama Barang Aset)
assetRoutes.post('/item-names', zValidator('json', assetItemNameSchema), async (c) => {
  const data = await c.get('service').saveAssetItemName(null, c.req.valid('json'))
  return c.json({ data, message: 'Nama barang aset berhasil ditambahkan' }, 201)
})

assetRoutes.put('/item-names/:id', zValidator('json', assetItemNameSchema), async (c) => {
  const data = await c.get('service').saveAssetItemName(c.req.param('id'), c.req.valid('json'))
  return c.json({ data, message: 'Nama barang aset berhasil diperbarui' })
})

assetRoutes.delete('/item-names/:id', async (c) => {
  await c.get('service').deleteAssetItemName(c.req.param('id'))
  return c.json({ message: 'Nama barang aset berhasil dihapus' })
})

// Asset Departments (Master Departemen Aset)
assetRoutes.post('/departments', zValidator('json', assetDepartmentSchema), async (c) => {
  const data = await c.get('service').saveAssetDepartment(null, c.req.valid('json'))
  return c.json({ data, message: 'Departemen aset berhasil ditambahkan' }, 201)
})

assetRoutes.put('/departments/:id', zValidator('json', assetDepartmentSchema), async (c) => {
  const data = await c.get('service').saveAssetDepartment(c.req.param('id'), c.req.valid('json'))
  return c.json({ data, message: 'Departemen aset berhasil diperbarui' })
})

assetRoutes.delete('/departments/:id', async (c) => {
  await c.get('service').deleteAssetDepartment(c.req.param('id'))
  return c.json({ message: 'Departemen aset berhasil dihapus' })
})

// Asset Suppliers & Online Shops (Master Supplier & Toko Online Aset)
assetRoutes.post('/suppliers', zValidator('json', assetSupplierSchema), async (c) => {
  const data = await c.get('service').saveAssetSupplier(null, c.req.valid('json'))
  return c.json({ data, message: 'Supplier / Toko aset berhasil ditambahkan' }, 201)
})

assetRoutes.put('/suppliers/:id', zValidator('json', assetSupplierSchema), async (c) => {
  const data = await c.get('service').saveAssetSupplier(c.req.param('id'), c.req.valid('json'))
  return c.json({ data, message: 'Supplier / Toko aset berhasil diperbarui' })
})

assetRoutes.delete('/suppliers/:id', async (c) => {
  await c.get('service').deleteAssetSupplier(c.req.param('id'))
  return c.json({ message: 'Supplier / Toko aset berhasil dihapus' })
})

// Asset Procurements (Pengadaan Aset)
assetRoutes.get('/procurements', async (c) => {
  const data = await c.get('service').listAssetProcurements({
    status: c.req.query('status'),
    search: c.req.query('search'),
  })
  return c.json({ data })
})

assetRoutes.post('/procurements', zValidator('json', assetProcurementSchema), async (c) => {
  const data = await c.get('service').createAssetProcurement(c.req.valid('json'))
  return c.json({ data, message: `Pengadaan aset ${String(data.procurement_no || '')} berhasil dibuat` }, 201)
})

assetRoutes.put('/procurements/:id', zValidator('json', assetProcurementSchema), async (c) => {
  const data = await c.get('service').updateAssetProcurement(c.req.param('id'), c.req.valid('json'))
  return c.json({ data, message: 'Pengadaan aset berhasil diperbarui' })
})

assetRoutes.patch(
  '/procurements/:id/status',
  zValidator('json', z.object({ status: z.enum(['ordered', 'partial', 'completed', 'cancelled']), cancelNote: z.string().trim().max(500).optional() })),
  async (c) => {
    const body = c.req.valid('json')
    await c.get('service').updateAssetProcurementStatus(c.req.param('id'), body.status, body.cancelNote)
    return c.json({ message: 'Status pengadaan aset diperbarui' })
  },
)

assetRoutes.delete('/procurements/:id', async (c) => {
  await c.get('service').deleteAssetProcurement(c.req.param('id'))
  return c.json({ message: 'Pengadaan aset berhasil dihapus' })
})

// Asset Receipts (Barang Masuk Via PO & Langsung Non-PO)
assetRoutes.get('/receipts', async (c) => {
  const data = await c.get('service').listAssetReceipts({ search: c.req.query('search') })
  return c.json({ data })
})

assetRoutes.post('/receipts', zValidator('json', assetReceiptSchema), async (c) => {
  const result = await c.get('service').createAssetReceipt(c.req.valid('json'))
  const count = result.assets.length
  return c.json(
    {
      data: result,
      message: `Barang masuk ${String(result.receipt.receipt_no || '')} tersimpan (${count} unit aset dibuat)`,
    },
    201,
  )
})

assetRoutes.put(
  '/receipts/:id',
  zValidator(
    'json',
    z.object({
      receivedDate: z.coerce.date().optional(),
      supplierId: z.string().uuid().nullable().optional(),
      supplierName: z.string().trim().max(160).nullable().optional(),
      fundingSource: z.enum(['company', 'advanced']).optional(),
      paymentMethod: z.enum(['cash', 'transfer']).optional(),
      funderName: z.string().trim().max(160).nullable().optional(),
      reason: z.string().trim().max(1000).nullable().optional(),
      notes: z.string().trim().max(1000).nullable().optional(),
      totalValue: z.coerce.number().min(0).optional(),
    }),
  ),
  async (c) => {
    const data = await c.get('service').updateAssetReceipt(c.req.param('id'), c.req.valid('json'))
    return c.json({ data, message: 'History transaksi barang masuk aset diperbarui' })
  },
)

assetRoutes.delete('/receipts/:id', async (c) => {
  await c.get('service').deleteAssetReceipt(c.req.param('id'))
  return c.json({ message: 'Riwayat barang masuk aset berhasil dihapus' })
})

// Asset Payments Per Unit (History Pembayaran Per Unit Aset)
assetRoutes.get('/payments', async (c) => {
  const data = await c.get('service').listAssetPayments({
    assetId: c.req.query('assetId'),
    procurementId: c.req.query('procurementId'),
  })
  return c.json({ data })
})

assetRoutes.post('/payments', zValidator('json', assetPaymentSchema), async (c) => {
  const data = await c.get('service').createAssetPayment(c.req.valid('json'))
  return c.json({ data, message: `Pembayaran ${String(data.payment_no || '')} berhasil dicatat` }, 201)
})

assetRoutes.put('/payments/:id', zValidator('json', assetPaymentSchema), async (c) => {
  const data = await c.get('service').updateAssetPayment(c.req.param('id'), c.req.valid('json'))
  return c.json({ data, message: 'Catatan pembayaran aset berhasil diperbarui' })
})

assetRoutes.delete('/payments/:id', async (c) => {
  await c.get('service').deleteAssetPayment(c.req.param('id'))
  return c.json({ message: 'Catatan pembayaran aset berhasil dihapus' })
})

// Asset Stocktakes (Stok Opname Unit Aset: Ada / Hilang / Rusak / Pindah)
assetRoutes.get('/stocktakes', async (c) => {
  const data = await c.get('service').listAssetStocktakes({ status: c.req.query('status') })
  return c.json({ data })
})

assetRoutes.post('/stocktakes', zValidator('json', assetStocktakeCreateSchema), async (c) => {
  const data = await c.get('service').createAssetStocktake(c.req.valid('json'))
  return c.json(
    {
      data,
      message:
        data.status === 'completed'
          ? `Stok opname aset ${String(data.stocktake_no || '')} selesai & status unit diperbarui`
          : `Draft stok opname aset ${String(data.stocktake_no || '')} disimpan`,
    },
    201,
  )
})

assetRoutes.put('/stocktakes/:id', zValidator('json', assetStocktakeCreateSchema), async (c) => {
  const data = await c.get('service').updateAssetStocktake(c.req.param('id'), c.req.valid('json'))
  return c.json({ data, message: 'Stok opname aset berhasil diperbarui' })
})

assetRoutes.post('/stocktakes/:id/finalize', async (c) => {
  const data = await c.get('service').finalizeAssetStocktake(c.req.param('id'))
  return c.json({ data, message: 'Stok opname aset difinalisasi & status unit telah diperbarui' })
})

assetRoutes.delete('/stocktakes/:id', async (c) => {
  await c.get('service').deleteAssetStocktake(c.req.param('id'))
  return c.json({ message: 'Sesi stok opname aset berhasil dihapus' })
})

// Assets CRUD & Exit
assetRoutes.post('/', zValidator('json', assetSchema), async (c) => {
  const data = await c.get('service').saveAsset(null, c.req.valid('json'))
  return c.json({ data, message: `Aset ${String(data.code || '')} berhasil ditambahkan` }, 201)
})

assetRoutes.put('/:id', zValidator('json', assetSchema), async (c) => {
  const data = await c.get('service').saveAsset(c.req.param('id'), c.req.valid('json'))
  const oldCode = typeof data._archived_old_code === 'string' ? data._archived_old_code : ''
  const msg = oldCode
    ? `Aset dipindah ke kode ${String(data.code || '')}. Kode lama ${oldCode} disimpan di Arsip Kode.`
    : 'Data aset berhasil diperbarui'
  return c.json({ data, message: msg })
})

assetRoutes.delete('/:id', async (c) => {
  await c.get('service').deleteAsset(c.req.param('id'))
  return c.json({ message: 'Aset dihapus & kodenya disimpan di Arsip Kode Terpakai' })
})

assetRoutes.post('/:id/exit', zValidator('json', assetExitSchema), async (c) => {
  const data = await c.get('service').recordAssetExit(c.req.param('id'), c.req.valid('json'))
  return c.json({ data, message: 'Status keluar aset berhasil dicatat' })
})

assetRoutes.post('/:id/restore', async (c) => {
  const data = await c.get('service').restoreAsset(c.req.param('id'))
  return c.json({ data, message: 'Aset berhasil dikembalikan ke status Aktif' })
})
