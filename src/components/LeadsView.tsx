import {
  Ban,
  CheckCircle2,
  Clock,
  Loader2,
  MessageSquare,
  RefreshCw,
  Search,
  Send,
  ShieldOff,
  ShoppingBag,
} from 'lucide-react';
import { authFetch } from '../lib/adminAuth.ts';
import { useState } from 'react';
import type { CustomerLead, LeadStatus } from '../types/bot.ts';

interface LeadsViewProps {
  leads: CustomerLead[];
  loading: boolean;
  onRefresh: () => void;
  onUpdateStatus: (leadId: string, status: LeadStatus) => void;
  onLeadUpdated?: (lead: CustomerLead) => void;
  onNotify?: (msg: string) => void;
  onGoToSimulator: () => void;
}

const STATUS_META: Record<LeadStatus, { label: string; colorClass: string }> = {
  new: { label: 'New Inquiry', colorClass: 'text-[#0284C7]' },
  doubt_resolved: { label: 'Chatting', colorClass: 'text-slate-700' },
  ready_to_buy: { label: 'Scanner Sent', colorClass: 'text-[#D97706]' },
  payment_pending: { label: 'Payment Pending', colorClass: 'text-[#D97706]' },
  approved: { label: 'Approved · App Sent', colorClass: 'text-[#16A34A]' },
  closed: { label: 'Closed', colorClass: 'text-slate-500' },
};

