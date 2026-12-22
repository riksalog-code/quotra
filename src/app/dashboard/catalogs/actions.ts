'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { createAdminSupabaseClient } from '@/lib/supabase/admin';
import { createServerSupabaseClient } from '@/lib/supabase/server';

const toggleSchema = z.object({
  itemId: z.string().uuid(),
  isActive: z.boolean(),
});

const MANAGE_CATALOG_ROLES = new Set(['owner', 'admin', 'operator']);

export async function toggleCatalogItemActiveAction(
  input: z.infer<typeof toggleSchema>
): Promise<{ ok: boolean; message: string }> {
  const parsed = toggleSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, message: 'ID produk tidak valid.' };
  }

  const supabase = await createServerSupabaseClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return { ok: false, message: 'Sesi login tidak ditemukan.' };
  }

  const { data: member } = await supabase
    .from('tenant_members')
    .select('tenant_id, role')
    .eq('user_id', user.id)
    .eq('is_active', true)
    .order('created_at', { ascending: true })
    .limit(1)
    .maybeSingle();

  if (!member || !MANAGE_CATALOG_ROLES.has(member.role as string)) {
    return {
      ok: false,
      message: 'Peran akun Anda tidak memiliki izin mengubah status SKU.',
    };
  }

  const adminSupabase = createAdminSupabaseClient();
  const { data: updated, error } = await adminSupabase
    .from('catalog_items')
    .update({ is_active: parsed.data.isActive })
    .eq('tenant_id', member.tenant_id as string)
    .eq('id', parsed.data.itemId)
    .select('sku, is_active')
    .maybeSingle();

  if (error || !updated) {
    return {
      ok: false,
      message: error?.message || 'SKU tidak ditemukan di tenant ini.',
    };
  }

  revalidatePath('/dashboard/catalogs');

  return {
    ok: true,
    message: updated.is_active
      ? `SKU ${updated.sku} diaktifkan kembali.`
      : `SKU ${updated.sku} dinonaktifkan dari pencocokan agen AI.`,
  };
}
