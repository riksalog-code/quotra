import type { SupabaseClient } from '@supabase/supabase-js';
import {
  PDFDocument,
  StandardFonts,
  rgb,
  type PDFFont,
  type PDFPage,
} from 'pdf-lib';

export const QUOTE_PDF_BUCKET = 'quote-pdfs';

interface TenantPdfInfo {
  id: string;
  name: string;
  currency: string;
  quote_validity_days: number;
}

interface QuotePdfRow {
  id: string;
  tenant_id: string;
  quote_number: string;
  customer_name: string | null;
  customer_company: string | null;
  customer_phone: string | null;
  status: string;
  currency: string;
  subtotal: number;
  discount_pct: number;
  discount_amount: number;
  tax_rate: number;
  tax_amount: number;
  total_amount: number;
  notes: string | null;
  valid_until: string | null;
  created_at: string;
  metadata: Record<string, unknown> | null;
}

interface QuoteItemPdfRow {
  line_no: number;
  sku_snapshot: string | null;
  item_name: string;
  unit: string;
  qty: number;
  unit_price: number;
  discount_pct: number;
  line_total: number;
}

export interface GeneratedQuotePdfResult {
  quoteId: string;
  quoteNumber: string;
  bucket: string;
  storagePath: string;
  pdfBytes: Uint8Array;
  generatedAt: string;
}

function sanitizePdfText(raw: string | null | undefined): string {
  if (!raw) return '-';
  return raw
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/[^\x20-\x7E\xA0-\xFF]/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim() || '-';
}

function formatMoney(amount: number | string | null | undefined, currency = 'IDR'): string {
  const num = Number(amount ?? 0);
  const formatted = Math.round(num).toLocaleString('id-ID');
  return currency === 'IDR' ? `Rp ${formatted}` : `${currency} ${formatted}`;
}

function formatDateId(isoOrDate: string | null | undefined): string {
  if (!isoOrDate) return '-';
  const d = new Date(isoOrDate);
  if (Number.isNaN(d.getTime())) return sanitizePdfText(isoOrDate);
  return new Intl.DateTimeFormat('id-ID', {
    day: '2-digit',
    month: 'long',
    year: 'numeric',
    timeZone: 'Asia/Jakarta',
  }).format(d);
}

function mapStatusLabel(status: string): string {
  switch (status) {
    case 'approved':
      return 'DISETUJUI';
    case 'sent':
      return 'TERKIRIM';
    case 'deal':
      return 'DEAL / PO';
    case 'pending_approval':
      return 'MENUNGGU PERSETUJUAN';
    case 'rejected':
      return 'DITOLAK';
    default:
      return 'DRAF';
  }
}

function wrapText(
  text: string,
  font: PDFFont,
  fontSize: number,
  maxWidth: number
): string[] {
  const clean = sanitizePdfText(text);
  const words = clean.split(' ');
  const lines: string[] = [];
  let current = '';

  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (font.widthOfTextAtSize(candidate, fontSize) <= maxWidth) {
      current = candidate;
      continue;
    }

    if (current) {
      lines.push(current);
      current = '';
    }

    if (font.widthOfTextAtSize(word, fontSize) <= maxWidth) {
      current = word;
    } else {
      let chunk = '';
      for (const ch of word) {
        if (font.widthOfTextAtSize(chunk + ch, fontSize) <= maxWidth) {
          chunk += ch;
        } else {
          if (chunk) lines.push(chunk);
          chunk = ch;
        }
      }
      current = chunk;
    }
  }

  if (current) lines.push(current);
  return lines.length > 0 ? lines : ['-'];
}

