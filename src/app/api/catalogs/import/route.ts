import { revalidatePath } from 'next/cache';
import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import {
  parseDistributorCsv,
  SAMPLE_DISTRIBUTOR_CSV,
} from '@/lib/catalog/csv-parser';
import { createAdminSupabaseClient } from '@/lib/supabase/admin';
import { createServerSupabaseClient } from '@/lib/supabase/server';

export const maxDuration = 60;

const MAX_CSV_BYTES = 5 * 1024 * 1024; // 5 MB
const MAX_IMPORT_ROWS = 2000;
const IMPORT_ALLOWED_ROLES = new Set(['owner', 'admin', 'operator']);

const jsonBodySchema = z.object({
  csv: z.string().min(1, 'Teks CSV wajib diisi.'),
  catalogId: z.string().uuid().optional().nullable(),
  dryRun: z.boolean().optional(),
});

async function getAuthenticatedCatalogContext() {
  const supabase = await createServerSupabaseClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return { status: 401 as const, error: 'Unauthorized. Silakan login terlebih dahulu.' };
  }

  const { data: member } = await supabase
    .from('tenant_members')
    .select('tenant_id, role')
    .eq('user_id', user.id)
    .eq('is_active', true)
    .order('created_at', { ascending: true })
    .limit(1)
    .maybeSingle();

  if (!member) {
    return { status: 403 as const, error: 'Akun belum terhubung ke tenant aktif.' };
  }

  return {
    status: 200 as const,
    userId: user.id,
    tenantId: member.tenant_id as string,
    role: member.role as string,
  };
}

export async function GET(req: NextRequest) {
  const auth = await getAuthenticatedCatalogContext();
  if (auth.status !== 200) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  if (req.nextUrl.searchParams.get('template') === '1') {
    const bom = '\uFEFF';
    return new NextResponse(bom + SAMPLE_DISTRIBUTOR_CSV, {
      status: 200,
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': 'attachment; filename="quotra-template-pricelist.csv"',
        'Cache-Control': 'no-store',
      },
    });
  }

  const supabase = await createServerSupabaseClient();
  const { data: catalogs, error } = await supabase
    .from('catalogs')
    .select('id, name, is_active, created_at')
    .eq('tenant_id', auth.tenantId)
    .order('created_at', { ascending: true });

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json({ ok: true, catalogs: catalogs ?? [] });
}

