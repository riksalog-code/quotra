import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import {
  generateAndUploadQuotePdf,
  QUOTE_PDF_BUCKET,
} from '@/lib/pdf/quote-pdf';
import { createAdminSupabaseClient } from '@/lib/supabase/admin';
import { createServerSupabaseClient } from '@/lib/supabase/server';

export const maxDuration = 60;

const uuidSchema = z.string().uuid();

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  if (!uuidSchema.safeParse(id).success) {
    return NextResponse.json({ error: 'ID SPH tidak valid.' }, { status: 400 });
  }

  const supabase = await createServerSupabaseClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  // Verifikasi akses tenant lewat RLS pada tabel quotes
  const { data: quote, error: quoteErr } = await supabase
    .from('quotes')
    .select('id, tenant_id, quote_number, status, metadata')
    .eq('id', id)
    .maybeSingle();

  if (quoteErr) {
    return NextResponse.json({ error: quoteErr.message }, { status: 500 });
  }
  if (!quote) {
    return NextResponse.json(
      { error: 'SPH tidak ditemukan atau akses ditolak.' },
      { status: 404 }
    );
  }

  const regenerate = req.nextUrl.searchParams.get('regenerate') === '1';
  const inline = req.nextUrl.searchParams.get('inline') === '1';
  const meta = (quote.metadata as Record<string, unknown> | null) ?? {};
  const existingPath =
    typeof meta.pdf_storage_path === 'string' ? meta.pdf_storage_path : null;

  const adminSupabase = createAdminSupabaseClient();
  let pdfBytes: Uint8Array | null = null;

  if (existingPath && !regenerate) {
    const { data: downloaded } = await adminSupabase.storage
      .from(QUOTE_PDF_BUCKET)
      .download(existingPath);

    if (downloaded) {
      pdfBytes = new Uint8Array(await downloaded.arrayBuffer());
    }
  }

  if (!pdfBytes) {
    try {
      const generated = await generateAndUploadQuotePdf({
        adminSupabase,
        tenantId: quote.tenant_id as string,
        quoteId: quote.id as string,
        approvedByLabel:
          quote.status === 'approved' || quote.status === 'sent'
            ? user.email ?? 'Approver Internal'
            : null,
      });
      pdfBytes = generated.pdfBytes;
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Gagal membuat PDF.';
      return NextResponse.json({ error: message }, { status: 500 });
    }
  }

  const safeFilename = `${String(quote.quote_number).replace(/[^A-Za-z0-9_-]/g, '_')}.pdf`;

  return new NextResponse(new Uint8Array(pdfBytes), {
    status: 200,
    headers: {
      'Content-Type': 'application/pdf',
      'Content-Disposition': `${inline ? 'inline' : 'attachment'}; filename="${safeFilename}"`,
      'Cache-Control': 'no-store',
    },
  });
}
