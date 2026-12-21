import type { SupabaseClient, User } from '@supabase/supabase-js';
import { redirect } from 'next/navigation';
import { io } from 'next/cache';
import { createServerSupabaseClient } from '@/lib/supabase/server';

export type TenantRole = 'owner' | 'admin' | 'approver' | 'operator' | 'viewer';

export interface DashboardTenant {
  id: string;
  name: string;
  slug: string;
  status: string;
  plan_tier: string;
  currency: string;
  approval_amount_threshold: number;
  max_auto_discount_pct: number;
  monthly_token_quota: number;
  monthly_tokens_used: number;
  quota_reset_at: string;
}

export interface DashboardMember {
  tenant_id: string;
  role: TenantRole;
  display_name: string | null;
}

export type DashboardContextResult =
  | {
      status: 'no_tenant';
      user: User;
    }
  | {
      status: 'ready';
      supabase: SupabaseClient;
      user: User;
      member: DashboardMember;
      tenant: DashboardTenant;
      canApprove: boolean;
    };

export async function requireDashboardContext(): Promise<DashboardContextResult> {
  await io();
  const supabase = await createServerSupabaseClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    redirect('/login');
  }

  const { data: memberRow } = await supabase
    .from('tenant_members')
    .select('tenant_id, role, display_name')
    .eq('user_id', user.id)
    .eq('is_active', true)
    .order('created_at', { ascending: true })
    .limit(1)
    .maybeSingle();

  if (!memberRow) {
    return { status: 'no_tenant', user };
  }

  const { data: tenantRow } = await supabase
    .from('tenants')
    .select(
      'id, name, slug, status, plan_tier, currency, approval_amount_threshold, max_auto_discount_pct, monthly_token_quota, monthly_tokens_used, quota_reset_at'
    )
    .eq('id', memberRow.tenant_id)
    .single();

  if (!tenantRow) {
    return { status: 'no_tenant', user };
  }

  const role = memberRow.role as TenantRole;
  const canApprove = role === 'owner' || role === 'admin' || role === 'approver';

  return {
    status: 'ready',
    supabase,
    user,
    member: {
      tenant_id: memberRow.tenant_id as string,
      role,
      display_name: (memberRow.display_name as string | null) ?? null,
    },
    tenant: {
      id: tenantRow.id as string,
      name: tenantRow.name as string,
      slug: tenantRow.slug as string,
      status: tenantRow.status as string,
      plan_tier: tenantRow.plan_tier as string,
      currency: (tenantRow.currency as string) || 'IDR',
      approval_amount_threshold: Number(tenantRow.approval_amount_threshold ?? 0),
      max_auto_discount_pct: Number(tenantRow.max_auto_discount_pct ?? 0),
      monthly_token_quota: Number(tenantRow.monthly_token_quota ?? 0),
      monthly_tokens_used: Number(tenantRow.monthly_tokens_used ?? 0),
      quota_reset_at: tenantRow.quota_reset_at as string,
    },
    canApprove,
  };
}
