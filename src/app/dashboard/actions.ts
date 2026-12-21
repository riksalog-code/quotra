'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { z } from 'zod';
import { generateAndUploadQuotePdf } from '@/lib/pdf/quote-pdf';
import { createAdminSupabaseClient } from '@/lib/supabase/admin';
import { createServerSupabaseClient } from '@/lib/supabase/server';

const decideApprovalSchema = z.object({
  approvalId: z.string().uuid(),
  decision: z.enum(['approved', 'rejected']),
  decisionNote: z.string().max(500).optional(),
});

export interface DecideApprovalResult {
  ok: boolean;
  message: string;
}

export async function decideApprovalAction(
  input: z.infer<typeof decideApprovalSchema>
): Promise<DecideApprovalResult> {
  const parsed = decideApprovalSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, message: 'Parameter persetujuan tidak valid.' };
  }

  const supabase = await createServerSupabaseClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return { ok: false, message: 'Sesi login tidak ditemukan. Silakan masuk ulang.' };
  }

  const { approvalId, decision, decisionNote } = parsed.data;
  const trimmedNote = decisionNote?.trim() || null;

  const { data: updated, error: updateErr } = await supabase
    .from('pending_approvals')
    .update({
      status: decision,
      decision_note: trimmedNote,
    })
    .eq('id', approvalId)
    .eq('status', 'pending')
    .select('id, tenant_id, quote_id, conversation_id, approval_code, status')
    .maybeSingle();

  if (updateErr) {
    return {
      ok: false,
      message: `Gagal memperbarui approval: ${updateErr.message}`,
    };
  }

  if (!updated) {
    return {
      ok: false,
      message:
        'Tiket sudah diproses sebelumnya atau peran akun Anda tidak memiliki izin approval.',
    };
  }

  const adminSupabase = createAdminSupabaseClient();
  let pdfNote = '';

  if (updated.quote_id) {
    await adminSupabase
      .from('quotes')
      .update({ status: decision === 'approved' ? 'approved' : 'rejected' })
      .eq('id', updated.quote_id)
      .eq('tenant_id', updated.tenant_id);

    if (decision === 'approved') {
      try {
        const { data: memberRow } = await adminSupabase
          .from('tenant_members')
          .select('display_name')
          .eq('tenant_id', updated.tenant_id)
          .eq('user_id', user.id)
          .maybeSingle();

        const pdf = await generateAndUploadQuotePdf({
          adminSupabase,
          tenantId: updated.tenant_id,
          quoteId: updated.quote_id,
          approvedByLabel: memberRow?.display_name || user.email || 'Approver Internal',
        });
        pdfNote = ` PDF ${pdf.quoteNumber}.pdf tersimpan di quote-pdfs.`;
      } catch (err) {
        const reason = err instanceof Error ? err.message : String(err);
        pdfNote = ` (SPH disetujui, tetapi unggah PDF gagal: ${reason})`;
      }
    }
  }

  if (updated.conversation_id) {
    await adminSupabase
      .from('conversations')
      .update({ status: 'open' })
      .eq('id', updated.conversation_id)
      .eq('tenant_id', updated.tenant_id);
  }

  revalidatePath('/dashboard');
  revalidatePath('/dashboard/approvals');
  revalidatePath('/dashboard/quotes');

  return {
    ok: true,
    message:
      decision === 'approved'
        ? `Tiket ${updated.approval_code} disetujui.${pdfNote}`
        : `Tiket ${updated.approval_code} ditolak.`,
  };
}

export async function signOutAction() {
  const supabase = await createServerSupabaseClient();
  await supabase.auth.signOut();
  redirect('/login');
}
