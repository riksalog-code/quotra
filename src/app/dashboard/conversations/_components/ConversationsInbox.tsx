'use client';

import { useMemo, useState } from 'react';
import {
  formatCurrency,
  formatDateTimeWib,
  formatNumber,
} from '@/lib/dashboard/format';
import { StatusBadge } from '../../_components/StatusBadge';

export interface MessageView {
  id: string;
  conversation_id: string;
  direction: 'inbound' | 'outbound';
  sender_type: string;
  message_type: string;
  body: string;
  media_mime_type: string | null;
  external_message_id: string | null;
  created_at: string | null;
}

export interface LinkedQuoteView {
  id: string;
  quote_number: string;
  status: string;
  total_amount: number;
}

export interface ConversationView {
  id: string;
  customer_name: string | null;
  customer_company: string | null;
  customer_phone: string | null;
  channel: string;
  status: string;
  last_activity_at: string | null;
  created_at: string | null;
  messages: MessageView[];
  quotes: LinkedQuoteView[];
}

interface Props {
  conversations: ConversationView[];
  currency: string;
}

function getDisplayName(conv: ConversationView): string {
  return (
    conv.customer_company ||
    conv.customer_name ||
    conv.customer_phone ||
    'Pelanggan WhatsApp'
  );
}

function getSenderLabel(msg: MessageView): string {
  if (msg.direction === 'inbound') return 'Pembeli';
  if (msg.sender_type === 'human' || msg.sender_type === 'operator') {
    return 'Tim Internal';
  }
  if (msg.sender_type === 'system') return 'Sistem';
  return 'Quotra AI';
}

