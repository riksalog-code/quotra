import { describe, expect, it } from 'vitest';
import {
  parseDistributorCsv,
  parseFlexibleNumber,
  SAMPLE_DISTRIBUTOR_CSV,
} from '../csv-parser';

describe('parseFlexibleNumber', () => {
  it('mem-parsing format angka Indonesia, US, dan awalan Rupiah', () => {
    expect(parseFlexibleNumber('Rp 1.450.000')).toBe(1450000);
    expect(parseFlexibleNumber('685.000,50')).toBe(685000.5);
    expect(parseFlexibleNumber('1,450,000.25')).toBe(1450000.25);
    expect(parseFlexibleNumber('')).toBeNull();
    expect(parseFlexibleNumber('abc')).toBeNull();
  });
});

describe('parseDistributorCsv', () => {
  it('mem-parsing SAMPLE_DISTRIBUTOR_CSV berpemisah titik koma dan tier pricing', () => {
    const result = parseDistributorCsv(`\uFEFF${SAMPLE_DISTRIBUTOR_CSV}`);

    expect(result.delimiter).toBe(';');
    expect(result.errors).toHaveLength(0);
    expect(result.rows).toHaveLength(5);

    const cable = result.rows.find((r) => r.sku === 'KBL-NYM-3X25-SUP');
    expect(cable).toBeDefined();
    expect(cable?.base_price).toBe(685000);
    expect(cable?.min_price).toBe(640000);
    expect(cable?.stock_qty).toBe(85);
    expect(cable?.tier_pricing).toHaveLength(2);
    expect(cable?.tier_pricing[0]?.min_qty).toBe(10);
  });

  it('mendukung alias header bahasa Indonesia dan deduplikasi SKU', () => {
    const csv = [
      'kode_sku,nama_barang,merek,satuan,harga_dasar,harga_min,stok,harga_tier',
      'mcb-16a,MCB 16A Lama,Chint,pcs,40000,35000,10,20:38000',
      'MCB-16A,MCB 16A Baru,Schneider,pcs,"Rp 68.000","61.000",240,"100:62000|20:65000"',
    ].join('\n');

    const result = parseDistributorCsv(csv);

    expect(result.delimiter).toBe(',');
    expect(result.errors).toHaveLength(0);
    expect(result.rows).toHaveLength(1);
    expect(result.rows[0]?.sku).toBe('MCB-16A');
    expect(result.rows[0]?.brand).toBe('Schneider');
    expect(result.rows[0]?.base_price).toBe(68000);
    expect(result.rows[0]?.tier_pricing.map((t) => t.min_qty)).toEqual([20, 100]);
    expect(result.warnings.some((w) => w.message.includes('duplikat'))).toBe(true);
  });

  it('mendukung JSON array pada kolom tier_pricing dan menormalkan min_price > base_price', () => {
    const csv = [
      'sku,name,base_price,min_price,tier_pricing',
      'SKU-JSON,Kabel NYY,500000,600000,"[{""min_qty"":50,""price"":450000},{""min_qty"":10,""price"":480000}]"',
    ].join('\n');

    const result = parseDistributorCsv(csv);

    expect(result.errors).toHaveLength(0);
    expect(result.rows[0]?.min_price).toBe(500000);
    expect(result.warnings.some((w) => w.message.includes('harga dasar'))).toBe(true);
    expect(result.rows[0]?.tier_pricing.map((t) => t.min_qty)).toEqual([10, 50]);
  });

  it('melaporkan error saat header wajib hilang atau baris tidak valid', () => {
    const missingHeader = parseDistributorCsv('sku,name\nABC,Produk Tanpa Harga');
    expect(missingHeader.rows).toHaveLength(0);
    expect(missingHeader.errors[0]?.lineNumber).toBe(1);

    const badRow = parseDistributorCsv([
      'sku,name,base_price,tier_pricing',
      ',Produk Kosong,10000,',
      'ERR-TIER,Produk Tier Rusak,10000,rusak_format',
    ].join('\n'));
    expect(badRow.rows).toHaveLength(0);
    expect(badRow.errors).toHaveLength(2);
  });
});
