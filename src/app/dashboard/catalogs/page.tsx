import { Suspense } from 'react';
import { requireDashboardContext } from '@/lib/dashboard/auth';
import { formatNumber } from '@/lib/dashboard/format';
import { NoTenantNotice } from '../_components/NoTenantNotice';
import {
  CatalogImportPanel,
  type CatalogOption,
} from './_components/CatalogImportPanel';
import {
  CatalogTable,
  type CatalogItemView,
} from './_components/CatalogTable';

interface RawCatalogItem {
  id: string;
  catalog_id: string;
  sku: string;
  name: string;
  brand: string | null;
  variant: string | null;
  unit: string;
  base_price: number;
  min_price: number;
  stock_qty: number;
  tier_pricing: unknown;
  is_active: boolean;
}

async function CatalogsContent() {
  const ctx = await requireDashboardContext();
  if (ctx.status === 'no_tenant') {
    return <NoTenantNotice userId={ctx.user.id} email={ctx.user.email} />;
  }

  const { supabase, tenant, member } = ctx;
  const canManageCatalog =
    member.role === 'owner' ||
    member.role === 'admin' ||
    member.role === 'operator';

  const [catalogsRes, itemsRes] = await Promise.all([
    supabase
      .from('catalogs')
      .select('id, name, is_active')
      .eq('tenant_id', tenant.id)
      .order('created_at', { ascending: true }),
    supabase
      .from('catalog_items')
      .select(
        'id, catalog_id, sku, name, brand, variant, unit, base_price, min_price, stock_qty, tier_pricing, is_active'
      )
      .eq('tenant_id', tenant.id)
      .order('sku', { ascending: true })
      .limit(1000),
  ]);

  const catalogs = (catalogsRes.data ?? []) as CatalogOption[];
  const catalogNameById = new Map(catalogs.map((c) => [c.id, c.name]));

  const items: CatalogItemView[] = ((itemsRes.data ?? []) as RawCatalogItem[]).map(
    (row) => ({
      id: row.id,
      catalog_name: catalogNameById.get(row.catalog_id) ?? 'Katalog',
      sku: row.sku,
      name: row.name,
      brand: row.brand,
      variant: row.variant,
      unit: row.unit,
      base_price: Number(row.base_price ?? 0),
      min_price: Number(row.min_price ?? 0),
      stock_qty: Number(row.stock_qty ?? 0),
      tier_pricing: Array.isArray(row.tier_pricing)
        ? (row.tier_pricing as CatalogItemView['tier_pricing'])
        : [],
      is_active: Boolean(row.is_active),
    })
  );

  const activeCount = items.filter((i) => i.is_active).length;
  const inactiveCount = items.length - activeCount;
  const lowStockCount = items.filter(
    (i) => i.is_active && i.stock_qty <= 10
  ).length;
  const withTierCount = items.filter(
    (i) => i.is_active && i.tier_pricing.length > 0
  ).length;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-white">
          Katalog Produk &amp; Pricelist SKU
        </h1>
        <p className="mt-1 text-sm text-slate-400">
          Sumber kebenaran harga bagi agen AI <span className="text-slate-200">{tenant.name}</span>. Seluruh SKU aktif langsung terbaca oleh tool <code>match_catalog</code> dan <code>calculate_quote</code>.
        </p>
      </div>

      {/* 4 Kartu Ringkasan Katalog */}
      <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-4">
          <div className="text-xs font-medium text-slate-400">SKU Aktif</div>
          <div className="mt-2 text-2xl font-semibold text-emerald-300">
            {formatNumber(activeCount)}
          </div>
          <p className="mt-1 text-[11px] text-slate-500">
            Siap ditawarkan otomatis via WhatsApp.
          </p>
        </div>

        <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-4">
          <div className="text-xs font-medium text-slate-400">
            SKU Harga Grosir / Tier
          </div>
          <div className="mt-2 text-2xl font-semibold text-white">
            {formatNumber(withTierCount)}
          </div>
          <p className="mt-1 text-[11px] text-slate-500">
            Memiliki aturan potongan harga per kuantitas.
          </p>
        </div>

        <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-4">
          <div className="text-xs font-medium text-slate-400">
            Stok Menipis (&le; 10)
          </div>
          <div className="mt-2 text-2xl font-semibold text-amber-300">
            {formatNumber(lowStockCount)}
          </div>
          <p className="mt-1 text-[11px] text-slate-500">
            Perlu pengecekan ulang gudang.
          </p>
        </div>

        <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-4">
          <div className="text-xs font-medium text-slate-400">
            SKU Nonaktif
          </div>
          <div className="mt-2 text-2xl font-semibold text-slate-300">
            {formatNumber(inactiveCount)}
          </div>
          <p className="mt-1 text-[11px] text-slate-500">
            Tidak muncul pada pencarian agen AI.
          </p>
        </div>
      </section>

      {/* Panel Impor CSV */}
      <CatalogImportPanel
        catalogs={catalogs}
        currency={tenant.currency}
        canImport={canManageCatalog}
      />

      {/* Tabel Daftar SKU */}
      <CatalogTable
        items={items}
        currency={tenant.currency}
        canManage={canManageCatalog}
      />
    </div>
  );
}

export default function CatalogsPage() {
  return (
    <Suspense
      fallback={
        <div className="h-64 animate-pulse rounded-xl bg-slate-900" />
      }
    >
      <CatalogsContent />
    </Suspense>
  );
}