export function ConversationsInbox({ conversations, currency }: Props) {
  const [query, setQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [selectedId, setSelectedId] = useState<string>(
    conversations[0]?.id ?? ''
  );

  const availableStatuses = useMemo(() => {
    const set = new Set<string>();
    for (const c of conversations) {
      if (c.status) set.add(c.status);
    }
    return Array.from(set).sort();
  }, [conversations]);

  const filteredConversations = useMemo(() => {
    const q = query.trim().toLowerCase();
    return conversations.filter((conv) => {
      if (statusFilter !== 'ALL' && conv.status !== statusFilter) return false;
      if (!q) return true;

      const lastBody = conv.messages[conv.messages.length - 1]?.body ?? '';
      const allBodies = conv.messages.map((m) => m.body).join(' ');
      const haystack = [
        conv.id,
        conv.customer_name ?? '',
        conv.customer_company ?? '',
        conv.customer_phone ?? '',
        lastBody,
        allBodies,
      ]
        .join(' ')
        .toLowerCase();

      return haystack.includes(q);
    });
  }, [conversations, query, statusFilter]);

  const activeConversation = useMemo(() => {
    return (
      filteredConversations.find((c) => c.id === selectedId) ??
      filteredConversations[0] ??
      null
    );
  }, [filteredConversations, selectedId]);

  return (
    <section className="grid gap-4 lg:grid-cols-12">
      {/* Panel Kiri: Daftar Percakapan */}
      <div className="flex flex-col rounded-xl border border-slate-800 bg-slate-900/60 lg:col-span-4">
        <div className="space-y-2.5 border-b border-slate-800 p-3.5">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-white">
              Percakapan ({filteredConversations.length})
            </h2>
            <select
              aria-label="Filter status percakapan"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="rounded-lg border border-slate-700 bg-slate-950 px-2 py-1 text-[11px] text-slate-200 focus:border-emerald-500 focus:outline-none"
            >
              <option value="ALL">Semua Status</option>
              {availableStatuses.map((st) => (
                <option key={st} value={st}>
                  {st}
                </option>
              ))}
            </select>
          </div>

          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Cari nama, no. WA, atau isi pesan..."
            className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs text-white placeholder-slate-500 focus:border-emerald-500 focus:outline-none"
          />
        </div>

        <div className="max-h-[620px] divide-y divide-slate-800/80 overflow-y-auto">
          {filteredConversations.length === 0 ? (
            <div className="p-6 text-center text-xs text-slate-400">
              Tidak ada percakapan yang cocok dengan filter saat ini.
            </div>
          ) : (
            filteredConversations.map((conv) => {
              const isSelected = activeConversation?.id === conv.id;
              const lastMsg = conv.messages[conv.messages.length - 1];

              return (
                <button
                  key={conv.id}
                  type="button"
                  onClick={() => setSelectedId(conv.id)}
                  className={`w-full p-3.5 text-left transition ${
                    isSelected
                      ? 'bg-slate-800/90'
                      : 'hover:bg-slate-900/90'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="truncate text-xs font-semibold text-white">
                        {getDisplayName(conv)}
                      </div>
                      <div className="font-mono text-[11px] text-slate-400">
                        {conv.customer_phone ?? '-'}
                      </div>
                    </div>
                    <StatusBadge status={conv.status} />
                  </div>

                  <p className="mt-2 line-clamp-2 text-[11px] leading-relaxed text-slate-300">
                    {lastMsg ? (
                      <>
                        <span className="font-medium text-slate-400">
                          {lastMsg.direction === 'inbound' ? 'Pembeli: ' : 'AI: '}
                        </span>
                        {lastMsg.body || `[${lastMsg.message_type}]`}
                      </>
                    ) : (
                      <span className="text-slate-500">(Belum ada pesan)</span>
                    )}
                  </p>

                  <div className="mt-2 flex items-center justify-between text-[10px] text-slate-500">
                    <span>{formatNumber(conv.messages.length)} pesan</span>
                    <span>
                      {conv.last_activity_at
                        ? `${formatDateTimeWib(conv.last_activity_at)} WIB`
                        : '-'}
                    </span>
                  </div>
                </button>
              );
            })
          )}
        </div>
      </div>

      {/* Panel Kanan: Riwayat Chat Terstruktur */}
      <div className="flex flex-col rounded-xl border border-slate-800 bg-slate-900/60 lg:col-span-8">
        {!activeConversation ? (
          <div className="flex min-h-[420px] items-center justify-center p-8 text-center text-sm text-slate-400">
            Pilih salah satu percakapan di sebelah kiri untuk melihat riwayat chat WhatsApp.
          </div>
        ) : (
          <>
            {/* Header Percakapan Aktif */}
            <div className="border-b border-slate-800 p-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-base font-semibold text-white">
                      {getDisplayName(activeConversation)}
                    </h2>
                    <StatusBadge status={activeConversation.status} />
                    <span className="rounded border border-slate-700 bg-slate-950 px-2 py-0.5 text-[10px] uppercase text-slate-400">
                      {activeConversation.channel}
                    </span>
                  </div>
                  <div className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-slate-400">
                    <span className="font-mono">
                      {activeConversation.customer_phone ?? '-'}
                    </span>
                    <span>•</span>
                    <span className="font-mono text-[11px] text-slate-500">
                      ID: {activeConversation.id.slice(0, 8)}
                    </span>
                  </div>
                </div>

                <div className="text-right text-[11px] text-slate-400">
                  <div>Total {formatNumber(activeConversation.messages.length)} pesan</div>
                  <div>
                    Aktivitas terakhir:{' '}
                    {formatDateTimeWib(activeConversation.last_activity_at)} WIB
                  </div>
                </div>
              </div>

              {/* Tautan SPH Terkait */}
              {activeConversation.quotes.length > 0 && (
                <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-slate-800/80 pt-3">
                  <span className="text-[11px] font-medium text-slate-400">
                    SPH Terkait:
                  </span>
                  {activeConversation.quotes.map((q) => (
                    <a
                      key={q.id}
                      href={`/api/quotes/${q.id}/pdf?inline=1`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1 text-[11px] font-medium text-emerald-200 transition hover:bg-emerald-500/20"
                    >
                      <span className="font-mono font-semibold">{q.quote_number}</span>
                      <span className="text-emerald-300/80">
                        ({formatCurrency(q.total_amount, currency)})
                      </span>
                    </a>
                  ))}
                </div>
              )}
            </div>

            {/* Thread Pesan */}
            <div className="max-h-[560px] flex-1 space-y-3 overflow-y-auto bg-slate-950/50 p-4">
              {activeConversation.messages.length === 0 ? (
                <div className="py-12 text-center text-xs text-slate-500">
                  Belum ada pesan yang tercatat pada percakapan ini.
                </div>
              ) : (
                activeConversation.messages.map((msg) => {
                  const isOutbound = msg.direction === 'outbound';
                  const isDocument =
                    msg.message_type === 'document' ||
                    msg.media_mime_type === 'application/pdf';

                  return (
                    <div
                      key={msg.id}
                      className={`flex ${isOutbound ? 'justify-end' : 'justify-start'}`}
                    >
                      <div
                        className={`max-w-[85%] rounded-2xl border px-3.5 py-2.5 text-xs shadow-sm sm:max-w-[75%] ${
                          isOutbound
                            ? 'rounded-br-sm border-emerald-500/30 bg-emerald-950/45 text-emerald-50'
                            : 'rounded-bl-sm border-slate-700/80 bg-slate-900 text-slate-100'
                        }`}
                      >
                        <div className="mb-1 flex items-center justify-between gap-4 text-[10px]">
                          <span
                            className={`font-semibold ${
                              isOutbound ? 'text-emerald-300' : 'text-sky-300'
                            }`}
                          >
                            {getSenderLabel(msg)}
                          </span>
                          <span className="text-slate-400">
                            {msg.created_at
                              ? `${formatDateTimeWib(msg.created_at)} WIB`
                              : '-'}
                          </span>
                        </div>

                        {isDocument && (
                          <div className="mb-1.5 inline-flex items-center gap-1.5 rounded-md border border-emerald-400/30 bg-slate-950/60 px-2 py-0.5 text-[10px] font-medium text-emerald-300">
                            Dokumen PDF ({msg.media_mime_type ?? 'application/pdf'})
                          </div>
                        )}

                        <p className="whitespace-pre-wrap break-words leading-relaxed">
                          {msg.body || `[Pesan ${msg.message_type}]`}
                        </p>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </>
        )}
      </div>
    </section>
  );
}
