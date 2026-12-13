import { Hono } from 'hono'
import { zValidator } from '@hono/zod-validator'
import {
  assetCategorySchema,
  assetExitSchema,
  assetLocationSchema,
  assetPicSchema,
  assetSchema,
} from '@inventaris/contracts'
import type { AppEnv } from '../types'

export const assetRoutes = new Hono<AppEnv>()

assetRoutes.get('/summary', async (c) => {
  const data = await c.get('service').getAssetSummary()
  return c.json({ data, mode: c.get('mode') })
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

// Assets CRUD & Exit
assetRoutes.post('/', zValidator('json', assetSchema), async (c) => {
  const data = await c.get('service').saveAsset(null, c.req.valid('json'))
  return c.json({ data, message: `Aset ${String(data.code || '')} berhasil ditambahkan` }, 201)
})

assetRoutes.put('/:id', zValidator('json', assetSchema), async (c) => {
  const data = await c.get('service').saveAsset(c.req.param('id'), c.req.valid('json'))
  return c.json({ data, message: 'Data aset berhasil diperbarui' })
})

assetRoutes.delete('/:id', async (c) => {
  await c.get('service').deleteAsset(c.req.param('id'))
  return c.json({ message: 'Aset berhasil dihapus' })
})

assetRoutes.post('/:id/exit', zValidator('json', assetExitSchema), async (c) => {
  const data = await c.get('service').recordAssetExit(c.req.param('id'), c.req.valid('json'))
  return c.json({ data, message: 'Status keluar aset berhasil dicatat' })
})

assetRoutes.post('/:id/restore', async (c) => {
  const data = await c.get('service').restoreAsset(c.req.param('id'))
  return c.json({ data, message: 'Aset berhasil dikembalikan ke status Aktif' })
})
