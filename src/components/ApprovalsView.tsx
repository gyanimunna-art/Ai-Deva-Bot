import { Check, CheckCircle2, Clock, Copy, RefreshCw, ShieldCheck, XCircle } from 'lucide-react';
import { useState } from 'react';
import type { PaymentApprovalRequest } from '../types/bot.ts';

interface ApprovalsViewProps {
  payments: PaymentApprovalRequest[];
  loading: boolean;
  onRefresh: () => void;
  onReview: (requestId: string, decision: 'approved' | 'rejected') => Promise<void>;
  onGoToSimulator: () => void;
}

function formatInr(val: number | null): string {
  if (val === null || Number.isNaN(val)) return '—';
  return `₹${Math.round(val).toLocaleString('en-IN')}`;
}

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

export function ApprovalsView({
  payments,
  loading,
  onRefresh,
  onReview,
  onGoToSimulator,
}: ApprovalsViewProps) {
  const [filter, setFilter] = useState<'all' | 'pending' | 'approved' | 'rejected'>('all');
  const [processingId, setProcessingId] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  function handleCopyUtr(id: string, utr: string) {
    if (!utr) return;
    void navigator.clipboard?.writeText(utr);
    setCopiedId(id);
    setTimeout(() => {
      setCopiedId((curr) => (curr === id ? null : curr));
    }, 1800);
  }

  const pendingCount = payments.filter((p) => p.status === 'pending').length;
  const approvedCount = payments.filter((p) => p.status === 'approved').length;

  const filtered = payments.filter((p) => filter === 'all' || p.status === filter);

  async function handleAction(id: string, decision: 'approved' | 'rejected') {
    setProcessingId(id);
    try {
      await onReview(id, decision);
    } finally {
      setProcessingId(null);
    }
  }

  return (
    <div className="space-y-6">
      {/* KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <p className="text-xs text-slate-500">Pending Owner Verification</p>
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
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <p className="text-xs text-slate-500">Total Payment Screenshots</p>
          <p className="mt-1.5 text-2xl font-semibold text-slate-900 font-mono tabular-nums">
            {payments.length}
          </p>
        </div>
      </div>

      {/* Approval Queue */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              Payment Screenshot Approvals (पेमेंट अप्रूवल)
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">
              Customer pehle screenshot bhejega, phir 12-digit UTR / Reference ID — dono ek saath yahan verify karne ke liye aayenge. Approve hote hi app send ho jayega aur customer approved list me save ho jayega.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
              {(['all', 'pending', 'approved', 'rejected'] as const).map((st) => (
                <button
                  key={st}
                  type="button"
                  onClick={() => setFilter(st)}
                  className={`px-3 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                    filter === st
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {st === 'all'
                    ? 'All'
                    : st === 'pending'
                      ? `Pending (${pendingCount})`
                      : st === 'approved'
                        ? 'Approved'
                        : 'Rejected'}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={onRefresh}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200/70 rounded-lg transition-colors whitespace-nowrap"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              Refresh
            </button>
          </div>
        </div>

        {loading ? (
          <div className="p-6 space-y-3">
            {[1, 2].map((i) => (
              <div key={i} className="h-24 bg-slate-100 rounded-lg animate-pulse" />
            ))}
          </div>
        ) : filtered.length === 0 ? (
          <div className="p-12 text-center space-y-3">
            <ShieldCheck className="w-7 h-7 text-slate-400 mx-auto" />
            <p className="text-sm font-medium text-slate-900">
              Abhi koi payment screenshot pending nahi hai
            </p>
            <p className="text-xs text-slate-500 max-w-md mx-auto">
              Live Bot Test me customer bankar plan select karein, scanner aane ke baad screenshot bhejein — request yahan turant approve karne ke liye dikh jayegi.
            </p>
            <button
              type="button"
              onClick={onGoToSimulator}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-[#0284C7] hover:bg-[#0369A1] rounded-lg transition-colors"
            >
              Test Full Payment Flow
            </button>
          </div>
        ) : (
          <div className="divide-y divide-slate-200">
            {filtered.map((req) => {
              const isBusy = processingId === req.id;
              return (
                <div
                  key={req.id}
                  className="p-6 flex flex-col md:flex-row md:items-center justify-between gap-6"
                >
                  <div className="flex items-start gap-4 min-w-0 flex-1">
                    <a
                      href={req.screenshotUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="w-24 h-24 shrink-0 rounded-lg border border-slate-200 overflow-hidden bg-slate-50 block"
                      title="Open full payment screenshot"
                    >
                      <img
                        src={req.screenshotUrl}
                        alt={`Payment screenshot from ${req.customerName}`}
                        referrerPolicy="no-referrer"
                        className="w-full h-full object-cover"
                      />
                    </a>

                    <div className="space-y-1.5 min-w-0">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
                        <span className="text-sm font-semibold text-slate-900">
                          {req.customerName}
                        </span>
                        <span className="text-slate-400" aria-hidden="true">·</span>
                        <span className="text-slate-500">{req.customerHandle}</span>
                        <span className="text-slate-400" aria-hidden="true">·</span>
                        <span className="text-slate-500">
                          {req.channel === 'telegram' ? 'Live Telegram' : 'Test Chat'}
                        </span>
                      </div>

                      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-slate-600">
                        <span>
                          Plan: <strong className="text-slate-900">{req.planTitle}</strong>
                        </span>
                        <span className="text-slate-400" aria-hidden="true">·</span>
                        <span>
                          Amount:{' '}
                          <strong className="font-mono tabular-nums text-slate-900">
                            {formatInr(req.amountInr)}
                          </strong>
                        </span>
                        <span className="text-slate-400" aria-hidden="true">·</span>
                        <span className="font-mono tabular-nums text-slate-500">
                          {formatTime(req.createdAt)}
                        </span>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 pt-0.5">
                        <span className="text-xs text-slate-600">
                          UTR / Ref ID:{' '}
                          <strong className="font-mono tabular-nums text-slate-900">
                            {req.utrNumber || 'Not Provided'}
                          </strong>
                        </span>
                        {req.utrNumber && (
                          <button
                            type="button"
                            onClick={() => handleCopyUtr(req.id, req.utrNumber)}
                            className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium text-slate-700 bg-slate-100 hover:bg-slate-200/80 rounded transition-colors whitespace-nowrap"
                          >
                            {copiedId === req.id ? (
                              <>
                                <Check className="w-3 h-3 text-[#16A34A]" />
                                Copied
                              </>
                            ) : (
                              <>
                                <Copy className="w-3 h-3" />
                                Copy UTR
                              </>
                            )}
                          </button>
                        )}
                      </div>

                      {(req.aiPaymentDateTime || req.aiDetectedAmount || req.aiPaymentApp) && (
                        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-slate-600">
                          {req.aiPaymentDateTime && (
                            <span>
                              Screenshot Date/Time:{' '}
                              <strong className="font-mono text-slate-900">
                                {req.aiPaymentDateTime}
                              </strong>
                            </span>
                          )}
                          {req.aiDetectedAmount && (
                            <>
                              {req.aiPaymentDateTime && (
                                <span className="text-slate-400" aria-hidden="true">·</span>
                              )}
                              <span>
                                AI Detected:{' '}
                                <strong className="font-mono text-slate-900">
                                  {req.aiDetectedAmount}
                                </strong>
                              </span>
                            </>
                          )}
                          {req.aiPaymentApp && (
                            <>
                              <span className="text-slate-400" aria-hidden="true">·</span>
                              <span>
                                App: <strong className="text-slate-900">{req.aiPaymentApp}</strong>
                              </span>
                            </>
                          )}
                        </div>
                      )}

                      <p className="text-xs text-slate-600">
                        Customer note: {req.customerNote}
                      </p>

                      <div className="pt-0.5 flex items-center gap-1.5 text-xs font-medium">
                        {req.status === 'pending' && (
                          <>
                            <Clock className="w-3.5 h-3.5 text-[#D97706]" />
                            <span className="text-[#D97706]">Awaiting Owner Approval</span>
                          </>
                        )}
                        {req.status === 'approved' && (
                          <>
                            <CheckCircle2 className="w-3.5 h-3.5 text-[#16A34A]" />
                            <span className="text-[#16A34A]">
                              Approved — App Automatically Delivered
                            </span>
                          </>
                        )}
                        {req.status === 'rejected' && (
                          <>
                            <XCircle className="w-3.5 h-3.5 text-[#DC2626]" />
                            <span className="text-[#DC2626]">
                              Rejected — Asked Customer to Recheck Payment
                            </span>
                          </>
                        )}
                      </div>
                    </div>
                  </div>

                  {req.status === 'pending' && (
                    <div className="flex items-center gap-2.5 shrink-0">
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void handleAction(req.id, 'rejected')}
                        className="px-3.5 py-2 text-xs font-medium text-[#DC2626] bg-white hover:bg-red-50 border border-red-200 rounded-lg transition-colors whitespace-nowrap disabled:opacity-50"
                      >
                        Reject
                      </button>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void handleAction(req.id, 'approved')}
                        className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-[#16A34A] hover:bg-[#15803D] rounded-lg transition-colors whitespace-nowrap disabled:opacity-50"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        {isBusy ? 'Sending App...' : 'Approve & Send App'}
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
