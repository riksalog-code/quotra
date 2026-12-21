'use server';

import type { SupabaseClient } from '@supabase/supabase-js';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { createAdminSupabaseClient } from '@/lib/supabase/admin';
import { createServerSupabaseClient } from '@/lib/supabase/server';

const assignableRoleSchema = z.enum(['admin', 'approver', 'operator', 'viewer']);

const addTeamMemberSchema = z.object({
  displayName: z.string().trim().min(2, 'Nama minimal 2 karakter.').max(100),
  email: z.string().trim().email('Format email tidak valid.').toLowerCase(),
  phone: z.string().trim().max(30).optional(),
  role: assignableRoleSchema,
  temporaryPassword: z
    .string()
    .min(8, 'Kata sandi sementara minimal 8 karakter.')
    .max(72),
});

const updateTeamMemberSchema = z.object({
  targetUserId: z.string().uuid('User ID tidak valid.'),
  role: assignableRoleSchema,
  isActive: z.boolean(),
});

const updateTenantPolicySchema = z.object({
  approvalAmountThreshold: z
    .number({ message: 'Ambang approval harus berupa angka.' })
    .finite('Ambang approval tidak valid.')
    .min(0, 'Ambang approval tidak boleh negatif.')
    .max(1_000_000_000_000, 'Nominal ambang approval terlalu besar.'),
  maxAutoDiscountPct: z
    .number({ message: 'Diskon maksimal harus berupa angka.' })
    .finite('Diskon maksimal tidak valid.')
    .min(0, 'Diskon maksimal minimal 0%.')
    .max(100, 'Diskon maksimal tidak boleh lebih dari 100%.'),
});

export interface TeamActionResult {
  ok: boolean;
  message: string;
}

export interface PolicyActionResult {
  ok: boolean;
  message: string;
  approvalAmountThreshold?: number;
  maxAutoDiscountPct?: number;
}

function normalizePhone(raw: string | undefined): string | null {
  if (!raw) return null;
  const cleaned = raw.replace(/[^\d+]/g, '').trim();
  return cleaned.length > 0 ? cleaned : null;
}

async function getCallerManagerContext() {
  const supabase = await createServerSupabaseClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return { error: 'Sesi login tidak ditemukan. Silakan masuk ulang.' as const };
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
    return { error: 'Akun Anda belum terhubung ke tenant aktif.' as const };
  }

  const role = member.role as string;
  if (role !== 'owner' && role !== 'admin') {
    return {
      error: 'Hanya Owner atau Admin yang dapat mengelola pengaturan ini.' as const,
    };
  }

  return {
    supabase,
    userId: user.id,
    tenantId: member.tenant_id as string,
    callerRole: role as 'owner' | 'admin',
  };
}

async function findAuthUserByEmail(
  adminSupabase: SupabaseClient,
  email: string
): Promise<{ id: string; email: string } | null> {
  const target = email.toLowerCase();
  for (let page = 1; page <= 10; page += 1) {
    const { data, error } = await adminSupabase.auth.admin.listUsers({
      page,
      perPage: 200,
    });
    if (error || !data?.users?.length) break;

    const found = data.users.find(
      (u) => (u.email || '').toLowerCase() === target
    );
    if (found) {
      return { id: found.id, email: found.email || target };
    }
    if (data.users.length < 200) break;
  }
  return null;
}

export async function updateTenantPolicyAction(
  input: z.infer<typeof updateTenantPolicySchema>
): Promise<PolicyActionResult> {
  const parsed = updateTenantPolicySchema.safeParse(input);
  if (!parsed.success) {
    const firstIssue = parsed.error.issues[0]?.message;
    return { ok: false, message: firstIssue || 'Nilai kebijakan tidak valid.' };
  }

  const caller = await getCallerManagerContext();
  if ('error' in caller) {
    return { ok: false, message: caller.error ?? 'Akses ditolak.' };
  }

  if (caller.callerRole !== 'owner') {
    return {
      ok: false,
      message: 'Hanya Owner yang dapat mengubah ambang approval dan diskon maksimal.',
    };
  }

  const normalizedThreshold =
    Math.round(parsed.data.approvalAmountThreshold * 100) / 100;
  const normalizedDiscount =
    Math.round(parsed.data.maxAutoDiscountPct * 100) / 100;

  // Update lewat klien SSR agar kebijakan RLS & trigger proteksi billing tetap ditegakkan
  const { data: updated, error: updateErr } = await caller.supabase
    .from('tenants')
    .update({
      approval_amount_threshold: normalizedThreshold,
      max_auto_discount_pct: normalizedDiscount,
    })
    .eq('id', caller.tenantId)
    .select('approval_amount_threshold, max_auto_discount_pct')
    .maybeSingle();

  if (updateErr) {
    return {
      ok: false,
      message: `Gagal menyimpan kebijakan: ${updateErr.message}`,
    };
  }

  if (!updated) {
    return {
      ok: false,
      message:
        'Pembaruan ditolak oleh kebijakan RLS atau tenant tidak ditemukan.',
    };
  }

  revalidatePath('/dashboard');
  revalidatePath('/dashboard/settings');
  revalidatePath('/dashboard/approvals');

  return {
    ok: true,
    message:
      'Kebijakan penawaran diperbarui. Aturan baru langsung aktif untuk RFQ berikutnya.',
    approvalAmountThreshold: Number(updated.approval_amount_threshold),
    maxAutoDiscountPct: Number(updated.max_auto_discount_pct),
  };
}

