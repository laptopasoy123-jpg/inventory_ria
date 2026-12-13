import { jsPDF } from 'jspdf'
import autoTable from 'jspdf-autotable'

export interface AssetPdfRow {
  code: string
  category: string
  name: string
  brandType: string
  pic: string
  location: string
  entryDate: string
  purchaseValue: string
  status: string
  exitDate: string
  exitType: string
  exitValue: string
  notes: string
  exitNotes: string
  photoDataUrl?: string | null
}

export interface AssetBalanceSheetData {
  cutoffLabel: string
  hasRangeStart: boolean
  openingCount: number
  openingValue: number
  additionsCount: number
  additionsValue: number
  disposalsCount: number
  disposalsBookValue: number
  soldProceeds: number
  closingCount: number
  closingValue: number
  byCategory: Array<{ prefix: string; name: string; count: number; value: number; sharePct: number }>
  byLocation: Array<{ location: string; count: number; value: number }>
}

export interface AssetPdfReportOptions {
  filename: string
  reportTitle: string
  periodLabel: string
  companyName?: string
  companyTagline?: string
  companyLogoDataUrl?: string | null
  summaryStats: Array<{ label: string; value: string }>
  allAssets: AssetPdfRow[]
  exitedAssets: AssetPdfRow[]
  byCategory: Array<{ prefix: string; name: string; total: number; active: number; exited: number }>
  byLocation: Array<{ location: string; total: number; active: number; exited: number }>
  balanceSheet?: AssetBalanceSheetData
  includeBalanceSheet?: boolean
  includeList?: boolean
  includeExits?: boolean
  includeDistribution?: boolean
  includePhotos?: boolean
}

const idrFmt = new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', maximumFractionDigits: 0 })
const fmtRp = (n: number) => idrFmt.format(Number(n || 0))

function drawCoverBanner(
  doc: jsPDF,
  pageWidth: number,
  margin: number,
  options: AssetPdfReportOptions,
  printedAt: string,
) {
  doc.setFillColor(12, 17, 24)
  doc.rect(0, 0, pageWidth, 26, 'F')
  doc.setFillColor(11, 125, 114)
  doc.rect(0, 26, pageWidth, 2, 'F')

  let textX = margin
  if (options.companyLogoDataUrl) {
    try {
      doc.setFillColor(255, 255, 255)
      doc.roundedRect(margin, 5, 16, 16, 2, 2, 'F')
      doc.addImage(options.companyLogoDataUrl, margin + 1.5, 6.5, 13, 13)
      textX = margin + 20
    } catch {
      textX = margin
    }
  }

  const companyName = (options.companyName || 'INVENTRA').toUpperCase()
  const tagline = options.companyTagline || 'INVENTRA · Manajemen Aset Perusahaan'

  doc.setTextColor(255, 255, 255)
  doc.setFont('helvetica', 'bold')
  doc.setFontSize(14)
  doc.text(companyName, textX, 11.5)

  doc.setFont('helvetica', 'normal')
  doc.setFontSize(9)
  doc.setTextColor(158, 227, 220)
  doc.text(tagline, textX, 18)

  doc.setTextColor(255, 255, 255)
  doc.setFont('helvetica', 'bold')
  doc.setFontSize(12.5)
  doc.text(options.reportTitle, pageWidth - margin, 11.5, { align: 'right' })

  doc.setFont('helvetica', 'normal')
  doc.setFontSize(8.5)
  doc.setTextColor(203, 213, 225)
  doc.text(`Periode: ${options.periodLabel}  |  Dicetak: ${printedAt} WIB`, pageWidth - margin, 18, { align: 'right' })
}

function drawRunningHeader(doc: jsPDF, pageWidth: number, margin: number, options: AssetPdfReportOptions) {
  const companyName = (options.companyName || 'INVENTRA').toUpperCase()
  doc.setFillColor(246, 247, 248)
  doc.rect(0, 0, pageWidth, 14, 'F')
  doc.setDrawColor(11, 125, 114)
  doc.setLineWidth(0.5)
  doc.line(margin, 14, pageWidth - margin, 14)

  doc.setFont('helvetica', 'bold')
  doc.setFontSize(8.5)
  doc.setTextColor(12, 17, 24)
  doc.text(`${companyName} · INVENTRA ASSET`, margin, 9)

  doc.setFont('helvetica', 'normal')
  doc.setFontSize(8)
  doc.setTextColor(82, 94, 111)
  doc.text(`${options.reportTitle}  ·  Periode: ${options.periodLabel}`, pageWidth - margin, 9, { align: 'right' })
}