function formatTime(iso: string): string {
  try {
    return new Date(iso).toLocaleString('en-IN', {
      day: '2-digit',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return '—';
  }
}

export function LeadsView({
  leads,
  loading,
  onRefresh,
  onUpdateStatus,
  onLeadUpdated,
  onNotify,
  onGoToSimulator,
}: LeadsViewProps) {
  const [filter, setFilter] = useState<'all' | LeadStatus>('all');
  const [channelFilter, setChannelFilter] = useState<'all' | 'telegram' | 'simulator'>('all');
  const [search, setSearch] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(leads[0]?.id ?? null);
  const [blockBusy, setBlockBusy] = useState(false);
  const [replyDraft, setReplyDraft] = useState('');
  const [replyBusy, setReplyBusy] = useState(false);

  const telegramCount = leads.filter((l) => l.channel === 'telegram').length;
  const simulatorCount = leads.filter((l) => l.channel !== 'telegram').length;

  const filtered = leads.filter((lead) => {
    const matchesChannel =
      channelFilter === 'all'
        ? true
        : channelFilter === 'telegram'
          ? lead.channel === 'telegram'
          : lead.channel !== 'telegram';
    const matchesStatus = filter === 'all' || lead.status === filter;
    const q = search.trim().toLowerCase();
    const matchesText =
      !q ||
      lead.customerName.toLowerCase().includes(q) ||
      lead.customerHandle.toLowerCase().includes(q) ||
      lead.lastMessage.toLowerCase().includes(q) ||
      lead.interestedPlan.toLowerCase().includes(q);
    return matchesChannel && matchesStatus && matchesText;
  });

  const activeLead =
    filtered.find((l) => l.id === selectedId) ?? filtered[0] ?? null;

  const approvedCount = leads.filter((l) => l.status === 'approved').length;
  const pendingCount = leads.filter((l) => l.status === 'payment_pending').length;

  async function handleToggleBlock(lead: CustomerLead) {
    if (blockBusy) return;
    setBlockBusy(true);
    try {
      const nextBlocked = !lead.isBlocked;
      const res = await authFetch(`/api/bot/leads/${encodeURIComponent(lead.id)}/block`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ blocked: nextBlocked }),
      });
      const data = (await res.json()) as { lead?: CustomerLead; error?: string };
      if (!res.ok || !data.lead) {
        throw new Error(data.error || 'Block update failed.');
      }
      onLeadUpdated?.(data.lead);
      onNotify?.(
        nextBlocked
          ? `${lead.customerName} ko block kar diya gaya — ab bot reply nahi karega.`
          : `${lead.customerName} ko unblock kar diya gaya.`,
      );
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : 'Action failed.');
    } finally {
      setBlockBusy(false);
    }
  }

  async function handleSendDirectReply() {
    if (!activeLead || !replyDraft.trim() || replyBusy) return;
    setReplyBusy(true);
    try {
      const res = await authFetch(`/api/bot/leads/${encodeURIComponent(activeLead.id)}/reply`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: replyDraft.trim() }),
      });
      const data = (await res.json()) as {
        lead?: CustomerLead;
        deliveredToTelegram?: boolean;
        error?: string;
      };
      if (!res.ok || !data.lead) {
        throw new Error(data.error || 'Reply failed.');
      }
      setReplyDraft('');
      onLeadUpdated?.(data.lead);
      onNotify?.(
        data.deliveredToTelegram
          ? 'Direct message Telegram par bhej diya gaya!'
          : 'Message test chat history me save ho gaya.',
      );
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : 'Reply send failed.');
    } finally {
      setReplyBusy(false);
    }
  }

  return (
    <div className="space-y-6">
      {/* KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <p className="text-xs text-slate-500">Total Customer Chats</p>
          <p className="mt-1.5 text-2xl font-semibold text-slate-900 font-mono tabular-nums">
            {leads.length}
          </p>
          <p className="mt-1 text-[11px] text-slate-500 font-mono tabular-nums">
            Live Telegram: <strong className="text-slate-700">{telegramCount}</strong> · Test Chat:{' '}
            <strong className="text-slate-700">{simulatorCount}</strong>
          </p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <p className="text-xs text-slate-500">Payment Pending Check</p>
          <p className="mt-1.5 text-2xl font-semibold text-[#D97706] font-mono tabular-nums">
            {pendingCount}
          </p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <p className="text-xs text-slate-500">Approved & App Delivered</p>
          <p className="mt-1.5 text-2xl font-semibold text-[#16A34A] font-mono tabular-nums">
            {approvedCount}
          </p>
        </div>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* Leads Table */}
        <section className="xl:col-span-7 bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-semibold text-slate-900">
                Customer Leads &amp; Chat History
              </h2>
              <p className="mt-0.5 text-xs text-slate-500">
                Har customer ke saath hui natural AI conversation, spam alerts, aur direct reply control yahan milta hai.
              </p>
            </div>
            <button
              type="button"
              onClick={onRefresh}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200/70 rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              Refresh
            </button>
          </div>

          <div className="px-5 py-3 border-b border-slate-200 bg-slate-50/60 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1 p-1 bg-slate-200/60 rounded-lg">
                {(
                  [
                    { id: 'all', label: `All Chats (${leads.length})` },
                    { id: 'telegram', label: `Live Telegram (${telegramCount})` },
                    { id: 'simulator', label: `Test Chat (${simulatorCount})` },
                  ] as const
                ).map((ch) => (
                  <button
                    key={ch.id}
                    type="button"
                    onClick={() => setChannelFilter(ch.id)}
                    className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                      channelFilter === ch.id
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {ch.label}
                  </button>
                ))}
              </div>

              <div className="relative w-full sm:w-44">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search..."
                  className="w-full pl-8 pr-3 py-1.5 text-xs bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0284C7]/25 focus:border-[#0284C7]"
                />
              </div>
            </div>

            <div className="flex items-center gap-1 p-1 bg-slate-200/60 rounded-lg overflow-x-auto">
              {(
                ['all', 'ready_to_buy', 'payment_pending', 'approved', 'closed'] as const
              ).map((st) => (
                <button
                  key={st}
                  type="button"
                  onClick={() => setFilter(st)}
                  className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                    filter === st
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {st === 'all' ? 'All Stages' : STATUS_META[st].label}
                </button>
              ))}
            </div>
          </div>

          {loading ? (
            <div className="p-5 space-y-3">
              {[1, 2, 3].map((row) => (
                <div key={row} className="h-11 bg-slate-100 rounded-lg animate-pulse" />
              ))}
            </div>
          ) : filtered.length === 0 ? (
            <div className="p-10 text-center space-y-3">
              <MessageSquare className="w-6 h-6 text-slate-400 mx-auto" />
              <p className="text-sm font-medium text-slate-900">
                Abhi koi customer chat record nahi hui hai
              </p>
              <p className="text-xs text-slate-500">
                Live Bot Test me customer bankar baat karein — puri chat aur lead status yahan aayega.
              </p>
              <button
                type="button"
                onClick={onGoToSimulator}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-[#0284C7] hover:bg-[#0369A1] rounded-lg transition-colors"
              >
                Open Live Bot Test
              </button>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 text-xs font-medium text-slate-500 bg-slate-50/40">
                    <th className="py-2.5 px-5">Customer</th>
                    <th className="py-2.5 px-3">Plan / Last Message</th>
                    <th className="py-2.5 px-3">Stage</th>
                    <th className="py-2.5 px-5 text-right">Msgs</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 text-xs">
                  {filtered.map((lead) => {
                    const isSelected = activeLead?.id === lead.id;
                    const meta = STATUS_META[lead.status] ?? STATUS_META.new;
                    const isTempLimited = Boolean(
                      lead.blockedUntil && Date.parse(lead.blockedUntil) > Date.now(),
                    );
                    return (
                      <tr
                        key={lead.id}
                        onClick={() => setSelectedId(lead.id)}
                        className={`cursor-pointer transition-colors ${
                          isSelected ? 'bg-sky-50/70' : 'hover:bg-slate-50'
                        }`}
                      >
                        <td className="py-3 px-5">
                          <p className="font-medium text-slate-900 truncate max-w-[150px]">
                            {lead.customerName}
                          </p>
                          <p className="text-[11px] text-slate-500 truncate max-w-[160px]">
                            {lead.customerHandle} · {lead.channel === 'telegram' ? 'Telegram' : 'Test Chat'}
                          </p>
                        </td>
                        <td className="py-3 px-3">
                          <p className="text-slate-900 font-medium truncate max-w-[180px]">
                            {lead.interestedPlan || 'General Chat'}
                          </p>
                          <p className="text-[11px] text-slate-500 truncate max-w-[180px]">
                            {lead.lastMessage}
                          </p>
                        </td>
                        <td className="py-3 px-3 whitespace-nowrap">
                          {lead.isBlocked ? (
                            <span className="font-semibold text-[#DC2626]">Blocked</span>
                          ) : isTempLimited ? (
                            <span className="font-semibold text-[#D97706]">2h Chat Limit</span>
                          ) : (
                            <span className={`font-medium ${meta.colorClass}`}>{meta.label}</span>
                          )}
                          {(lead.spamWarnings ?? 0) > 0 && !lead.isBlocked && (
                            <span className="block text-[10px] text-slate-500">
                              Warnings: {lead.spamWarnings}
                            </span>
                          )}
                        </td>
                        <td className="py-3 px-5 text-right font-mono tabular-nums text-slate-700">
                          {lead.messageCount}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>

        {/* Transcript & Stage Panel */}
        <aside className="xl:col-span-5 bg-white border border-slate-200 rounded-xl p-6 space-y-5">
          {!activeLead ? (
            <div className="py-12 text-center space-y-2">
              <p className="text-sm font-medium text-slate-900">Lead Details</p>
              <p className="text-xs text-slate-500">
                Kisi bhi customer par click karein unki puri chat aur payment stage dekhne ke liye.
              </p>
            </div>
          ) : (
            <>
              <div className="flex items-start justify-between gap-4 border-b border-slate-200 pb-4">
                <div className="min-w-0">
                  <h3 className="text-base font-semibold text-slate-900 truncate">
                    {activeLead.customerName}
                  </h3>
                  <p className="mt-0.5 text-xs text-slate-500">
                    {activeLead.customerHandle} ·{' '}
                    {activeLead.channel === 'telegram' ? 'Live Telegram' : 'Test Chat'} ·{' '}
                    <span className="font-mono tabular-nums">{formatTime(activeLead.updatedAt)}</span>
                  </p>
                </div>
                <button
                  type="button"
                  disabled={blockBusy}
                  onClick={() => void handleToggleBlock(activeLead)}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 disabled:opacity-50 ${
                    activeLead.isBlocked
                      ? 'text-[#16A34A] border-emerald-200 bg-emerald-50 hover:bg-emerald-100/70'
                      : 'text-[#DC2626] border-red-200 bg-white hover:bg-red-50'
                  }`}
                >
                  {activeLead.isBlocked ? (
                    <>
                      <ShieldOff className="w-3.5 h-3.5" />
                      Unblock User
                    </>
                  ) : (
                    <>
                      <Ban className="w-3.5 h-3.5" />
                      Block User
                    </>
                  )}
                </button>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
                <span className="inline-flex items-center gap-1.5">
                  <ShoppingBag className="w-3.5 h-3.5 text-slate-400" />
                  Plan:{' '}
                  <strong className="text-slate-900">
                    {activeLead.interestedPlan || 'Not selected yet'}
                  </strong>
                </span>
                <span className="inline-flex items-center gap-2 font-mono tabular-nums text-slate-500">
                  {(activeLead.followUpCount ?? 0) > 0 && (
                    <span className="text-[#0284C7] font-sans">QR Reminder Sent ·</span>
                  )}
                  <Clock className="w-3.5 h-3.5" />
                  {activeLead.messageCount} msgs
                </span>
              </div>

              {activeLead.status !== 'closed' ? (
                <div className="space-y-2">
                  <p className="text-xs font-medium text-slate-700">Update Stage</p>
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5">
                    {(
                      [
                        'doubt_resolved',
                        'ready_to_buy',
                        'payment_pending',
                        'approved',
                        'closed',
                      ] as LeadStatus[]
                    ).map((st) => (
                      <button
                        key={st}
                        type="button"
                        onClick={() => onUpdateStatus(activeLead.id, st)}
                        className={`px-2.5 py-1.5 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap ${
                          activeLead.status === st
                            ? 'bg-[#0284C7] text-white border-[#0284C7]'
                            : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                        }`}
                      >
                        {STATUS_META[st].label}
                      </button>
                    ))}
                  </div>
                </div>
              ) : (
                <div className="flex items-center gap-2 text-xs text-slate-600 bg-slate-50 border border-slate-200 rounded-lg px-3.5 py-2.5">
                  <CheckCircle2 className="w-4 h-4 text-[#16A34A] shrink-0" />
                  <span>This lead is marked as Closed.</span>
                </div>
              )}

              <div className="space-y-2">
                <p className="text-xs font-medium text-slate-700">Conversation History</p>
                {activeLead.transcript && activeLead.transcript.length > 0 ? (
                  <div className="max-h-64 overflow-y-auto space-y-2.5 p-3.5 bg-slate-50 border border-slate-200 rounded-lg">
                    {activeLead.transcript.map((turn) => (
                      <div
                        key={turn.id}
                        className={`text-xs leading-relaxed ${
                          turn.role === 'customer' ? 'text-slate-900' : 'text-slate-600'
                        }`}
                      >
                        <span className="font-semibold text-slate-800">
                          {turn.role === 'customer' ? 'Customer: ' : 'AI Seller: '}
                        </span>
                        <span className="whitespace-pre-wrap">{turn.text}</span>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="text-xs text-slate-500 p-3.5 bg-slate-50 border border-slate-200 rounded-lg">
                    Last message: {activeLead.lastMessage}
                  </p>
                )}
              </div>

              {/* Direct Owner Telegram Reply */}
              <div className="pt-2 border-t border-slate-200 space-y-2">
                <p className="text-xs font-medium text-slate-700">
                  Direct Message Bhejein ({activeLead.channel === 'telegram' ? 'Live Telegram' : 'Chat'})
                </p>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={replyDraft}
                    disabled={replyBusy}
                    onChange={(e) => setReplyDraft(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && !e.shiftKey) {
                        e.preventDefault();
                        void handleSendDirectReply();
                      }
                    }}
                    placeholder="Customer ko seedha reply likho..."
                    className="flex-1 min-w-0 px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0284C7]/25 focus:border-[#0284C7]"
                  />
                  <button
                    type="button"
                    disabled={replyBusy || !replyDraft.trim()}
                    onClick={() => void handleSendDirectReply()}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-[#0284C7] hover:bg-[#0369A1] disabled:opacity-50 rounded-lg whitespace-nowrap shrink-0"
                  >
                    {replyBusy ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Send className="w-3.5 h-3.5" />
                    )}
                    Send
                  </button>
                </div>
              </div>
            </>
          )}
        </aside>
      </div>
    </div>
  );
}
