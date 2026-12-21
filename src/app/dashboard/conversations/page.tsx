import { Suspense } from 'react';
import { requireDashboardContext } from '@/lib/dashboard/auth';
import { formatNumber } from '@/lib/dashboard/format';
import { NoTenantNotice } from '../_components/NoTenantNotice';
import {
  ConversationsInbox,
  type ConversationView,
  type LinkedQuoteView,
  type MessageView,
} from './_components/ConversationsInbox';

type RawRow = Record<string, unknown>;

function pickString(row: RawRow, keys: string[]): string | null {
  for (const key of keys) {
    const val = row[key];
    if (typeof val === 'string' && val.trim().length > 0) {
      return val;
    }
  }
  return null;
}

function normalizeMessage(row: RawRow): MessageView | null {
  const id = pickString(row, ['id']);
  const conversationId = pickString(row, ['conversation_id']);
  if (!id || !conversationId) return null;

  const rawDir = (pickString(row, ['direction']) ?? 'inbound').toLowerCase();
  const direction: 'inbound' | 'outbound' =
    rawDir === 'outbound' ? 'outbound' : 'inbound';

  return {
    id,
    conversation_id: conversationId,
    direction,
    sender_type:
      pickString(row, ['sender_type']) ??
      (direction === 'outbound' ? 'agent' : 'customer'),
    message_type: pickString(row, ['message_type', 'type']) ?? 'text',
    body: pickString(row, ['body', 'content', 'text']) ?? '',
    media_mime_type: pickString(row, ['media_mime_type']),
    external_message_id: pickString(row, ['external_message_id']),
    created_at: pickString(row, ['created_at', 'sent_at']),
  };
}

async function ConversationsContent() {
  const ctx = await requireDashboardContext();
  if (ctx.status === 'no_tenant') {
    return <NoTenantNotice userId={ctx.user.id} email={ctx.user.email} />;
  }

  const { supabase, tenant } = ctx;

  const [convRes, msgRes, quoteRes] = await Promise.all([
    supabase
      .from('conversations')
      .select('*', { count: 'exact' })
      .eq('tenant_id', tenant.id)
      .order('updated_at', { ascending: false })
      .limit(100),
    supabase
      .from('messages')
      .select('*', { count: 'exact' })
      .eq('tenant_id', tenant.id)
      .order('created_at', { ascending: true })
      .limit(1000),
    supabase
      .from('quotes')
      .select('id, conversation_id, quote_number, status, total_amount')
      .eq('tenant_id', tenant.id)
      .order('created_at', { ascending: false })
      .limit(150),
  ]);

  const rawConversations = (convRes.data ?? []) as RawRow[];
  const rawMessages = (msgRes.data ?? []) as RawRow[];
  const rawQuotes = (quoteRes.data ?? []) as RawRow[];

  const messagesByConv = new Map<string, MessageView[]>();
  for (const raw of rawMessages) {
    const msg = normalizeMessage(raw);
    if (!msg) continue;
    const list = messagesByConv.get(msg.conversation_id) ?? [];
    list.push(msg);
    messagesByConv.set(msg.conversation_id, list);
  }

  const quotesByConv = new Map<string, LinkedQuoteView[]>();
  for (const q of rawQuotes) {
    const convId = pickString(q, ['conversation_id']);
    const id = pickString(q, ['id']);
    const quoteNumber = pickString(q, ['quote_number']);
    if (!convId || !id || !quoteNumber) continue;

    const list = quotesByConv.get(convId) ?? [];
    list.push({
      id,
      quote_number: quoteNumber,
      status: pickString(q, ['status']) ?? 'draft',
      total_amount: Number(q.total_amount ?? 0),
    });
    quotesByConv.set(convId, list);
  }

  const conversations: ConversationView[] = rawConversations
    .map((row) => {
      const id = pickString(row, ['id']);
      if (!id) return null;
      const msgs = messagesByConv.get(id) ?? [];
      const lastMsgTime = msgs[msgs.length - 1]?.created_at ?? null;

      return {
        id,
        customer_name: pickString(row, ['customer_name', 'contact_name']),
        customer_company: pickString(row, ['customer_company']),
        customer_phone: pickString(row, [
          'customer_phone',
          'contact_phone',
          'external_contact_id',
        ]),
        channel: pickString(row, ['channel']) ?? 'whatsapp',
        status: pickString(row, ['status']) ?? 'open',
        last_activity_at:
          lastMsgTime ??
          pickString(row, ['last_message_at', 'updated_at', 'created_at']),
        created_at: pickString(row, ['created_at']),
        messages: msgs,
        quotes: quotesByConv.get(id) ?? [],
      };
    })
    .filter((c): c is ConversationView => c !== null);

  const totalConversations = convRes.count ?? conversations.length;
  const openCount = conversations.filter((c) => c.status === 'open').length;
  const awaitingApprovalCount = conversations.filter(
    (c) => c.status === 'awaiting_approval' || c.status === 'pending_approval'
  ).length;
  const totalMessages = msgRes.count ?? rawMessages.length;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-white">
          Inbox Percakapan WhatsApp
        </h1>
        <p className="mt-1 text-sm text-slate-400">
          Pantau riwayat chat pembeli, klarifikasi SKU, dan balasan otomatis agen AI{' '}
          <span className="text-slate-200">{tenant.name}</span> secara terstruktur.
        </p>
      </div>

      {/* 4 Kartu Ringkasan Inbox */}
      <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-4">
          <div className="text-xs font-medium text-slate-400">
            Total Percakapan
          </div>
          <div className="mt-2 text-2xl font-semibold text-white">
            {formatNumber(totalConversations)}
          </div>
          <p className="mt-1 text-[11px] text-slate-500">
            Tercatat di kanal WhatsApp tenant.
          </p>
        </div>

        <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-4">
          <div className="text-xs font-medium text-slate-400">
            Percakapan Aktif (Open)
          </div>
          <div className="mt-2 text-2xl font-semibold text-emerald-300">
            {formatNumber(openCount)}
          </div>
          <p className="mt-1 text-[11px] text-slate-500">
            Sedang ditangani otomatis oleh agen.
          </p>
        </div>

        <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-4">
          <div className="text-xs font-medium text-slate-400">
            Menunggu Approval
          </div>
          <div className="mt-2 text-2xl font-semibold text-amber-300">
            {formatNumber(awaitingApprovalCount)}
          </div>
          <p className="mt-1 text-[11px] text-slate-500">
            Menunggu keputusan manajemen pada SPH.
          </p>
        </div>

        <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-4">
          <div className="text-xs font-medium text-slate-400">
            Total Pesan Tercatat
          </div>
          <div className="mt-2 text-2xl font-semibold text-white">
            {formatNumber(totalMessages)}
          </div>
          <p className="mt-1 text-[11px] text-slate-500">
            Gabungan pesan masuk pembeli &amp; balasan AI.
          </p>
        </div>
      </section>

      {/* Inbox Dua Panel */}
      <ConversationsInbox
        conversations={conversations}
        currency={tenant.currency}
      />
    </div>
  );
}

export default function ConversationsPage() {
  return (
    <Suspense
      fallback={
        <div className="h-64 animate-pulse rounded-xl bg-slate-900" />
      }
    >
      <ConversationsContent />
    </Suspense>
  );
}