export async function POST(req: NextRequest) {
  const auth = await getAuthenticatedCatalogContext();
  if (auth.status !== 200) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  if (!IMPORT_ALLOWED_ROLES.has(auth.role)) {
    return NextResponse.json(
      {
        error:
          'Peran akun Anda tidak memiliki izin impor katalog. Hubungi Owner atau Admin.',
      },
      { status: 403 }
    );
  }

  let csvText = '';
  let requestedCatalogId: string | null = null;
  let dryRun = false;

  const contentType = req.headers.get('content-type') || '';

  if (contentType.includes('multipart/form-data')) {
    const formData = await req.formData();
    const file = formData.get('file');
    const rawCatalogId = formData.get('catalog_id');
    const rawDryRun = formData.get('dry_run');

    if (typeof rawCatalogId === 'string' && rawCatalogId.trim()) {
      const uuidCheck = z.string().uuid().safeParse(rawCatalogId.trim());
      if (!uuidCheck.success) {
        return NextResponse.json(
          { error: 'ID katalog target tidak valid.' },
          { status: 400 }
        );
      }
      requestedCatalogId = uuidCheck.data;
    }

    dryRun = rawDryRun === 'true' || rawDryRun === '1';

    if (!(file instanceof File)) {
      return NextResponse.json(
        { error: 'File CSV wajib diunggah pada field "file".' },
        { status: 400 }
      );
    }

    if (file.size === 0) {
      return NextResponse.json({ error: 'File CSV kosong.' }, { status: 400 });
    }
    if (file.size > MAX_CSV_BYTES) {
      return NextResponse.json(
        { error: 'Ukuran file CSV melebihi batas maksimal 5 MB.' },
        { status: 413 }
      );
    }

    csvText = await file.text();
  } else {
    let bodyRaw: unknown;
    try {
      bodyRaw = await req.json();
    } catch {
      return NextResponse.json(
        { error: 'Format request harus multipart/form-data atau JSON.' },
        { status: 400 }
      );
    }

    const parsedBody = jsonBodySchema.safeParse(bodyRaw);
    if (!parsedBody.success) {
      return NextResponse.json(
        { error: parsedBody.error.issues[0]?.message || 'Payload JSON tidak valid.' },
        { status: 400 }
      );
    }

    if (Buffer.byteLength(parsedBody.data.csv, 'utf8') > MAX_CSV_BYTES) {
      return NextResponse.json(
        { error: 'Ukuran teks CSV melebihi batas maksimal 5 MB.' },
        { status: 413 }
      );
    }

    csvText = parsedBody.data.csv;
    requestedCatalogId = parsedBody.data.catalogId ?? null;
    dryRun = Boolean(parsedBody.data.dryRun);
  }

  const parsedCsv = parseDistributorCsv(csvText);

  if (parsedCsv.totalDataRows > MAX_IMPORT_ROWS) {
    return NextResponse.json(
      {
        error: `Jumlah baris CSV (${parsedCsv.totalDataRows}) melebihi batas ${MAX_IMPORT_ROWS} baris per impor. Pecah file menjadi beberapa bagian.`,
      },
      { status: 400 }
    );
  }

  if (parsedCsv.rows.length === 0) {
    return NextResponse.json(
      {
        ok: false,
        error: 'Tidak ada baris valid yang dapat diimpor.',
        delimiter: parsedCsv.delimiter,
        errors: parsedCsv.errors,
        warnings: parsedCsv.warnings,
      },
      { status: 400 }
    );
  }

  const adminSupabase = createAdminSupabaseClient();

  // Tentukan katalog target milik tenant (atau buat otomatis jika tenant belum punya katalog)
  let targetCatalog: { id: string; name: string } | null = null;

  if (requestedCatalogId) {
    const { data: cat } = await adminSupabase
      .from('catalogs')
      .select('id, name')
      .eq('tenant_id', auth.tenantId)
      .eq('id', requestedCatalogId)
      .maybeSingle();

    if (!cat) {
      return NextResponse.json(
        { error: 'Katalog target tidak ditemukan pada tenant Anda.' },
        { status: 404 }
      );
    }
    targetCatalog = { id: cat.id as string, name: cat.name as string };
  } else {
    const { data: existingCat } = await adminSupabase
      .from('catalogs')
      .select('id, name')
      .eq('tenant_id', auth.tenantId)
      .eq('is_active', true)
      .order('created_at', { ascending: true })
      .limit(1)
      .maybeSingle();

    if (existingCat) {
      targetCatalog = {
        id: existingCat.id as string,
        name: existingCat.name as string,
      };
    } else if (!dryRun) {
      const { data: createdCat, error: createCatErr } = await adminSupabase
        .from('catalogs')
        .insert({
          tenant_id: auth.tenantId,
          name: 'Katalog Utama',
          is_active: true,
        })
        .select('id, name')
        .single();

      if (createCatErr || !createdCat) {
        return NextResponse.json(
          {
            error: `Gagal membuat katalog default: ${createCatErr?.message ?? 'unknown'}`,
          },
          { status: 500 }
        );
      }
      targetCatalog = {
        id: createdCat.id as string,
        name: createdCat.name as string,
      };
    } else {
      targetCatalog = { id: 'auto-create', name: 'Katalog Utama (otomatis dibuat)' };
    }
  }

  // Ambil SKU eksisting di tenant ini untuk memisahkan insert vs update secara aman
  const existingBySku = new Map<string, string>();
  const { data: existingRows, error: existingErr } = await adminSupabase
    .from('catalog_items')
    .select('id, sku')
    .eq('tenant_id', auth.tenantId);

  if (existingErr) {
    return NextResponse.json(
      { error: `Gagal membaca SKU eksisting: ${existingErr.message}` },
      { status: 500 }
    );
  }

  for (const row of existingRows ?? []) {
    if (typeof row.sku === 'string' && typeof row.id === 'string') {
      existingBySku.set(row.sku.trim().toUpperCase(), row.id);
    }
  }

  const toInsertRows = parsedCsv.rows.filter((r) => !existingBySku.has(r.sku));
  const toUpdateRows = parsedCsv.rows.filter((r) => existingBySku.has(r.sku));

  if (dryRun) {
    return NextResponse.json({
      ok: true,
      dry_run: true,
      delimiter: parsedCsv.delimiter,
      catalog: targetCatalog,
      summary: {
        total_rows: parsedCsv.totalDataRows,
        valid_rows: parsedCsv.rows.length,
        to_insert: toInsertRows.length,
        to_update: toUpdateRows.length,
        invalid_rows: parsedCsv.errors.length,
      },
      sample: parsedCsv.rows.slice(0, 12).map((r) => ({
        sku: r.sku,
        name: r.name,
        brand: r.brand,
        unit: r.unit,
        base_price: r.base_price,
        min_price: r.min_price,
        stock_qty: r.stock_qty,
        tier_count: r.tier_pricing.length,
        action: existingBySku.has(r.sku) ? 'update' : 'insert',
      })),
      errors: parsedCsv.errors.slice(0, 50),
      warnings: parsedCsv.warnings.slice(0, 50),
    });
  }

  let insertedCount = 0;
  let updatedCount = 0;
  const writeErrors = [...parsedCsv.errors];

  // 1. Batch insert SKU baru (chunk 100 baris)
  for (let i = 0; i < toInsertRows.length; i += 100) {
    const chunk = toInsertRows.slice(i, i + 100);
    const payload = chunk.map((r) => ({
      tenant_id: auth.tenantId,
      catalog_id: targetCatalog!.id,
      sku: r.sku,
      name: r.name,
      brand: r.brand,
      variant: r.variant,
      unit: r.unit,
      base_price: r.base_price,
      min_price: r.min_price,
      tier_pricing: r.tier_pricing,
      stock_qty: r.stock_qty,
      is_active: r.is_active,
    }));

    const { error: insErr } = await adminSupabase
      .from('catalog_items')
      .insert(payload);

    if (insErr) {
      // Fallback per baris agar baris valid lain tetap masuk
      for (const item of chunk) {
        const { error: singleErr } = await adminSupabase
          .from('catalog_items')
          .insert({
            tenant_id: auth.tenantId,
            catalog_id: targetCatalog!.id,
            sku: item.sku,
            name: item.name,
            brand: item.brand,
            variant: item.variant,
            unit: item.unit,
            base_price: item.base_price,
            min_price: item.min_price,
            tier_pricing: item.tier_pricing,
            stock_qty: item.stock_qty,
            is_active: item.is_active,
          });
        if (singleErr) {
          writeErrors.push({
            lineNumber: item.lineNumber,
            sku: item.sku,
            message: `Gagal insert DB: ${singleErr.message}`,
          });
        } else {
          insertedCount += 1;
        }
      }
    } else {
      insertedCount += chunk.length;
    }
  }

  // 2. Update SKU eksisting (batch paralel 20 item per gelombang)
  for (let i = 0; i < toUpdateRows.length; i += 20) {
    const batch = toUpdateRows.slice(i, i + 20);
    const results = await Promise.all(
      batch.map(async (item) => {
        const existingId = existingBySku.get(item.sku)!;
        const { error: updErr } = await adminSupabase
          .from('catalog_items')
          .update({
            catalog_id: targetCatalog!.id,
            name: item.name,
            brand: item.brand,
            variant: item.variant,
            unit: item.unit,
            base_price: item.base_price,
            min_price: item.min_price,
            tier_pricing: item.tier_pricing,
            stock_qty: item.stock_qty,
            is_active: item.is_active,
          })
          .eq('tenant_id', auth.tenantId)
          .eq('id', existingId);

        return { item, updErr };
      })
    );

    for (const { item, updErr } of results) {
      if (updErr) {
        writeErrors.push({
          lineNumber: item.lineNumber,
          sku: item.sku,
          message: `Gagal update DB: ${updErr.message}`,
        });
      } else {
        updatedCount += 1;
      }
    }
  }

  revalidatePath('/dashboard/catalogs');
  revalidatePath('/dashboard');

  return NextResponse.json({
    ok: true,
    dry_run: false,
    delimiter: parsedCsv.delimiter,
    catalog: targetCatalog,
    summary: {
      total_rows: parsedCsv.totalDataRows,
      valid_rows: parsedCsv.rows.length,
      inserted: insertedCount,
      updated: updatedCount,
      failed: writeErrors.length,
    },
    errors: writeErrors.slice(0, 50),
    warnings: parsedCsv.warnings.slice(0, 50),
  });
}