export async function renderQuotePdfBytes(params: {
  tenant: TenantPdfInfo;
  quote: QuotePdfRow;
  items: QuoteItemPdfRow[];
  approvedByLabel?: string | null;
}): Promise<Uint8Array> {
  const { tenant, quote, items, approvedByLabel } = params;
  const currency = quote.currency || tenant.currency || 'IDR';

  const pdfDoc = await PDFDocument.create();
  pdfDoc.setTitle(`SPH ${quote.quote_number} - ${tenant.name}`);
  pdfDoc.setAuthor(tenant.name);
  pdfDoc.setCreator('Quotra B2B Quote Platform');

  const fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);

  const pageWidth = 595.28; // A4
  const pageHeight = 841.89;
  const marginX = 44;
  const contentWidth = pageWidth - marginX * 2;
  const marginBottom = 56;

  const colorSlate900 = rgb(0.06, 0.09, 0.16);
  const colorSlate700 = rgb(0.2, 0.25, 0.33);
  const colorSlate500 = rgb(0.39, 0.45, 0.55);
  const colorBorder = rgb(0.84, 0.87, 0.91);
  const colorBgSoft = rgb(0.96, 0.97, 0.98);
  const colorAccent = rgb(0.02, 0.59, 0.41);
  const colorWhite = rgb(1, 1, 1);

  let page: PDFPage = pdfDoc.addPage([pageWidth, pageHeight]);
  let y = pageHeight - 44;

  const drawRightText = (
    targetPage: PDFPage,
    text: string,
    rightX: number,
    yPos: number,
    size: number,
    font: PDFFont,
    color = colorSlate900
  ) => {
    const clean = sanitizePdfText(text);
    const w = font.widthOfTextAtSize(clean, size);
    targetPage.drawText(clean, { x: rightX - w, y: yPos, size, font, color });
  };

  // --- KOP SURAT ---
  page.drawRectangle({
    x: 0,
    y: pageHeight - 96,
    width: pageWidth,
    height: 96,
    color: colorSlate900,
  });

  page.drawRectangle({
    x: 0,
    y: pageHeight - 100,
    width: pageWidth,
    height: 4,
    color: colorAccent,
  });

  page.drawText(sanitizePdfText(tenant.name.toUpperCase()), {
    x: marginX,
    y: pageHeight - 44,
    size: 16,
    font: fontBold,
    color: colorWhite,
  });

  page.drawText('SURAT PENAWARAN HARGA (SPH)', {
    x: marginX,
    y: pageHeight - 66,
    size: 10,
    font: fontRegular,
    color: rgb(0.75, 0.93, 0.85),
  });

  drawRightText(
    page,
    quote.quote_number,
    pageWidth - marginX,
    pageHeight - 44,
    12,
    fontBold,
    colorWhite
  );
  drawRightText(
    page,
    `Status: ${mapStatusLabel(quote.status)}`,
    pageWidth - marginX,
    pageHeight - 64,
    9,
    fontBold,
    rgb(0.65, 0.95, 0.82)
  );

  y = pageHeight - 124;

  // --- METADATA & PENERIMA ---
  const recipientName = sanitizePdfText(
    quote.customer_company || quote.customer_name || 'Pelanggan'
  );
  const recipientContact =
    quote.customer_company && quote.customer_name
      ? `${sanitizePdfText(quote.customer_name)} (${sanitizePdfText(quote.customer_phone)})`
      : sanitizePdfText(quote.customer_phone);

  page.drawText('KEPADA YTH.', {
    x: marginX,
    y,
    size: 8,
    font: fontBold,
    color: colorSlate500,
  });
  page.drawText(recipientName, {
    x: marginX,
    y: y - 15,
    size: 11,
    font: fontBold,
    color: colorSlate900,
  });
  page.drawText(`Kontak: ${recipientContact}`, {
    x: marginX,
    y: y - 30,
    size: 9,
    font: fontRegular,
    color: colorSlate700,
  });

  drawRightText(
    page,
    `Tanggal Terbit : ${formatDateId(quote.created_at)}`,
    pageWidth - marginX,
    y - 4,
    9,
    fontRegular,
    colorSlate700
  );
  drawRightText(
    page,
    `Berlaku Hingga : ${formatDateId(quote.valid_until)}`,
    pageWidth - marginX,
    y - 19,
    9,
    fontBold,
    colorSlate900
  );
  drawRightText(
    page,
    `Mata Uang : ${currency}`,
    pageWidth - marginX,
    y - 34,
    9,
    fontRegular,
    colorSlate700
  );

  y -= 56;

  // --- KOLOM TABEL ITEM ---
  const colNoX = marginX + 6;
  const colSkuX = marginX + 32;
  const colNameX = marginX + 124;
  const colNameWidth = 188;
  const colQtyRight = marginX + 362;
  const colUnitPriceRight = marginX + 436;
  const colTotalRight = marginX + contentWidth - 6;

  const drawTableHeader = (targetPage: PDFPage, startY: number): number => {
    targetPage.drawRectangle({
      x: marginX,
      y: startY - 22,
      width: contentWidth,
      height: 22,
      color: colorBgSoft,
      borderColor: colorBorder,
      borderWidth: 0.75,
    });

    const textY = startY - 14;
    targetPage.drawText('No', { x: colNoX, y: textY, size: 8.5, font: fontBold, color: colorSlate700 });
    targetPage.drawText('SKU', { x: colSkuX, y: textY, size: 8.5, font: fontBold, color: colorSlate700 });
    targetPage.drawText('Deskripsi Produk', { x: colNameX, y: textY, size: 8.5, font: fontBold, color: colorSlate700 });
    drawRightText(targetPage, 'Qty', colQtyRight, textY, 8.5, fontBold, colorSlate700);
    drawRightText(targetPage, 'Harga Satuan', colUnitPriceRight, textY, 8.5, fontBold, colorSlate700);
    drawRightText(targetPage, 'Jumlah', colTotalRight, textY, 8.5, fontBold, colorSlate700);

    return startY - 22;
  };

  const ensureSpace = (neededHeight: number, redrawTableHeader = false) => {
    if (y - neededHeight >= marginBottom) return;
    page = pdfDoc.addPage([pageWidth, pageHeight]);
    y = pageHeight - 48;
    if (redrawTableHeader) {
      y = drawTableHeader(page, y);
    }
  };

  y = drawTableHeader(page, y);

  for (const item of items) {
    const descLines = wrapText(item.item_name, fontRegular, 8.5, colNameWidth);
    const skuLines = wrapText(item.sku_snapshot || '-', fontRegular, 8, 86);
    const lineCount = Math.max(descLines.length, skuLines.length, 1);
    const rowHeight = Math.max(22, lineCount * 11 + 10);

    ensureSpace(rowHeight + 8, true);

    const rowTop = y;
    const baseTextY = rowTop - 13;

    page.drawText(String(item.line_no), {
      x: colNoX,
      y: baseTextY,
      size: 8.5,
      font: fontRegular,
      color: colorSlate500,
    });

    skuLines.forEach((line, idx) => {
      page.drawText(line, {
        x: colSkuX,
        y: baseTextY - idx * 11,
        size: 8,
        font: fontRegular,
        color: colorSlate700,
      });
    });

    descLines.forEach((line, idx) => {
      page.drawText(line, {
        x: colNameX,
        y: baseTextY - idx * 11,
        size: 8.5,
        font: fontRegular,
        color: colorSlate900,
      });
    });

    drawRightText(
      page,
      `${Number(item.qty)} ${sanitizePdfText(item.unit)}`,
      colQtyRight,
      baseTextY,
      8.5,
      fontRegular,
      colorSlate900
    );
    drawRightText(
      page,
      formatMoney(item.unit_price, currency),
      colUnitPriceRight,
      baseTextY,
      8.5,
      fontRegular,
      colorSlate700
    );
    drawRightText(
      page,
      formatMoney(item.line_total, currency),
      colTotalRight,
      baseTextY,
      8.5,
      fontBold,
      colorSlate900
    );

    y -= rowHeight;
    page.drawLine({
      start: { x: marginX, y },
      end: { x: marginX + contentWidth, y },
      thickness: 0.5,
      color: colorBorder,
    });
  }

  // --- RINGKASAN FINANSIAL ---
  y -= 14;
  ensureSpace(110, false);

  const summaryBoxX = marginX + contentWidth - 230;
  const summaryLabelX = summaryBoxX + 10;
  const summaryValueRight = marginX + contentWidth - 8;

  const drawSummaryRow = (label: string, value: string, bold = false) => {
    page.drawText(label, {
      x: summaryLabelX,
      y,
      size: bold ? 10 : 9,
      font: bold ? fontBold : fontRegular,
      color: bold ? colorSlate900 : colorSlate700,
    });
    drawRightText(
      page,
      value,
      summaryValueRight,
      y,
      bold ? 10 : 9,
      bold ? fontBold : fontRegular,
      bold ? colorAccent : colorSlate900
    );
    y -= 16;
  };

  drawSummaryRow('Subtotal', formatMoney(quote.subtotal, currency));
  if (Number(quote.discount_amount) > 0) {
    drawSummaryRow(
      `Diskon (${Number(quote.discount_pct)}%)`,
      `- ${formatMoney(quote.discount_amount, currency)}`
    );
  }
  drawSummaryRow(
    `PPN (${Number(quote.tax_rate)}%)`,
    formatMoney(quote.tax_amount, currency)
  );

  page.drawRectangle({
    x: summaryBoxX,
    y: y - 8,
    width: 230,
    height: 24,
    color: colorBgSoft,
    borderColor: colorAccent,
    borderWidth: 1,
  });
  page.drawText('TOTAL PENAWARAN', {
    x: summaryLabelX,
    y: y,
    size: 9.5,
    font: fontBold,
    color: colorSlate900,
  });
  drawRightText(
    page,
    formatMoney(quote.total_amount, currency),
    summaryValueRight,
    y,
    10.5,
    fontBold,
    colorAccent
  );

  // --- CATATAN & SYARAT ---
  y -= 36;
  ensureSpace(120, false);

  page.drawText('Syarat & Ketentuan:', {
    x: marginX,
    y,
    size: 9,
    font: fontBold,
    color: colorSlate900,
  });
  y -= 14;

  const terms: string[] = [
    `1. Penawaran berlaku hingga ${formatDateId(quote.valid_until)} dan harga dapat berubah sewaktu-waktu tanpa pemberitahuan apabila melewati masa berlaku.`,
    '2. Ketersediaan stok akan dikonfirmasi kembali saat Purchase Order (PO) resmi diterima.',
    '3. Harap cantumkan nomor SPH pada dokumen PO untuk mempercepat pemrosesan pesanan.',
  ];
  if (quote.notes?.trim()) {
    terms.push(`4. Catatan: ${sanitizePdfText(quote.notes)}`);
  }

  for (const term of terms) {
    const wrapped = wrapText(term, fontRegular, 8.2, contentWidth);
    for (const line of wrapped) {
      ensureSpace(14, false);
      page.drawText(line, {
        x: marginX,
        y,
        size: 8.2,
        font: fontRegular,
        color: colorSlate700,
      });
      y -= 12;
    }
  }

  // --- BLOK TANDA TANGAN ---
  y -= 18;
  ensureSpace(75, false);

  page.drawText('Hormat kami,', {
    x: marginX,
    y,
    size: 9,
    font: fontRegular,
    color: colorSlate700,
  });
  page.drawText(sanitizePdfText(tenant.name), {
    x: marginX,
    y: y - 14,
    size: 9.5,
    font: fontBold,
    color: colorSlate900,
  });

  const verificationLine = approvedByLabel
    ? `Dokumen ini disetujui secara elektronik oleh ${sanitizePdfText(approvedByLabel)}.`
    : 'Dokumen ini diterbitkan secara elektronik oleh sistem penawaran resmi.';

  page.drawText(verificationLine, {
    x: marginX,
    y: y - 42,
    size: 8,
    font: fontRegular,
    color: colorSlate500,
  });

  // --- FOOTER NOMOR HALAMAN ---
  const pages = pdfDoc.getPages();
  pages.forEach((p, idx) => {
    p.drawLine({
      start: { x: marginX, y: 34 },
      end: { x: pageWidth - marginX, y: 34 },
      thickness: 0.5,
      color: colorBorder,
    });
    p.drawText(`${sanitizePdfText(tenant.name)} | ${quote.quote_number}`, {
      x: marginX,
      y: 20,
      size: 7.5,
      font: fontRegular,
      color: colorSlate500,
    });
    drawRightText(
      p,
      `Halaman ${idx + 1} dari ${pages.length}`,
      pageWidth - marginX,
      20,
      7.5,
      fontRegular,
      colorSlate500
    );
  });

  return pdfDoc.save();
}

