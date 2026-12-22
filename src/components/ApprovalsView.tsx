import {
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Maximize2,
  RefreshCw,
  ShieldCheck,
  Trash2,
  X,
  XCircle,
} from 'lucide-react';
import { useState } from 'react';
import { AuthImage } from './AuthImage.tsx';
import type { PaymentApprovalRequest } from '../types/bot.ts';

interface ApprovalsViewProps {
  payments: PaymentApprovalRequest[];
  loading: boolean;
  onRefresh: () => void;
  onClearHistory: () => Promise<void>;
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
      year: 'numeric',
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
  onClearHistory,
  onReview,
  onGoToSimulator,
}: ApprovalsViewProps) {
  const [filter, setFilter] = useState<'all' | 'pending' | 'approved' | 'rejected'>('all');
  const [processingId, setProcessingId] = useState<string | null>(null);
  const [clearing, setClearing] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [zoomedShot, setZoomedShot] = useState<{ url: string; title: string } | null>(null);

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
  const historyCount = payments.filter((p) => p.status !== 'pending').length;

  const filtered = payments.filter((p) => filter === 'all' || p.status === filter);

  async function handleAction(id: string, decision: 'approved' | 'rejected') {
    setProcessingId(id);
    try {
      await onReview(id, decision);
    } finally {
      setProcessingId(null);
    }
  }

  async function handleClearCompleted() {
    if (historyCount === 0 || clearing) return;
    setClearing(true);
    try {
      await onClearHistory();
    } finally {
      setClearing(false);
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
          <p className="text-xs text-slate-500">Approved &amp; App Delivered</p>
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
              Payment Screenshot Approvals
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">
              Customer screenshot, 12-digit UTR, exact payment time aur AI-extracted amount ek jagah verify karein. Approve karte hi App automatic send ho jayega.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
              {(['all', 'pending', 'approved', 'rejected'] as const).map((st) => (
                <button
                  key={st}
                  type="button"
                  onClick={() => setFilter(st)}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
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
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200/70 rounded-lg transition-colors whitespace-nowrap"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              Refresh
            </button>
            <button
              type="button"
              disabled={historyCount === 0 || clearing}
              onClick={() => void handleClearCompleted()}
              title="Approved aur Rejected requests clear karein (Pending safe rahega)"
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-[#DC2626] bg-red-50 hover:bg-red-100 border border-red-200 rounded-lg transition-colors whitespace-nowrap disabled:opacity-45 disabled:pointer-events-none"
            >
              <Trash2 className="w-3.5 h-3.5" />
              {clearing ? 'Clearing...' : 'Clear History'}
            </button>
          </div>
        </div>

        {loading ? (
          <div className="p-6 space-y-3">
            {[1, 2].map((i) => (
              <div key={i} className="h-32 bg-slate-100 rounded-lg animate-pulse" />
            ))}
          </div>
        ) : filtered.length === 0 ? (
          <div className="p-12 text-center space-y-3">
            <ShieldCheck className="w-7 h-7 text-slate-400 mx-auto" />
            <p className="text-sm font-medium text-slate-900">
              Abhi koi payment screenshot pending nahi hai
            </p>
            <p className="text-xs text-slate-500 max-w-md mx-auto">
              Live Bot Test me customer bankar plan select karein, scanner aane ke baad screenshot bhejein — request yahan turant verify karne ke liye dikh jayegi.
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
                  className="p-5 sm:p-6 flex flex-col lg:flex-row lg:items-start justify-between gap-6"
                >
                  <div className="flex flex-col sm:flex-row items-start gap-5 min-w-0 flex-1">
                    {/* Clear uncropped screenshot with tap-to-zoom lightbox */}
                    <button
                      type="button"
                      onClick={() =>
                        setZoomedShot({
                          url: req.screenshotUrl,
                          title: `${req.customerName} — ${req.utrNumber || 'Screenshot'}`,
                        })
                      }
                      className="group relative w-full sm:w-52 h-56 shrink-0 rounded-xl border border-slate-200 overflow-hidden bg-slate-950/95 flex items-center justify-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0284C7]"
                      title="Tap to zoom full payment screenshot"
                    >
                      <AuthImage
                        src={req.screenshotUrl}
                        alt={`Payment screenshot from ${req.customerName}`}
                        referrerPolicy="no-referrer"
                        className="w-full h-full object-contain"
                      />
                      <span className="absolute bottom-2 right-2 inline-flex items-center gap-1 px-2 py-1 rounded-md bg-slate-900/85 text-white text-[11px] font-medium">
                        <Maximize2 className="w-3 h-3" />
                        Zoom
                      </span>
                    </button>

                    <div className="space-y-3 min-w-0 flex-1 w-full">
                      {/* Header metadata line (unboxed, clean separators) */}
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
                          <span className="text-base font-semibold text-slate-900">
                            {req.customerName}
                          </span>
                          <span className="text-slate-400" aria-hidden="true">·</span>
                          <span className="text-slate-600 font-mono">{req.customerHandle}</span>
                          <span className="text-slate-400" aria-hidden="true">·</span>
                          <span className="text-slate-500">
                            {req.channel === 'telegram' ? 'Live Telegram' : 'Test Chat'}
                          </span>
                        </div>

                        <div className="flex items-center gap-1.5 text-xs font-semibold">
                          {req.status === 'pending' && (
                            <>
                              <Clock className="w-3.5 h-3.5 text-[#D97706]" />
                              <span className="text-[#D97706]">Awaiting Approval</span>
                            </>
                          )}
                          {req.status === 'approved' && (
                            <>
                              <CheckCircle2 className="w-3.5 h-3.5 text-[#16A34A]" />
                              <span className="text-[#16A34A]">Approved · App Sent</span>
                            </>
                          )}
                          {req.status === 'rejected' && (
                            <>
                              <XCircle className="w-3.5 h-3.5 text-[#DC2626]" />
                              <span className="text-[#DC2626]">Rejected</span>
                            </>
                          )}
                        </div>
                      </div>

                      {/* Highlighted 12-Digit UTR Bar */}
                      <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-lg">
                        <div className="min-w-0">
                          <span className="block text-[11px] font-medium text-slate-500">
                            UTR / UPI Reference ID
                          </span>
                          <span className="font-mono tabular-nums text-sm sm:text-base font-semibold text-slate-900 tracking-wide">
                            {req.utrNumber || 'Not Provided Yet'}
                          </span>
                        </div>
                        {req.utrNumber && (
                          <button
                            type="button"
                            onClick={() => handleCopyUtr(req.id, req.utrNumber)}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-800 bg-white hover:bg-slate-100 border border-slate-200 rounded-md transition-colors whitespace-nowrap"
                          >
                            {copiedId === req.id ? (
                              <>
                                <Check className="w-3.5 h-3.5 text-[#16A34A]" />
                                Copied
                              </>
                            ) : (
                              <>
                                <Copy className="w-3.5 h-3.5" />
                                Copy UTR
                              </>
                            )}
                          </button>
                        )}
                      </div>

                      {/* Structured Tabular Receipt Grid */}
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-1 text-xs">
                        <div>
                          <span className="block text-[11px] text-slate-500">Selected Plan</span>
                          <span className="font-semibold text-slate-900">{req.planTitle}</span>
                        </div>
                        <div>
                          <span className="block text-[11px] text-slate-500">Plan Amount</span>
                          <span className="font-semibold font-mono tabular-nums text-slate-900">
                            {formatInr(req.amountInr)}
                          </span>
                        </div>
                        <div>
                          <span className="block text-[11px] text-slate-500">AI Read Amount</span>
                          <span className="font-semibold font-mono tabular-nums text-slate-900">
                            {req.aiDetectedAmount || '—'}
                            {req.aiPaymentApp ? ` (${req.aiPaymentApp})` : ''}
                          </span>
                        </div>
                        <div>
                          <span className="block text-[11px] text-slate-500">Receipt Time</span>
                          <span className="font-semibold font-mono tabular-nums text-slate-900">
                            {req.aiPaymentDateTime || formatTime(req.createdAt)}
                          </span>
                        </div>
                      </div>

                      <div className="text-xs text-slate-600 flex flex-wrap items-center gap-x-2 gap-y-1">
                        <span>Uploaded:</span>
                        <span className="font-mono tabular-nums text-slate-700">
                          {formatTime(req.createdAt)}
                        </span>
                        <span className="text-slate-300" aria-hidden="true">·</span>
                        <span>Note: {req.customerNote}</span>
                      </div>

                      {req.status === 'pending' && (
                        <div className="flex flex-wrap items-center gap-2.5 pt-2">
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void handleAction(req.id, 'approved')}
                            className="inline-flex items-center justify-center gap-1.5 px-5 py-2.5 min-h-[42px] text-xs font-semibold text-white bg-[#16A34A] hover:bg-[#15803D] rounded-lg transition-colors whitespace-nowrap disabled:opacity-50"
                          >
                            <CheckCircle2 className="w-4 h-4" />
                            {isBusy ? 'Sending App...' : 'Approve & Send App'}
                          </button>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void handleAction(req.id, 'rejected')}
                            className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 min-h-[42px] text-xs font-semibold text-[#DC2626] bg-white hover:bg-red-50 border border-red-200 rounded-lg transition-colors whitespace-nowrap disabled:opacity-50"
                          >
                            <XCircle className="w-4 h-4" />
                            Reject Payment
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Fullscreen Payment Screenshot Lightbox */}
      {zoomedShot && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/90 flex flex-col items-center justify-center p-4"
          onClick={() => setZoomedShot(null)}
        >
          <div
            className="w-full max-w-2xl flex items-center justify-between gap-3 mb-3 text-white"
            onClick={(e) => e.stopPropagation()}
          >
            <span className="text-sm font-semibold truncate">{zoomedShot.title}</span>
            <button
              type="button"
              onClick={() => setZoomedShot(null)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-medium text-white"
            >
              <X className="w-4 h-4" />
              Close
            </button>
          </div>
          <AuthImage
            src={zoomedShot.url}
            alt={zoomedShot.title}
            referrerPolicy="no-referrer"
            onClick={(e) => e.stopPropagation()}
            className="max-w-full max-h-[82vh] object-contain rounded-xl border border-slate-700 bg-black"
          />
        </div>
      )}
    </div>
  );
}
