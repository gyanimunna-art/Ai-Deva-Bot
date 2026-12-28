import {
  CheckCircle2,
  ExternalLink,
  ImagePlus,
  Loader2,
  Megaphone,
  RefreshCw,
  Send,
  Trash2,
  Users,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react';
import { authFetch } from '../lib/adminAuth.ts';
import type { BroadcastAudience, BroadcastLog, CustomerLead } from '../types/bot.ts';

interface BroadcastViewProps {
  leads: CustomerLead[];
  ownerChatConfigured: boolean;
  onNotify: (msg: string) => void;
}

function formatDateTime(iso: string): string {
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

export function BroadcastView({ leads, ownerChatConfigured, onNotify }: BroadcastViewProps) {
  const [audience, setAudience] = useState<BroadcastAudience>('all');
  const [text, setText] = useState('');
  const [linkUrl, setLinkUrl] = useState('');
  const [linkLabel, setLinkLabel] = useState('Open Link');
  const [imageDataUrl, setImageDataUrl] = useState<string>('');
  const [sendingMode, setSendingMode] = useState<'none' | 'test' | 'live'>('none');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [history, setHistory] = useState<BroadcastLog[]>([]);
  const [loadingHistory, setLoadingHistory] = useState(false);

  const fileInputRef = useRef<HTMLInputElement>(null);

  const fetchHistory = useCallback(async () => {
    setLoadingHistory(true);
    try {
      const res = await authFetch('/api/bot/broadcasts');
      if (res.ok) {
        const data = (await res.json()) as { broadcasts?: BroadcastLog[] };
        if (Array.isArray(data.broadcasts)) setHistory(data.broadcasts);
      }
    } finally {
      setLoadingHistory(false);
    }
  }, []);

  useEffect(() => {
    void fetchHistory();
  }, [fetchHistory]);

  const audienceCounts = useMemo(() => {
    const seen = new Set<string>();
    let all = 0;
    let approved = 0;
    let unpaid = 0;
    let qr_unpaid = 0;
    let proof_askers = 0;
    let pending = 0;
    for (const lead of leads) {
      if (lead.channel !== 'telegram' || lead.isBlocked) continue;
      if (lead.blockedUntil && Date.parse(lead.blockedUntil) > Date.now()) continue;
      if (seen.has(lead.id)) continue;
      seen.add(lead.id);
      all += 1;
      const isApp = lead.status === 'approved' || Boolean(lead.approvedAt);
      const isPend = lead.status === 'payment_pending';
      const askedQr = Boolean(lead.scannerSentAt) || lead.status === 'ready_to_buy';
      const askedProof = Boolean(lead.lastProofRequestedAt);
      if (isApp) approved += 1;
      else unpaid += 1;
      if (askedQr && !isApp && !isPend) qr_unpaid += 1;
      if (askedProof && !isApp) proof_askers += 1;
      if (isPend) pending += 1;
    }
    return { all, approved, unpaid, qr_unpaid, proof_askers, pending };
  }, [leads]);

  function handlePickImage(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    setErrorMsg(null);
    if (!file) return;
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
      setErrorMsg('Sirf PNG, JPG, ya WEBP image hi broadcast me upload ho sakti hai.');
      return;
    }
    if (file.size > 4 * 1024 * 1024) {
      setErrorMsg('Broadcast image 4MB se chhoti honi chahiye.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setImageDataUrl(reader.result);
      }
    };
    reader.readAsDataURL(file);
  }

  async function handleSend(testOnly: boolean) {
    if (sendingMode !== 'none') return;
    setErrorMsg(null);
    if (!text.trim() && !imageDataUrl) {
      setErrorMsg('Message text ya image me se kam se kam ek cheez zaroor dalein.');
      return;
    }

    setSendingMode(testOnly ? 'test' : 'live');
    try {
      const res = await authFetch('/api/bot/broadcast', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          audience,
          text: text.trim(),
          linkUrl: linkUrl.trim(),
          linkLabel: linkLabel.trim() || 'Open Link',
          imageDataUrl: imageDataUrl || undefined,
          testOnly,
        }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        broadcast?: BroadcastLog;
        error?: string;
      };
      if (!res.ok || !data.broadcast) {
        throw new Error(data.error || 'Broadcast send nahi ho paya.');
      }
      setHistory((prev) => [data.broadcast!, ...prev.filter((b) => b.id !== data.broadcast!.id)]);
      if (testOnly) {
        onNotify('Test broadcast aapke Owner Telegram par bhej diya gaya!');
      } else {
        onNotify(
          `Broadcast sent! ${data.broadcast.sentCount}/${data.broadcast.recipientCount} users ko deliver hua.`,
        );
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Broadcast error.');
    } finally {
      setSendingMode('none');
    }
  }

  const targetCount = audienceCounts[audience];

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Composer (7 cols) */}
        <section className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-6 space-y-5">
          <div className="flex items-start justify-between gap-3 border-b border-slate-200 pb-4">
            <div>
              <h2 className="text-base font-semibold text-slate-900">
                Telegram Broadcast (Message + Photo + Link Ek Saath)
              </h2>
              <p className="mt-1 text-xs text-slate-500">
                Naya update, offer, ya group/channel link ek hi message me photo aur button ke saath sabhi Telegram users ko bhejein.
              </p>
            </div>
            <Megaphone className="w-5 h-5 text-[#0284C7] shrink-0" />
          </div>

          {/* Audience Selector */}
          <div className="space-y-2">
            <span className="text-xs font-medium text-slate-700 block">
              Kisko Bhejna Hai (Target Audience)
            </span>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              {(
                [
                  { id: 'all', title: 'All Telegram Users', count: audienceCounts.all },
                  { id: 'unpaid', title: 'Unpaid / Inquiries', count: audienceCounts.unpaid },
                  { id: 'qr_unpaid', title: 'QR Liya, Pay Nahi', count: audienceCounts.qr_unpaid },
                  { id: 'proof_askers', title: 'Proof Maanga, Buy Nahi', count: audienceCounts.proof_askers },
                  { id: 'pending', title: 'Pending Review', count: audienceCounts.pending },
                  { id: 'approved', title: 'Approved Buyers', count: audienceCounts.approved },
                ] as const
              ).map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setAudience(item.id)}
                  className={`p-3 text-left rounded-lg border transition-colors ${
                    audience === item.id
                      ? 'border-[#0284C7] bg-sky-50/70'
                      : 'border-slate-200 bg-white hover:bg-slate-50'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-slate-900">{item.title}</span>
                    <span className="text-xs font-mono font-semibold text-[#0284C7]">
                      {item.count}
                    </span>
                  </div>
                </button>
              ))}
            </div>
          </div>

          {/* Message Text */}
          <label className="block space-y-1.5">
            <div className="flex items-center justify-between text-xs">
              <span className="font-medium text-slate-700">
                Broadcast Message Text (Hindi / Hinglish / English)
              </span>
              <span className="font-mono text-slate-400">
                {text.length}/{imageDataUrl ? 950 : 2000}
              </span>
            </div>
            <textarea
              rows={5}
              maxLength={imageDataUrl ? 950 : 2000}
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder="e.g. Naya Predictor v2.4 update aa gaya hai bhai! Aaj raat 10 baje tak trial offer active hai. Neeche button par click karke join karo."
              className="w-full px-3.5 py-2.5 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0284C7]/25 focus:border-[#0284C7] leading-relaxed"
            />
          </label>

          {/* Optional Image Upload + Optional Link Together */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {/* Image */}
            <div className="p-4 rounded-xl border border-slate-200 bg-slate-50/70 space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-slate-800">
                  Photo / Banner (Optional)
                </span>
                {imageDataUrl && (
                  <button
                    type="button"
                    onClick={() => setImageDataUrl('')}
                    className="inline-flex items-center gap-1 text-[11px] text-[#DC2626] hover:underline"
                  >
                    <Trash2 className="w-3 h-3" />
                    Remove
                  </button>
                )}
              </div>

              <input
                ref={fileInputRef}
                type="file"
                accept="image/png,image/jpeg,image/webp"
                onChange={handlePickImage}
                className="hidden"
              />

              {imageDataUrl ? (
                <img
                  src={imageDataUrl}
                  alt="Broadcast preview"
                  className="w-full h-36 object-cover rounded-lg border border-slate-200 bg-white"
                />
              ) : (
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="w-full h-24 border border-dashed border-slate-300 hover:border-[#0284C7] bg-white rounded-lg flex flex-col items-center justify-center gap-1.5 text-xs text-slate-600 transition-colors"
                >
                  <ImagePlus className="w-5 h-5 text-[#0284C7]" />
                  <span>Upload Image (PNG/JPG ≤ 4MB)</span>
                </button>
              )}
            </div>

            {/* Link + Button Label */}
            <div className="p-4 rounded-xl border border-slate-200 bg-slate-50/70 space-y-3">
              <span className="text-xs font-semibold text-slate-800 block">
                Link &amp; Button (Optional)
              </span>
              <input
                type="url"
                value={linkUrl}
                onChange={(e) => setLinkUrl(e.target.value)}
                placeholder="https://t.me/yourchannel ya https://..."
                className="w-full px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0284C7]/25 focus:border-[#0284C7]"
              />
              <input
                type="text"
                maxLength={40}
                value={linkLabel}
                onChange={(e) => setLinkLabel(e.target.value)}
                placeholder="Button Name (e.g. Join Channel / Download)"
                className="w-full px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0284C7]/25 focus:border-[#0284C7]"
              />
              <p className="text-[11px] text-slate-500">
                Link message ke neeche clickable button bankar jayega.
              </p>
            </div>
          </div>

          {errorMsg && (
            <p className="text-xs text-[#DC2626] bg-red-50 border border-red-200 rounded-lg px-3.5 py-2.5">
              {errorMsg}
            </p>
          )}

          {/* Action Buttons */}
          <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-200">
            <button
              type="button"
              disabled={sendingMode !== 'none' || !ownerChatConfigured}
              onClick={() => void handleSend(true)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200/80 disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap"
              title={ownerChatConfigured ? 'Send preview to your Owner Telegram ID' : 'Set OWNER_TELEGRAM_CHAT_ID first'}
            >
              {sendingMode === 'test' ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Send className="w-3.5 h-3.5" />
              )}
              Send Test to My Telegram
            </button>

            <button
              type="button"
              disabled={sendingMode !== 'none' || targetCount === 0}
              onClick={() => void handleSend(false)}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-[#0284C7] hover:bg-[#0369A1] disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap"
            >
              {sendingMode === 'live' ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Users className="w-3.5 h-3.5" />
              )}
              {sendingMode === 'live'
                ? 'Sending Broadcast...'
                : `Send Broadcast (${targetCount} Users)`}
            </button>
          </div>
        </section>

        {/* Live Telegram Preview + History (5 cols) */}
        <div className="lg:col-span-5 space-y-6">
          <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
            <h3 className="text-sm font-semibold text-slate-900">Live Telegram Preview</h3>
            <div className="bg-[#E7EBF0] rounded-xl p-4 space-y-2">
              <div className="bg-white rounded-xl overflow-hidden border border-slate-200 shadow-xs max-w-sm">
                {imageDataUrl && (
                  <img
                    src={imageDataUrl}
                    alt="Preview banner"
                    className="w-full max-h-44 object-cover"
                  />
                )}
                <div className="p-3 space-y-1.5">
                  <p className="text-xs text-slate-900 whitespace-pre-wrap leading-relaxed">
                    {text.trim() || 'Aapka broadcast message yahan dikhega...'}
                  </p>
                  {linkUrl.trim() && (
                    <p className="text-[11px] text-[#0284C7] underline truncate">
                      {linkUrl.trim()}
                    </p>
                  )}
                </div>
              </div>
              {linkUrl.trim() && (
                <div className="max-w-sm bg-slate-700/80 text-white text-xs font-medium rounded-lg py-2 px-3 flex items-center justify-center gap-1.5">
                  <span>{linkLabel.trim() || 'Open Link'}</span>
                  <ExternalLink className="w-3 h-3" />
                </div>
              )}
            </div>
          </section>

          <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-slate-900">Recent Broadcast History</h3>
              <button
                type="button"
                onClick={() => void fetchHistory()}
                className="p-1.5 text-slate-500 hover:text-slate-900 rounded-md"
                aria-label="Refresh broadcast history"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loadingHistory ? 'animate-spin' : ''}`} />
              </button>
            </div>

            {history.length === 0 ? (
              <p className="text-xs text-slate-500 py-3">
                Abhi tak koi broadcast nahi bheja gaya hai.
              </p>
            ) : (
              <div className="divide-y divide-slate-200 max-h-72 overflow-y-auto">
                {history.map((item) => (
                  <div key={item.id} className="py-3 first:pt-0 last:pb-0 space-y-1">
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="font-semibold text-slate-900 flex items-center gap-1.5">
                        <CheckCircle2 className="w-3.5 h-3.5 text-[#16A34A]" />
                        {item.testOnly
                          ? 'Owner Test'
                          : `${item.audience === 'all' ? 'All' : item.audience === 'approved' ? 'Approved' : 'Unpaid'} (${item.sentCount}/${item.recipientCount})`}
                      </span>
                      <span className="font-mono text-[11px] text-slate-400">
                        {formatDateTime(item.createdAt)}
                      </span>
                    </div>
                    <p className="text-xs text-slate-600 line-clamp-2">{item.text || '(Photo only)'}</p>
                    <p className="text-[11px] text-slate-400">
                      {[item.hasImage ? 'Photo attached' : null, item.linkUrl ? 'Link button' : null]
                        .filter(Boolean)
                        .join(' · ') || 'Text only'}
                    </p>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