export async function generateAndUploadQuotePdf(params: {
  adminSupabase: SupabaseClient;
  tenantId: string;
  quoteId: string;
  approvedByLabel?: string | null;
}): Promise<GeneratedQuotePdfResult> {
  const { adminSupabase, tenantId, quoteId, approvedByLabel } = params;

  const [tenantRes, quoteRes, itemsRes] = await Promise.all([
    adminSupabase
      .from('tenants')
      .select('id, name, currency, quote_validity_days')
      .eq('id', tenantId)
      .single(),
    adminSupabase
      .from('quotes')
      .select(
        'id, tenant_id, quote_number, customer_name, customer_company, customer_phone, status, currency, subtotal, discount_pct, discount_amount, tax_rate, tax_amount, total_amount, notes, valid_until, created_at, metadata'
      )
      .eq('id', quoteId)
      .eq('tenant_id', tenantId)
      .single(),
    adminSupabase
      .from('quote_items')
      .select(
        'line_no, sku_snapshot, item_name, unit, qty, unit_price, discount_pct, line_total'
      )
      .eq('quote_id', quoteId)
      .eq('tenant_id', tenantId)
      .order('line_no', { ascending: true }),
  ]);

  if (tenantRes.error || !tenantRes.data) {
    throw new Error(`Tenant tidak ditemukan: ${tenantRes.error?.message ?? 'unknown'}`);
  }
  if (quoteRes.error || !quoteRes.data) {
    throw new Error(`SPH tidak ditemukan: ${quoteRes.error?.message ?? 'unknown'}`);
  }
  if (itemsRes.error) {
    throw new Error(`Gagal memuat rincian item SPH: ${itemsRes.error.message}`);
  }

  const tenant = tenantRes.data as TenantPdfInfo;
  const quote = quoteRes.data as QuotePdfRow;
  const items = (itemsRes.data ?? []) as QuoteItemPdfRow[];

  const pdfBytes = await renderQuotePdfBytes({
    tenant,
    quote,
    items,
    approvedByLabel,
  });

  const safeQuoteNo = quote.quote_number.replace(/[^A-Za-z0-9_-]/g, '_');
  const storagePath = `${tenant.id}/${safeQuoteNo}.pdf`;

  const { error: uploadErr } = await adminSupabase.storage
    .from(QUOTE_PDF_BUCKET)
    .upload(storagePath, pdfBytes, {
      contentType: 'application/pdf',
      upsert: true,
    });

  if (uploadErr) {
    throw new Error(
      `Gagal mengunggah PDF ke bucket "${QUOTE_PDF_BUCKET}": ${uploadErr.message}`
    );
  }

  const generatedAt = new Date().toISOString();
  const nextMetadata = {
    ...(quote.metadata ?? {}),
    pdf_bucket: QUOTE_PDF_BUCKET,
    pdf_storage_path: storagePath,
    pdf_generated_at: generatedAt,
  };

  await adminSupabase
    .from('quotes')
    .update({ metadata: nextMetadata })
    .eq('id', quote.id)
    .eq('tenant_id', tenant.id);

  return {
    quoteId: quote.id,
    quoteNumber: quote.quote_number,
    bucket: QUOTE_PDF_BUCKET,
    storagePath,
    pdfBytes,
    generatedAt,
  };
}