export async function addTeamMemberAction(
  input: z.infer<typeof addTeamMemberSchema>
): Promise<TeamActionResult> {
  const parsed = addTeamMemberSchema.safeParse(input);
  if (!parsed.success) {
    const firstIssue = parsed.error.issues[0]?.message;
    return { ok: false, message: firstIssue || 'Data anggota tidak valid.' };
  }

  const caller = await getCallerManagerContext();
  if ('error' in caller) {
    return { ok: false, message: caller.error ?? 'Akses ditolak.' };
  }

  const { displayName, email, phone, role, temporaryPassword } = parsed.data;

  if (role === 'admin' && caller.callerRole !== 'owner') {
    return {
      ok: false,
      message: 'Hanya Owner yang dapat menambahkan anggota dengan peran Admin.',
    };
  }

  const adminSupabase = createAdminSupabaseClient();

  let targetUserId: string | null = null;
  let linkedExistingAuth = false;

  const { data: created, error: createErr } =
    await adminSupabase.auth.admin.createUser({
      email,
      password: temporaryPassword,
      email_confirm: true,
      user_metadata: { display_name: displayName },
    });

  if (created?.user) {
    targetUserId = created.user.id;
  } else {
    const existingAuth = await findAuthUserByEmail(adminSupabase, email);
    if (!existingAuth) {
      return {
        ok: false,
        message: `Gagal membuat akun Auth: ${createErr?.message ?? 'unknown error'}`,
      };
    }
    targetUserId = existingAuth.id;
    linkedExistingAuth = true;
  }

  const { data: existingMember } = await adminSupabase
    .from('tenant_members')
    .select('user_id, role, is_active')
    .eq('tenant_id', caller.tenantId)
    .eq('user_id', targetUserId)
    .maybeSingle();

  if (existingMember?.is_active) {
    return {
      ok: false,
      message: `Email ${email} sudah terdaftar aktif di tim dengan peran "${existingMember.role}".`,
    };
  }

  if (existingMember?.role === 'owner') {
    return {
      ok: false,
      message: 'Akun Owner tidak dapat ditimpa melalui form penambahan anggota.',
    };
  }

  const { error: upsertErr } = await adminSupabase
    .from('tenant_members')
    .upsert(
      {
        tenant_id: caller.tenantId,
        user_id: targetUserId,
        role,
        display_name: displayName,
        phone: normalizePhone(phone),
        is_active: true,
      },
      { onConflict: 'tenant_id,user_id' }
    );

  if (upsertErr) {
    return {
      ok: false,
      message: `Gagal menyimpan keanggotaan tim: ${upsertErr.message}`,
    };
  }

  revalidatePath('/dashboard/settings');

  return {
    ok: true,
    message: linkedExistingAuth
      ? `${displayName} (${email}) ditambahkan sebagai ${role}. Akun Auth sudah ada sebelumnya sehingga kata sandi lama tetap dipertahankan.`
      : `${displayName} (${email}) berhasil dibuat sebagai ${role} dan langsung dapat login di /login.`,
  };
}

export async function updateTeamMemberAction(
  input: z.infer<typeof updateTeamMemberSchema>
): Promise<TeamActionResult> {
  const parsed = updateTeamMemberSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, message: 'Parameter pembaruan anggota tidak valid.' };
  }

  const caller = await getCallerManagerContext();
  if ('error' in caller) {
    return { ok: false, message: caller.error ?? 'Akses ditolak.' };
  }

  const { targetUserId, role, isActive } = parsed.data;

  if (targetUserId === caller.userId) {
    return {
      ok: false,
      message: 'Anda tidak dapat mengubah peran atau menonaktifkan akun sendiri.',
    };
  }

  if (role === 'admin' && caller.callerRole !== 'owner') {
    return {
      ok: false,
      message: 'Hanya Owner yang dapat menetapkan peran Admin.',
    };
  }

  const adminSupabase = createAdminSupabaseClient();

  const { data: targetMember, error: fetchErr } = await adminSupabase
    .from('tenant_members')
    .select('user_id, role, display_name')
    .eq('tenant_id', caller.tenantId)
    .eq('user_id', targetUserId)
    .maybeSingle();

  if (fetchErr || !targetMember) {
    return { ok: false, message: 'Anggota tim tidak ditemukan di tenant ini.' };
  }

  if (targetMember.role === 'owner') {
    return {
      ok: false,
      message: 'Peran dan status Owner utama tidak dapat diubah dari halaman ini.',
    };
  }

  if (targetMember.role === 'admin' && caller.callerRole !== 'owner') {
    return {
      ok: false,
      message: 'Hanya Owner yang dapat mengubah status atau peran Admin lain.',
    };
  }

  const { error: updateErr } = await adminSupabase
    .from('tenant_members')
    .update({ role, is_active: isActive })
    .eq('tenant_id', caller.tenantId)
    .eq('user_id', targetUserId);

  if (updateErr) {
    return {
      ok: false,
      message: `Gagal memperbarui anggota: ${updateErr.message}`,
    };
  }

  revalidatePath('/dashboard/settings');

  const label = targetMember.display_name || 'Anggota';
  return {
    ok: true,
    message: isActive
      ? `${label} diperbarui menjadi peran ${role} (aktif).`
      : `${label} telah dinonaktifkan dari akses Control Plane.`,
  };
}
