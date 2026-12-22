export interface TierPriceRule {
  min_qty: number;
  price?: number;
  unit_price?: number;
}

export interface ParsedCatalogCsvRow {
  lineNumber: number;
  sku: string;
  name: string;
  brand: string | null;
  variant: string | null;
  unit: string;
  base_price: number;
  min_price: number;
  stock_qty: number;
  tier_pricing: TierPriceRule[];
  is_active: boolean;
}

export interface CsvRowIssue {
  lineNumber: number;
  sku?: string;
  message: string;
}

export interface ParsedCatalogCsvResult {
  delimiter: ',' | ';';
  totalDataRows: number;
  rows: ParsedCatalogCsvRow[];
  errors: CsvRowIssue[];
  warnings: CsvRowIssue[];
}

const DEFAULT_TIER_PRICE_KEY: 'price' | 'unit_price' = 'price';

export const SAMPLE_DISTRIBUTOR_CSV = [
  'sku;name;brand;variant;unit;base_price;min_price;stock_qty;tier_pricing;is_active',
  'KBL-NYM-3X25-SUP;Kabel NYM 3x2.5mm 50m;Supreme;Roll 50m;roll;685000;640000;85;10:660000|25:645000;true',
  'MCB-1P-16A-SCH;MCB 1 Phase 16A 4.5kA Domae;Schneider;1P 16A;pcs;68000;61000;240;20:65000|100:62000;true',
  'MCB-1P-16A-CHT;MCB 1 Phase 16A NXB-63;Chint;1P 16A;pcs;42000;37500;300;20:40000|100:38500;true',
  'LMP-PNL-18W-PHL;Lampu LED Panel Downlight 18W 6500K Putih;Philips;18W 6500K;unit;92000;82000;150;20:88000|50:84000;true',
  'MCCB-3P-100A-SCH;MCCB 3 Phase 100A 25kA EasyPact EZC100F;Schneider;3P 100A 25kA;pcs;1450000;1320000;32;10:1390000|25:1350000;true',
].join('\r\n');

const HEADER_ALIASES: Record<string, keyof NormalizedRawRecord> = {
  sku: 'sku',
  kode: 'sku',
  kode_sku: 'sku',
  kode_barang: 'sku',
  item_code: 'sku',
  part_number: 'sku',

  name: 'name',
  nama: 'name',
  nama_produk: 'name',
  nama_barang: 'name',
  produk: 'name',
  deskripsi: 'name',
  description: 'name',

  brand: 'brand',
  merek: 'brand',
  merk: 'brand',

  variant: 'variant',
  varian: 'variant',
  spesifikasi: 'variant',
  spec: 'variant',
  tipe: 'variant',

  unit: 'unit',
  satuan: 'unit',
  uom: 'unit',

  base_price: 'base_price',
  harga: 'base_price',
  harga_dasar: 'base_price',
  harga_jual: 'base_price',
  harga_satuan: 'base_price',
  price: 'base_price',

  min_price: 'min_price',
  harga_min: 'min_price',
  harga_minimum: 'min_price',
  harga_bawah: 'min_price',
  floor_price: 'min_price',

  stock_qty: 'stock_qty',
  stok: 'stock_qty',
  stock: 'stock_qty',
  qty: 'stock_qty',
  qty_stok: 'stock_qty',

  tier_pricing: 'tier_pricing',
  harga_grosir: 'tier_pricing',
  harga_tier: 'tier_pricing',
  tier: 'tier_pricing',
  tiers: 'tier_pricing',

  is_active: 'is_active',
  aktif: 'is_active',
  status: 'is_active',
};

interface NormalizedRawRecord {
  sku?: string;
  name?: string;
  brand?: string;
  variant?: string;
  unit?: string;
  base_price?: string;
  min_price?: string;
  stock_qty?: string;
  tier_pricing?: string;
  is_active?: string;
}

function normalizeHeader(raw: string): string {
  return raw
    .replace(/^\uFEFF/, '')
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, '_')
    .replace(/[^a-z0-9_]/g, '');
}

function detectDelimiter(text: string): ',' | ';' {
  const firstNonEmptyLine =
    text
      .replace(/^\uFEFF/, '')
      .split(/\r?\n/)
      .find((line) => line.trim().length > 0) ?? '';

  let inQuotes = false;
  let commaCount = 0;
  let semiCount = 0;

  for (let i = 0; i < firstNonEmptyLine.length; i += 1) {
    const ch = firstNonEmptyLine[i];
    if (ch === '"') {
      inQuotes = !inQuotes;
    } else if (!inQuotes) {
      if (ch === ',') commaCount += 1;
      if (ch === ';') semiCount += 1;
    }
  }

  return semiCount > commaCount ? ';' : ',';
}