function drawSectionHeading(doc: jsPDF, margin: number, cursorY: number, title: string, subtitle: string) {
  doc.setFillColor(11, 125, 114)
  doc.rect(margin, cursorY - 4, 2.4, 9.5, 'F')

  doc.setFont('helvetica', 'bold')
  doc.setFontSize(11)
  doc.setTextColor(12, 17, 24)
  doc.text(title, margin + 5, cursorY)

  doc.setFont('helvetica', 'normal')
  doc.setFontSize(8.3)
  doc.setTextColor(82, 94, 111)
  doc.text(subtitle, margin + 5, cursorY + 4.5)
  return cursorY + 8.5
}

export function generateAssetPdf(options: AssetPdfReportOptions) {
  const includeBalanceSheet = Boolean(options.includeBalanceSheet && options.balanceSheet)
  const includeList = options.includeList !== false
  const includeExits = options.includeExits !== false
  const includeDistribution = options.includeDistribution !== false
  const includePhotos = options.includePhotos !== false

  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' })
  const pageWidth = doc.internal.pageSize.getWidth()
  const pageHeight = doc.internal.pageSize.getHeight()
  const margin = 14
  const printedAt = new Intl.DateTimeFormat('id-ID', {
    day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit',
  }).format(new Date())

  drawCoverBanner(doc, pageWidth, margin, options, printedAt)

  let cursorY = 34
  let sectionNo = 0

  // Summary KPI Boxes
  if (options.summaryStats.length) {
    const gap = 4
    const boxW = (pageWidth - margin * 2 - gap * (options.summaryStats.length - 1)) / options.summaryStats.length
    options.summaryStats.forEach((stat, idx) => {
      const x = margin + idx * (boxW + gap)
      doc.setFillColor(246, 247, 248)
      doc.setDrawColor(226, 230, 236)
      doc.setLineWidth(0.3)
      doc.roundedRect(x, cursorY, boxW, 14, 1.5, 1.5, 'FD')

      doc.setFont('helvetica', 'normal')
      doc.setFontSize(7.2)
      doc.setTextColor(82, 94, 111)
      doc.text(stat.label.toUpperCase(), x + 3.5, cursorY + 5)

      doc.setFont('helvetica', 'bold')
      doc.setFontSize(10)
      doc.setTextColor(12, 17, 24)
      doc.text(stat.value, x + 3.5, cursorY + 11)
    })
    cursorY += 20
  }

  // Section 0: Neraca & Posisi Nilai Aset (Asset Balance Sheet as of Cutoff Date)
  if (includeBalanceSheet && options.balanceSheet) {
    const bs = options.balanceSheet
    sectionNo += 1
    cursorY = drawSectionHeading(
      doc,
      margin,
      cursorY,
      `${sectionNo}. Neraca & Posisi Nilai Aset (Per ${bs.cutoffLabel})`,
      'Ikhtisar nilai perolehan aset aktif, mutasi penambahan & pelepasan dalam periode, serta komposisi kekayaan aset per kategori.',
    )

    const movementRows: Array<Array<string | number>> = []
    if (bs.hasRangeStart) {
      movementRows.push(['Saldo Awal Aset (Sebelum Periode)', `${bs.openingCount} aset`, fmtRp(bs.openingValue)])
    }
    movementRows.push([
      bs.hasRangeStart ? '(+) Penambahan Aset Masuk dalam Periode' : '(+) Total Aset Masuk s/d Tanggal Cutoff',
      `${bs.additionsCount} aset`,
      fmtRp(bs.additionsValue),
    ])
    movementRows.push([
      '(-) Pengurangan Aset Keluar (Dijual / Dimusnahkan / Lainnya)',
      `${bs.disposalsCount} aset`,
      `(${fmtRp(bs.disposalsBookValue)})`,
    ])
    movementRows.push([
      `SALDO AKHIR — POSISI NILAI ASET AKTIF PER ${bs.cutoffLabel.toUpperCase()}`,
      `${bs.closingCount} aset`,
      fmtRp(bs.closingValue),
    ])
    if (bs.soldProceeds > 0) {
      movementRows.push(['Catatan: Total Realisasi Hasil Penjualan Aset', '—', fmtRp(bs.soldProceeds)])
    }

    autoTable(doc, {
      startY: cursorY,
      margin: { top: 20, left: margin, right: margin, bottom: 18 },
      head: [['Uraian Posisi & Mutasi Nilai Aset', 'Jumlah Unit', 'Nilai Perolehan (Rp)']],
      body: movementRows,
      theme: 'grid',
      styles: {
        font: 'helvetica',
        fontSize: 8.4,
        cellPadding: { top: 2.8, right: 3.5, bottom: 2.8, left: 3.5 },
        textColor: [24, 34, 46],
        lineColor: [226, 230, 236],
        lineWidth: 0.25,
      },
      headStyles: { fillColor: [12, 17, 24], textColor: [255, 255, 255], fontStyle: 'bold' },
      columnStyles: {
        1: { cellWidth: 32, halign: 'right' },
        2: { cellWidth: 52, halign: 'right', fontStyle: 'bold' },
      },
      didParseCell(data) {
        if (data.section !== 'body') return
        const label = String(data.row.raw && Array.isArray(data.row.raw) ? data.row.raw[0] : '')
        if (label.startsWith('SALDO AKHIR')) {
          data.cell.styles.fillColor = [232, 245, 243]
          data.cell.styles.textColor = [8, 101, 92]
          data.cell.styles.fontStyle = 'bold'
        } else if (label.startsWith('(-)')) {
          data.cell.styles.textColor = [181, 50, 15]
        }
      },
    })

    cursorY = ((doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? cursorY + 24) + 8

    // Breakdown of Closing Balance by Category & Location side-by-side
    const halfW = (pageWidth - margin * 2 - 8) / 2
    autoTable(doc, {
      startY: cursorY,
      margin: { top: 20, left: margin, right: margin + halfW + 8, bottom: 18 },
      head: [['Kode', 'Neraca per Kategori (Aktif)', 'Unit', 'Nilai Aset (Rp)', 'Porsi']],
      body: [
        ...(bs.byCategory.length
          ? bs.byCategory.map((c) => [c.prefix, c.name, c.count, fmtRp(c.value), `${c.sharePct}%`])
          : [['—', 'Tidak ada aset aktif per tanggal cutoff', 0, fmtRp(0), '0%']]),
        ['', 'TOTAL NILAI ASET AKTIF', bs.closingCount, fmtRp(bs.closingValue), bs.closingValue > 0 ? '100%' : '0%'],
      ],
      theme: 'grid',
      styles: { font: 'helvetica', fontSize: 8, cellPadding: 2.5, lineColor: [226, 230, 236], lineWidth: 0.25 },
      headStyles: { fillColor: [11, 125, 114], textColor: [255, 255, 255], fontStyle: 'bold' },
      columnStyles: {
        0: { cellWidth: 13, fontStyle: 'bold', halign: 'center' },
        2: { cellWidth: 14, halign: 'right' },
        3: { halign: 'right', fontStyle: 'bold' },
        4: { cellWidth: 14, halign: 'right' },
      },
      didParseCell(data) {
        if (data.section === 'body' && data.row.index === (bs.byCategory.length || 1)) {
          data.cell.styles.fillColor = [241, 243, 245]
          data.cell.styles.fontStyle = 'bold'
          data.cell.styles.textColor = [12, 17, 24]
        }
      },
    })
    const leftBsY = (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? cursorY + 20

    autoTable(doc, {
      startY: cursorY,
      margin: { top: 20, left: margin + halfW + 8, right: margin, bottom: 18 },
      head: [['Neraca per Lokasi (Aktif)', 'Unit', 'Nilai Aset (Rp)']],
      body: [
        ...(bs.byLocation.length
          ? bs.byLocation.map((l) => [l.location, l.count, fmtRp(l.value)])
          : [['Tidak ada aset aktif per tanggal cutoff', 0, fmtRp(0)]]),
        ['TOTAL NILAI ASET AKTIF', bs.closingCount, fmtRp(bs.closingValue)],
      ],
      theme: 'grid',
      styles: { font: 'helvetica', fontSize: 8, cellPadding: 2.5, lineColor: [226, 230, 236], lineWidth: 0.25 },
      headStyles: { fillColor: [11, 125, 114], textColor: [255, 255, 255], fontStyle: 'bold' },
      columnStyles: {
        1: { cellWidth: 16, halign: 'right' },
        2: { halign: 'right', fontStyle: 'bold' },
      },
      didParseCell(data) {
        if (data.section === 'body' && data.row.index === (bs.byLocation.length || 1)) {
          data.cell.styles.fillColor = [241, 243, 245]
          data.cell.styles.fontStyle = 'bold'
          data.cell.styles.textColor = [12, 17, 24]
        }
      },
    })
    const rightBsY = (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? cursorY + 20
    cursorY = Math.max(leftBsY, rightBsY) + 12
  }

  // Section A: Daftar Aset
  if (includeList) {
    if (sectionNo > 0) {
      doc.addPage()
      cursorY = 22
    }
    sectionNo += 1
    const hasAnyPhoto = includePhotos && options.allAssets.some((a) => Boolean(a.photoDataUrl))
    cursorY = drawSectionHeading(
      doc,
      margin,
      cursorY,
      `${sectionNo}. Daftar Aset Perusahaan`,
      `Menampilkan ${options.allAssets.length} aset tercatat lengkap dengan kode, nilai perolehan (Rp), PIC, lokasi, tanggal masuk, dan status.`,
    )

    const listHeaders = hasAnyPhoto
      ? ['Foto', 'Kode', 'Nama Barang & Merk/Tipe', 'Kategori', 'PIC & Lokasi', 'Tgl Masuk', 'Nilai Aset (Rp)', 'Status', 'Keterangan']
      : ['Kode', 'Nama Barang & Merk/Tipe', 'Kategori', 'PIC & Lokasi', 'Tgl Masuk', 'Nilai Aset (Rp)', 'Status', 'Keterangan']

    const listBody = options.allAssets.length
      ? options.allAssets.map((a) => {
          const label = a.brandType && a.brandType !== '—' ? `${a.name}\n${a.brandType}` : a.name
          const picLoc = `${a.pic}\n${a.location}`
          const base = [a.code, label, a.category, picLoc, a.entryDate, a.purchaseValue, a.status, a.notes || '—']
          return hasAnyPhoto ? ['', ...base] : base
        })
      : [[{ content: 'Tidak ada data aset pada rentang tanggal & filter yang dipilih.', colSpan: listHeaders.length, styles: { halign: 'center' as const, textColor: [100, 116, 139] as [number, number, number], fontStyle: 'italic' as const } }]]

    autoTable(doc, {
      startY: cursorY,
      margin: { top: 20, left: margin, right: margin, bottom: 18 },
      head: [listHeaders],
      body: listBody,
      theme: 'grid',
      showHead: 'everyPage',
      rowPageBreak: 'avoid',
      styles: {
        font: 'helvetica',
        fontSize: 7.8,
        cellPadding: { top: 2.4, right: 2.6, bottom: 2.4, left: 2.6 },
        textColor: [24, 34, 46],
        lineColor: [226, 230, 236],
        lineWidth: 0.25,
        overflow: 'linebreak',
        valign: 'middle',
        minCellHeight: hasAnyPhoto ? 14 : 7,
      },
      headStyles: {
        fillColor: [12, 17, 24],
        textColor: [255, 255, 255],
        fontStyle: 'bold',
        fontSize: 7.8,
        minCellHeight: 8,
      },
      columnStyles: hasAnyPhoto
        ? {
            0: { cellWidth: 16, halign: 'center' },
            1: { cellWidth: 17, fontStyle: 'bold' },
            6: { halign: 'right', fontStyle: 'bold' },
          }
        : {
            0: { cellWidth: 17, fontStyle: 'bold' },
            5: { halign: 'right', fontStyle: 'bold' },
          },
      alternateRowStyles: {
        fillColor: [250, 251, 252],
      },
      didParseCell(data) {
        if (data.section !== 'body') return
        const text = String(data.cell.raw ?? '').trim()
        if (text === 'Aktif') {
          data.cell.styles.textColor = [8, 101, 92]
          data.cell.styles.fontStyle = 'bold'
        } else if (text === 'Dimusnahkan') {
          data.cell.styles.textColor = [181, 50, 15]
          data.cell.styles.fontStyle = 'bold'
        } else if (text === 'Dijual') {
          data.cell.styles.textColor = [30, 64, 175]
          data.cell.styles.fontStyle = 'bold'
        }
      },
      didDrawCell(data) {
        if (!hasAnyPhoto || data.section !== 'body' || data.column.index !== 0) return
        const row = options.allAssets[data.row.index]
        if (!row?.photoDataUrl) return
        try {
          const size = 11
          const x = data.cell.x + (data.cell.width - size) / 2
          const y = data.cell.y + (data.cell.height - size) / 2
          doc.addImage(row.photoDataUrl, x, y, size, size)
        } catch {
          // Skip unsupported image silently
        }
      },
    })

    cursorY = ((doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? cursorY + 14) + 12
  }

  // Section B: Rekap Aset Keluar
  if (includeExits) {
    if (sectionNo > 0) {
      doc.addPage()
      cursorY = 22
    }
    sectionNo += 1
    const hasExitPhoto = includePhotos && options.exitedAssets.some((a) => Boolean(a.photoDataUrl))
    cursorY = drawSectionHeading(
      doc,
      margin,
      cursorY,
      `${sectionNo}. Rekap Aset Keluar (Dijual / Dimusnahkan / Lainnya)`,
      `Total ${options.exitedAssets.length} aset tercatat keluar pada periode ini beserta nilai perolehan, nilai jual, dan keterangan.`,
    )

    const exitHeaders = hasExitPhoto
      ? ['Foto', 'Kode', 'Nama Barang', 'PIC & Lokasi', 'Tgl Masuk / Keluar', 'Arah Keluar', 'Nilai Awal', 'Nilai Jual', 'Keterangan']
      : ['Kode', 'Nama Barang', 'PIC & Lokasi', 'Tgl Masuk / Keluar', 'Arah Keluar', 'Nilai Awal', 'Nilai Jual', 'Keterangan']

    const exitBody = options.exitedAssets.length
      ? options.exitedAssets.map((a) => {
          const label = a.brandType && a.brandType !== '—' ? `${a.name}\n${a.brandType}` : a.name
          const picLoc = `${a.pic}\n${a.location}`
          const dates = `M: ${a.entryDate}\nK: ${a.exitDate}`
          const base = [a.code, label, picLoc, dates, a.exitType, a.purchaseValue, a.exitValue, a.exitNotes || '—']
          return hasExitPhoto ? ['', ...base] : base
        })
      : [[{ content: 'Tidak ada catatan aset keluar pada rentang tanggal & filter yang dipilih.', colSpan: exitHeaders.length, styles: { halign: 'center' as const, textColor: [100, 116, 139] as [number, number, number], fontStyle: 'italic' as const } }]]

    autoTable(doc, {
      startY: cursorY,
      margin: { top: 20, left: margin, right: margin, bottom: 18 },
      head: [exitHeaders],
      body: exitBody,
      theme: 'grid',
      showHead: 'everyPage',
      rowPageBreak: 'avoid',
      styles: {
        font: 'helvetica',
        fontSize: 7.8,
        cellPadding: { top: 2.4, right: 2.6, bottom: 2.4, left: 2.6 },
        textColor: [24, 34, 46],
        lineColor: [226, 230, 236],
        lineWidth: 0.25,
        overflow: 'linebreak',
        valign: 'middle',
        minCellHeight: hasExitPhoto ? 14 : 7,
      },
      headStyles: {
        fillColor: [11, 125, 114],
        textColor: [255, 255, 255],
        fontStyle: 'bold',
        fontSize: 7.8,
        minCellHeight: 8,
      },
      columnStyles: hasExitPhoto
        ? {
            0: { cellWidth: 16, halign: 'center' },
            1: { cellWidth: 17, fontStyle: 'bold' },
            6: { halign: 'right' },
            7: { halign: 'right', fontStyle: 'bold' },
          }
        : {
            0: { cellWidth: 17, fontStyle: 'bold' },
            5: { halign: 'right' },
            6: { halign: 'right', fontStyle: 'bold' },
          },
      alternateRowStyles: {
        fillColor: [250, 251, 252],
      },
      didDrawCell(data) {
        if (!hasExitPhoto || data.section !== 'body' || data.column.index !== 0) return
        const row = options.exitedAssets[data.row.index]
        if (!row?.photoDataUrl) return
        try {
          const size = 11
          const x = data.cell.x + (data.cell.width - size) / 2
          const y = data.cell.y + (data.cell.height - size) / 2
          doc.addImage(row.photoDataUrl, x, y, size, size)
        } catch {
          // Skip unsupported image silently
        }
      },
    })

    cursorY = ((doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? cursorY + 14) + 12
  }

  // Section C: Rekap Distribusi Kategori & Lokasi
  if (includeDistribution) {
    if (sectionNo > 0 && cursorY > pageHeight - 68) {
      doc.addPage()
      cursorY = 22
    }
    sectionNo += 1
    cursorY = drawSectionHeading(
      doc,
      margin,
      cursorY,
      `${sectionNo}. Distribusi Unit Aset per Kategori & Lokasi`,
      'Rekapitulasi jumlah unit aset aktif dan keluar berdasarkan kategori kode serta lokasi penempatan.',
    )

    const halfW = (pageWidth - margin * 2 - 8) / 2
    autoTable(doc, {
      startY: cursorY,
      margin: { top: 20, left: margin, right: margin + halfW + 8, bottom: 18 },
      head: [['Kode', 'Kategori', 'Aktif', 'Keluar', 'Total']],
      body: options.byCategory.length
        ? options.byCategory.map((c) => [c.prefix, c.name, c.active, c.exited, c.total])
        : [['—', 'Belum ada data', 0, 0, 0]],
      theme: 'grid',
      styles: { font: 'helvetica', fontSize: 8, cellPadding: 2.5, lineColor: [226, 230, 236], lineWidth: 0.25 },
      headStyles: { fillColor: [12, 17, 24], textColor: [255, 255, 255], fontStyle: 'bold' },
      columnStyles: { 2: { halign: 'right' }, 3: { halign: 'right' }, 4: { halign: 'right', fontStyle: 'bold' } },
    })
    const leftEndY = (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? cursorY + 20

    autoTable(doc, {
      startY: cursorY,
      margin: { top: 20, left: margin + halfW + 8, right: margin, bottom: 18 },
      head: [['Lokasi', 'Aktif', 'Keluar', 'Total']],
      body: options.byLocation.length
        ? options.byLocation.map((l) => [l.location, l.active, l.exited, l.total])
        : [['Belum ada data', 0, 0, 0]],
      theme: 'grid',
      styles: { font: 'helvetica', fontSize: 8, cellPadding: 2.5, lineColor: [226, 230, 236], lineWidth: 0.25 },
      headStyles: { fillColor: [12, 17, 24], textColor: [255, 255, 255], fontStyle: 'bold' },
      columnStyles: { 1: { halign: 'right' }, 2: { halign: 'right' }, 3: { halign: 'right', fontStyle: 'bold' } },
    })
    const rightEndY = (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? cursorY + 20

    cursorY = Math.max(leftEndY, rightEndY) + 12
  }

  // Signature block on final page
  if (cursorY > pageHeight - 40) {
    doc.addPage()
    cursorY = 24
  }
  const companyLabel = options.companyName || 'INVENTRA'
  const sigW = (pageWidth - margin * 2 - 16) / 3
  const sigLabels = [
    'Disiapkan oleh,\nAdmin Aset',
    'Diperiksa oleh,\nGeneral Affairs / PIC',
    `Disetujui oleh,\nManajemen ${companyLabel}`,
  ]
  sigLabels.forEach((lbl, idx) => {
    const x = margin + idx * (sigW + 8)
    doc.setDrawColor(207, 214, 224)
    doc.setLineWidth(0.3)
    doc.roundedRect(x, cursorY, sigW, 22, 1.5, 1.5, 'S')
    const [top, bottom] = lbl.split('\n')
    doc.setFont('helvetica', 'normal')
    doc.setFontSize(8)
    doc.setTextColor(82, 94, 111)
    doc.text(top || '', x + sigW / 2, cursorY + 5.5, { align: 'center' })
    doc.setFont('helvetica', 'bold')
    doc.setFontSize(8.5)
    doc.setTextColor(12, 17, 24)
    doc.text(bottom || '', x + sigW / 2, cursorY + 19, { align: 'center' })
  })

  const totalPages = doc.getNumberOfPages()
  const year = new Date().getFullYear()
  for (let p = 1; p <= totalPages; p++) {
    doc.setPage(p)
    if (p > 1) drawRunningHeader(doc, pageWidth, margin, options)
    doc.setDrawColor(226, 230, 236)
    doc.setLineWidth(0.3)
    doc.line(margin, pageHeight - 12, pageWidth - margin, pageHeight - 12)
    doc.setFont('helvetica', 'normal')
    doc.setFontSize(8)
    doc.setTextColor(82, 94, 111)
    doc.text(`Copyright © ${year} by DaySheet.id · INVENTRA Asset Control (${companyLabel})`, margin, pageHeight - 7)
    doc.text(`Halaman ${p} dari ${totalPages}`, pageWidth - margin, pageHeight - 7, { align: 'right' })
  }

  doc.save(options.filename)
}