function parseCsvMatrix(text: string, delimiter: ',' | ';'): string[][] {
  const cleaned = text.replace(/^\uFEFF/, '');
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;

  for (let i = 0; i < cleaned.length; i += 1) {
    const ch = cleaned[i];
    const next = cleaned[i + 1];

    if (inQuotes) {
      if (ch === '"') {
        if (next === '"') {
          cell += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        cell += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
      continue;
    }

    if (ch === delimiter) {
      row.push(cell);
      cell = '';
      continue;
    }

    if (ch === '\r' || ch === '\n') {
      if (ch === '\r' && next === '\n') i += 1;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
      continue;
    }

    cell += ch;
  }

  if (cell.length > 0 || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }

  return rows;
}

export function parseFlexibleNumber(raw: string | undefined): number | null {
  if (!raw) return null;
  let cleaned = raw
    .replace(/rp\.?/gi, '')
    .replace(/idr/gi, '')
    .replace(/\s+/g, '')
    .trim();

  if (!cleaned) return null;

  // Format Indonesia: 1.450.000 atau 685.000,50
  if (/^-?\d{1,3}(\.\d{3})+(,\d+)?$/.test(cleaned)) {
    cleaned = cleaned.replace(/\./g, '').replace(',', '.');
  } else if (/^-?\d{1,3}(,\d{3})+(\.\d+)?$/.test(cleaned)) {
    // Format US/Inggris: 1,450,000 atau 685,000.50
    cleaned = cleaned.replace(/,/g, '');
  } else if (cleaned.includes(',') && !cleaned.includes('.')) {
    cleaned = cleaned.replace(',', '.');
  }

  const num = Number(cleaned);
  return Number.isFinite(num) ? num : null;
}

function parseBooleanFlag(raw: string | undefined, defaultValue = true): boolean {
  if (!raw || !raw.trim()) return defaultValue;
  const val = raw.trim().toLowerCase();
  if (['false', '0', 'no', 'n', 'tidak', 'nonaktif', 'inactive'].includes(val)) {
    return false;
  }
  if (['true', '1', 'yes', 'y', 'ya', 'aktif', 'active'].includes(val)) {
    return true;
  }
  return defaultValue;
}

function buildTierRule(minQty: number, tierPrice: number): TierPriceRule {
  if (DEFAULT_TIER_PRICE_KEY === 'unit_price') {
    return { min_qty: minQty, unit_price: tierPrice };
  }
  return { min_qty: minQty, price: tierPrice };
}

function parseTierPricingCell(
  raw: string | undefined
): { rules: TierPriceRule[]; error?: string } {
  if (!raw || !raw.trim()) return { rules: [] };
  const trimmed = raw.trim();

  // Mode 1: JSON array (mis. [{"min_qty":10,"price":660000}])
  if (trimmed.startsWith('[')) {
    try {
      const parsed = JSON.parse(trimmed);
      if (!Array.isArray(parsed)) {
        return { rules: [], error: 'tier_pricing JSON harus berupa array.' };
      }
      const rules: TierPriceRule[] = [];
      for (const entry of parsed) {
        if (!entry || typeof entry !== 'object') continue;
        const rec = entry as Record<string, unknown>;
        const minQty = Number(rec.min_qty ?? rec.minQty ?? rec.qty);
        const priceVal = Number(rec.unit_price ?? rec.price);
        if (
          Number.isFinite(minQty) &&
          minQty > 0 &&
          Number.isFinite(priceVal) &&
          priceVal > 0
        ) {
          rules.push(buildTierRule(Math.round(minQty), Math.round(priceVal * 100) / 100));
        }
      }
      rules.sort((a, b) => a.min_qty - b.min_qty);
      return { rules };
    } catch {
      return {
        rules: [],
        error: 'Format JSON pada kolom tier_pricing tidak valid.',
      };
    }
  }

  // Mode 2: Format ringkas Excel (mis. 10:660000|25:645000)
  const segments = trimmed
    .split('|')
    .map((s) => s.trim())
    .filter(Boolean);
  const rules: TierPriceRule[] = [];

  for (const seg of segments) {
    const parts = seg.split(':');
    if (parts.length !== 2) {
      return {
        rules: [],
        error: `Format tier_pricing "${seg}" tidak valid. Gunakan format min_qty:harga (mis. 10:660000|25:645000).`,
      };
    }
    const minQty = parseFlexibleNumber(parts[0]);
    const tierPrice = parseFlexibleNumber(parts[1]);
    if (minQty === null || minQty <= 0 || tierPrice === null || tierPrice <= 0) {
      return {
        rules: [],
        error: `Nilai tier_pricing "${seg}" harus berupa angka positif.`,
      };
    }
    rules.push(buildTierRule(Math.round(minQty), Math.round(tierPrice * 100) / 100));
  }

  rules.sort((a, b) => a.min_qty - b.min_qty);
  return { rules };
}

export function parseDistributorCsv(csvText: string): ParsedCatalogCsvResult {
  const delimiter = detectDelimiter(csvText);
  const matrix = parseCsvMatrix(csvText, delimiter);

  if (matrix.length === 0) {
    return {
      delimiter,
      totalDataRows: 0,
      rows: [],
      errors: [{ lineNumber: 1, message: 'File CSV kosong.' }],
      warnings: [],
    };
  }

  const headerRow = matrix[0];
  const columnMap = new Map<number, keyof NormalizedRawRecord>();

  headerRow.forEach((rawCol, idx) => {
    const key = HEADER_ALIASES[normalizeHeader(rawCol)];
    if (key && !Array.from(columnMap.values()).includes(key)) {
      columnMap.set(idx, key);
    }
  });

  const mappedKeys = new Set(columnMap.values());
  const missingHeaders: string[] = [];
  if (!mappedKeys.has('sku')) missingHeaders.push('sku');
  if (!mappedKeys.has('name')) missingHeaders.push('name');
  if (!mappedKeys.has('base_price')) missingHeaders.push('base_price');

  if (missingHeaders.length > 0) {
    return {
      delimiter,
      totalDataRows: Math.max(0, matrix.length - 1),
      rows: [],
      errors: [
        {
          lineNumber: 1,
          message: `Kolom wajib tidak ditemukan di baris header: ${missingHeaders.join(', ')}. Unduh template CSV untuk contoh format yang benar.`,
        },
      ],
      warnings: [],
    };
  }

  const errors: CsvRowIssue[] = [];
  const warnings: CsvRowIssue[] = [];
  const dedupedBySku = new Map<string, ParsedCatalogCsvRow>();
  let totalDataRows = 0;

  for (let i = 1; i < matrix.length; i += 1) {
    const cells = matrix[i];
    const isCompletelyEmpty = cells.every((c) => c.trim() === '');
    if (isCompletelyEmpty) continue;

    totalDataRows += 1;
    const lineNumber = i + 1;
    const record: NormalizedRawRecord = {};

    columnMap.forEach((fieldKey, colIdx) => {
      record[fieldKey] = (cells[colIdx] ?? '').trim();
    });

    const sku = (record.sku ?? '').trim().toUpperCase();
    const name = (record.name ?? '').trim();

    if (!sku) {
      errors.push({ lineNumber, message: 'SKU tidak boleh kosong.' });
      continue;
    }
    if (sku.length > 80) {
      errors.push({ lineNumber, sku, message: 'SKU melebihi 80 karakter.' });
      continue;
    }
    if (!name) {
      errors.push({ lineNumber, sku, message: 'Nama produk tidak boleh kosong.' });
      continue;
    }

    const basePrice = parseFlexibleNumber(record.base_price);
    if (basePrice === null || basePrice < 0) {
      errors.push({
        lineNumber,
        sku,
        message: `Harga dasar tidak valid: "${record.base_price ?? ''}".`,
      });
      continue;
    }

    let minPrice = parseFlexibleNumber(record.min_price);
    if (minPrice === null) {
      minPrice = basePrice;
    } else if (minPrice < 0) {
      errors.push({
        lineNumber,
        sku,
        message: `Harga minimum tidak boleh negatif: "${record.min_price}".`,
      });
      continue;
    } else if (minPrice > basePrice) {
      warnings.push({
        lineNumber,
        sku,
        message: `Harga minimum (${minPrice}) lebih tinggi dari harga dasar (${basePrice}); otomatis disamakan ke harga dasar.`,
      });
      minPrice = basePrice;
    }

    const parsedStock = parseFlexibleNumber(record.stock_qty);
    if (record.stock_qty && (parsedStock === null || parsedStock < 0)) {
      errors.push({
        lineNumber,
        sku,
        message: `Stok tidak valid: "${record.stock_qty}".`,
      });
      continue;
    }

    const tierRes = parseTierPricingCell(record.tier_pricing);
    if (tierRes.error) {
      errors.push({ lineNumber, sku, message: tierRes.error });
      continue;
    }

    const unit = (record.unit ?? '').trim() || 'pcs';
    const parsedRow: ParsedCatalogCsvRow = {
      lineNumber,
      sku,
      name,
      brand: record.brand?.trim() || null,
      variant: record.variant?.trim() || null,
      unit,
      base_price: Math.round(basePrice * 100) / 100,
      min_price: Math.round(minPrice * 100) / 100,
      stock_qty: parsedStock !== null ? Math.round(parsedStock * 100) / 100 : 0,
      tier_pricing: tierRes.rules,
      is_active: parseBooleanFlag(record.is_active, true),
    };

    if (dedupedBySku.has(sku)) {
      warnings.push({
        lineNumber,
        sku,
        message: `SKU duplikat dalam file CSV; baris ${lineNumber} menggantikan baris sebelumnya.`,
      });
    }
    dedupedBySku.set(sku, parsedRow);
  }

  return {
    delimiter,
    totalDataRows,
    rows: Array.from(dedupedBySku.values()),
    errors,
    warnings,
  };
}
