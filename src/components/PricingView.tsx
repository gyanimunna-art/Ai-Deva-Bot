import { Check, Edit3, Link2, Plus, QrCode, RotateCcw, Star, Trash2, Upload, X } from 'lucide-react';
import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import { authFetch } from '../lib/adminAuth.ts';
import type { BotProfile, GameProofLink, PricingPlan } from '../types/bot.ts';

interface PricingViewProps {
  profile: BotProfile;
  plans: PricingPlan[];
  scannerUrl: string;
  hasCustomScanner: boolean;
  onUpdateProfile: (patch: Partial<BotProfile>) => void;
  onAddPlan: (plan: PricingPlan) => void;
  onUpdatePlan: (id: string, patch: Partial<PricingPlan>) => void;
  onDeletePlan: (id: string) => void;
  onUploadScanner: (dataUrl: string) => Promise<void>;
  onResetScanner: () => Promise<void>;
}

interface PlanDraft {
  title: string;
  targetAudience: string;
  duration: string;
  priceInr: string;
  featuresText: string;
  highlighted: boolean;
}

const EMPTY_DRAFT: PlanDraft = {
  title: '',
  targetAudience: '',
  duration: '30 Days',
  priceInr: '',
  featuresText: '',
  highlighted: false,
};

function formatInr(val: number): string {
  return `₹${Math.round(val).toLocaleString('en-IN')}`;
}

export function PricingView({
  profile,
  plans,
  scannerUrl,
  hasCustomScanner,
  onUpdateProfile,
  onAddPlan,
  onUpdatePlan,
  onDeletePlan,
  onUploadScanner,
  onResetScanner,
}: PricingViewProps) {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [draft, setDraft] = useState<PlanDraft>(EMPTY_DRAFT);
  const [validationError, setValidationError] = useState<string | null>(null);
  const [uploadingQr, setUploadingQr] = useState(false);
  const [proofLinks, setProofLinks] = useState<GameProofLink[]>([]);
  const [savingProofs, setSavingProofs] = useState(false);
  const [proofStatus, setProofStatus] = useState<string | null>(null);
  const qrInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let active = true;
    authFetch('/api/bot/proof-links')
      .then(async (r) => (r.ok ? ((await r.json()) as { links?: GameProofLink[] }) : null))
      .then((d) => {
        if (active && d && Array.isArray(d.links)) {
          setProofLinks(d.links);
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  function addProofRow() {
    setProofStatus(null);
    setProofLinks((prev) => [
      ...prev,
      { id: `proof_${Date.now()}`, gameName: '', proofUrl: '', active: true },
    ]);
  }

  function updateProofRow(id: string, patch: Partial<GameProofLink>) {
    setProofStatus(null);
    setProofLinks((prev) => prev.map((row) => (row.id === id ? { ...row, ...patch } : row)));
  }

  function removeProofRow(id: string) {
    setProofStatus(null);
    setProofLinks((prev) => prev.filter((row) => row.id !== id));
  }

  async function saveProofLinksLive() {
    setSavingProofs(true);
    setProofStatus(null);
    try {
      const clean = proofLinks
        .map((row) => ({
          ...row,
          gameName: row.gameName.trim(),
          proofUrl: row.proofUrl.trim(),
        }))
        .filter((row) => row.gameName && row.proofUrl);
      const invalid = clean.find((row) => !/^https?:\/\//i.test(row.proofUrl));
      if (invalid) {
        setProofStatus(`"${invalid.gameName}" ka link https:// se shuru hona chahiye.`);
        return;
      }
      const res = await authFetch('/api/bot/proof-links', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ links: clean }),
      });
      const data = (await res.json()) as { links?: GameProofLink[]; error?: string };
      if (!res.ok) throw new Error(data.error || 'Could not save proof links.');
      if (Array.isArray(data.links)) setProofLinks(data.links);
      setProofStatus('Saved live! Bot ab sirf exact game match hone par hi usi ka proof link bhejega.');
    } catch (err) {
      setProofStatus(err instanceof Error ? err.message : 'Save failed.');
    } finally {
      setSavingProofs(false);
    }
  }

  const sortedPlans = [...plans].sort((a, b) => a.sortOrder - b.sortOrder);
  const activePlans = sortedPlans.filter((p) => p.active);
  const minPrice =
    activePlans.length > 0 ? Math.min(...activePlans.map((p) => p.priceInr)) : 0;

  function openCreate() {
    setEditingId(null);
    setDraft(EMPTY_DRAFT);
    setValidationError(null);
    setCreating(true);
  }

  function openEdit(plan: PricingPlan) {
    setCreating(false);
    setEditingId(plan.id);
    setValidationError(null);
    setDraft({
      title: plan.title,
      targetAudience: plan.targetAudience,
      duration: plan.duration,
      priceInr: String(plan.priceInr),
      featuresText: plan.features.join('\n'),
      highlighted: plan.highlighted,
    });
  }

  function handleSaveDraft() {
    const title = draft.title.trim();
    const targetAudience = draft.targetAudience.trim();
    const duration = draft.duration.trim();
    const priceNum = Number(draft.priceInr);
    const features = draft.featuresText
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean)
      .slice(0, 8);

    if (!title) {
      setValidationError('Plan ka naam likhna zaroori hai.');
      return;
    }
    if (!duration) {
      setValidationError('Duration likhein (jaise 7 Days, 30 Days, Lifetime).');
      return;
    }
    if (Number.isNaN(priceNum) || priceNum < 0 || priceNum > 10000000) {
      setValidationError('Valid INR price daalein (0 ya usse zyada).');
      return;
    }

    if (creating) {
      onAddPlan({
        id: `plan_${Date.now()}`,
        title: title.slice(0, 80),
        targetAudience: (targetAudience || 'Predictor buyers').slice(0, 100),
        duration: duration.slice(0, 40),
        priceInr: Math.round(priceNum),
        features: features.length > 0 ? features : ['Full predictor access'],
        highlighted: draft.highlighted,
        active: true,
        sortOrder: plans.length + 1,
      });
      setCreating(false);
    } else if (editingId) {
      onUpdatePlan(editingId, {
        title: title.slice(0, 80),
        targetAudience: (targetAudience || 'Predictor buyers').slice(0, 100),
        duration: duration.slice(0, 40),
        priceInr: Math.round(priceNum),
        features: features.length > 0 ? features : ['Full predictor access'],
        highlighted: draft.highlighted,
      });
      setEditingId(null);
    }
    setDraft(EMPTY_DRAFT);
    setValidationError(null);
  }

  function handleQrUpload(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setUploadingQr(true);
    const reader = new FileReader();
    reader.onload = async () => {
      try {
        if (typeof reader.result === 'string') {
          await onUploadScanner(reader.result);
        }
      } finally {
        setUploadingQr(false);
      }
    };
    reader.readAsDataURL(file);
  }

  return (
    <div className="space-y-6">
      {/* Summary Metrics Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <p className="text-xs text-slate-500">Active Plans</p>
          <p className="mt-1.5 text-2xl font-semibold text-slate-900 font-mono tabular-nums">
            {activePlans.length} / {plans.length}
          </p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <p className="text-xs text-slate-500">Starting Price</p>
          <p className="mt-1.5 text-2xl font-semibold text-slate-900 font-mono tabular-nums">
            {activePlans.length > 0 ? formatInr(minPrice) : '—'}
          </p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <p className="text-xs text-slate-500">
            Active UPI {profile.useBackupUpi && profile.backupUpiId ? '(Backup)' : '(Primary)'}
          </p>
          <p className="mt-1.5 text-base font-medium text-slate-900 font-mono truncate">
            {(profile.useBackupUpi && profile.backupUpiId ? profile.backupUpiId : profile.upiId) || 'Not set'}
          </p>
        </div>
      </div>

      {/* QR Scanner & Auto App Delivery Setup */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-6 space-y-4">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2 className="text-sm font-semibold text-slate-900 flex items-center gap-1.5">
                <QrCode className="w-4 h-4 text-[#0284C7]" />
                Payment QR Scanner (पेमेंट स्कैनर)
              </h2>
              <p className="mt-0.5 text-xs text-slate-500">
                Jab customer plan select karega, AI seedha yahi scanner chat me bhej dega.
              </p>
            </div>
            {hasCustomScanner && (
              <button
                type="button"
                onClick={() => void onResetScanner()}
                className="inline-flex items-center gap-1 text-xs text-slate-500 hover:text-slate-900 whitespace-nowrap"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                Reset
              </button>
            )}
          </div>

          <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 flex items-center justify-center">
            <img
              src={scannerUrl}
              alt="UPI Payment QR Scanner"
              referrerPolicy="no-referrer"
              className="max-h-52 object-contain rounded"
            />
          </div>

          <input
            ref={qrInputRef}
            type="file"
            accept="image/png,image/jpeg,image/webp"
            onChange={handleQrUpload}
            className="hidden"
          />

          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
            <button
              type="button"
              disabled={uploadingQr}
              onClick={() => qrInputRef.current?.click()}
              className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-[#0284C7] hover:bg-[#0369A1] rounded-lg transition-colors whitespace-nowrap disabled:opacity-50"
            >
              <Upload className="w-3.5 h-3.5" />
              {uploadingQr ? 'Uploading...' : 'Upload My QR Scanner'}
            </button>
            <input
              type="text"
              maxLength={100}
              value={profile.upiId}
              onChange={(e) => onUpdateProfile({ upiId: e.target.value })}
              placeholder="Primary UPI: yourupi@oksbi"
              className="flex-1 min-w-0 px-3 py-2 text-xs font-mono border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0284C7]/25 focus:border-[#0284C7]"
            />
          </div>

          <div className="pt-2 border-t border-slate-100 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-medium text-slate-600">
                Backup UPI ID (Fail hone par auto-offer)
              </span>
              <div className="inline-flex rounded-lg border border-slate-200 p-0.5 bg-slate-50">
                <button
                  type="button"
                  onClick={() => onUpdateProfile({ useBackupUpi: false })}
                  className={`px-2 py-0.5 text-[11px] font-medium rounded-md transition-colors ${
                    !profile.useBackupUpi
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-500 hover:text-slate-800'
                  }`}
                >
                  Primary
                </button>
                <button
                  type="button"
                  disabled={!String(profile.backupUpiId || '').trim()}
                  onClick={() => onUpdateProfile({ useBackupUpi: true })}
                  className={`px-2 py-0.5 text-[11px] font-medium rounded-md transition-colors disabled:opacity-40 ${
                    profile.useBackupUpi && profile.backupUpiId
                      ? 'bg-emerald-600 text-white shadow-sm'
                      : 'text-slate-500 hover:text-slate-800'
                  }`}
                >
                  Backup
                </button>
              </div>
            </div>
            <input
              type="text"
              maxLength={100}
              value={profile.backupUpiId || ''}
              onChange={(e) => {
                const val = e.target.value;
                onUpdateProfile({
                  backupUpiId: val,
                  useBackupUpi: val.trim() ? profile.useBackupUpi : false,
                });
              }}
              placeholder="Backup UPI: backupname@okaxis (optional)"
              className="w-full px-3 py-2 text-xs font-mono border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0284C7]/25 focus:border-[#0284C7]"
            />
          </div>
        </div>

        <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-6 space-y-4">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">
              Auto Application Delivery (अप्रूव करते ही ऐप भेजना)
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">
              Jaise hi aap customer ka payment screenshot Approve karenge, bot turant ye app link aur message customer ko bhej dega.
            </p>
          </div>

          <label className="block space-y-1.5">
            <span className="text-xs font-medium text-slate-700">
              Predictor App / APK Download Link
            </span>
            <input
              type="url"
              maxLength={300}
              value={profile.appDownloadUrl}
              onChange={(e) => onUpdateProfile({ appDownloadUrl: e.target.value })}
              placeholder="https://drive.google.com/... ya aapka app link"
              className="w-full px-3 py-2 text-sm font-mono border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0284C7]/25 focus:border-[#0284C7]"
            />
          </label>

          <label className="block space-y-1.5">
            <span className="text-xs font-medium text-slate-700">
              Message Sent After Payment Approval
            </span>
            <textarea
              rows={3}
              maxLength={1000}
              value={profile.appDeliveryMessage}
              onChange={(e) => onUpdateProfile({ appDeliveryMessage: e.target.value })}
              className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0284C7]/25 focus:border-[#0284C7] leading-relaxed"
            />
          </label>

          <label className="block space-y-1.5">
            <span className="text-xs font-medium text-slate-700">
              Scanner ke Saath Bolne Wala Note
            </span>
            <input
              type="text"
              maxLength={800}
              value={profile.paymentInstructions}
              onChange={(e) => onUpdateProfile({ paymentInstructions: e.target.value })}
              className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0284C7]/25 focus:border-[#0284C7]"
            />
          </label>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
            <label className="block space-y-1.5">
              <span className="text-xs font-medium text-slate-700">
                Owner Telegram @Handle
              </span>
              <input
                type="text"
                maxLength={64}
                value={profile.ownerTelegramHandle}
                onChange={(e) => onUpdateProfile({ ownerTelegramHandle: e.target.value })}
                placeholder="@owner_username"
                className="w-full px-3 py-2 text-sm font-mono border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0284C7]/25 focus:border-[#0284C7]"
              />
            </label>
            <label className="block space-y-1.5">
              <span className="text-xs font-medium text-slate-700">
                Problem Support Admin @Username
              </span>
              <input
                type="text"
                maxLength={64}
                value={profile.paymentSupportAdminHandle || ''}
                onChange={(e) => onUpdateProfile({ paymentSupportAdminHandle: e.target.value })}
                placeholder="@payment_support_admin"
                className="w-full px-3 py-2 text-sm font-mono border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0284C7]/25 focus:border-[#0284C7]"
              />
            </label>
          </div>
          <p className="text-[11px] text-slate-500 leading-relaxed">
            Payment fail ya UPI error screenshot/message aane par bot turant is Problem Support Admin ko customer ke @username, screenshot aur IST date-time ke saath bhej dega. Direct DM ke liye is admin se ek baar bot par <span className="font-mono font-semibold">/start</span> bhejwa dein.
          </p>
        </div>
      </section>

      {/* Pricing Plans Manager */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              Predictor Plans & Pricing List (प्राइस लिस्ट)
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">
              Customer jab rate poochega to AI yahi plans aur exact INR prices natural tarike se batayega.
            </p>
          </div>
          <button
            type="button"
            onClick={openCreate}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-[#0284C7] hover:bg-[#0369A1] rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            <Plus className="w-4 h-4" />
            Add New Plan
          </button>
        </div>

        {(creating || editingId) && (
          <div className="p-6 bg-slate-50/70 border-b border-slate-200 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-slate-900">
                {creating ? 'Create New Pricing Plan' : 'Edit Pricing Plan'}
              </h3>
              <button
                type="button"
                onClick={() => {
                  setCreating(false);
                  setEditingId(null);
                  setValidationError(null);
                }}
                className="p-1.5 text-slate-500 hover:text-slate-900 rounded-md"
                aria-label="Cancel plan editing"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {validationError && (
              <p className="text-xs text-[#DC2626] font-medium">{validationError}</p>
            )}

            <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
              <label className="md:col-span-2 block space-y-1">
                <span className="text-xs font-medium text-slate-700">Plan Name</span>
                <input
                  type="text"
                  maxLength={80}
                  value={draft.title}
                  onChange={(e) => setDraft({ ...draft, title: e.target.value })}
                  placeholder="e.g. Monthly VIP Plan"
                  className="w-full px-3 py-2 text-sm bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0284C7]/25 focus:border-[#0284C7]"
                />
              </label>
              <label className="block space-y-1">
                <span className="text-xs font-medium text-slate-700">Validity / Duration</span>
                <input
                  type="text"
                  maxLength={40}
                  value={draft.duration}
                  onChange={(e) => setDraft({ ...draft, duration: e.target.value })}
                  placeholder="e.g. 30 Days"
                  className="w-full px-3 py-2 text-sm bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0284C7]/25 focus:border-[#0284C7]"
                />
              </label>
              <label className="block space-y-1">
                <span className="text-xs font-medium text-slate-700">Price (INR ₹)</span>
                <input
                  type="number"
                  min={0}
                  max={10000000}
                  value={draft.priceInr}
                  onChange={(e) => setDraft({ ...draft, priceInr: e.target.value })}
                  placeholder="1499"
                  className="w-full px-3 py-2 text-sm font-mono tabular-nums bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0284C7]/25 focus:border-[#0284C7]"
                />
              </label>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <label className="block space-y-1">
                <span className="text-xs font-medium text-slate-700">
                  Best For (Target Customer)
                </span>
                <input
                  type="text"
                  maxLength={100}
                  value={draft.targetAudience}
                  onChange={(e) => setDraft({ ...draft, targetAudience: e.target.value })}
                  placeholder="e.g. Regular users jo daily predictor use karte hain"
                  className="w-full px-3 py-2 text-sm bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0284C7]/25 focus:border-[#0284C7]"
                />
              </label>
              <label className="block space-y-1">
                <span className="text-xs font-medium text-slate-700">
                  Included Features (Har line me 1 feature, max 8)
                </span>
                <textarea
                  rows={3}
                  value={draft.featuresText}
                  onChange={(e) => setDraft({ ...draft, featuresText: e.target.value })}
                  placeholder={'24/7 live predictor access\nInstant Telegram activation\nFree updates'}
                  className="w-full px-3 py-2 text-sm bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0284C7]/25 focus:border-[#0284C7]"
                />
              </label>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-4 pt-1">
              <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={draft.highlighted}
                  onChange={(e) => setDraft({ ...draft, highlighted: e.target.checked })}
                  className="rounded border-slate-300 text-[#0284C7] focus:ring-[#0284C7]"
                />
                Recommend as best-selling plan
              </label>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setCreating(false);
                    setEditingId(null);
                  }}
                  className="px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-200/70 rounded-lg transition-colors whitespace-nowrap"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleSaveDraft}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-[#0284C7] hover:bg-[#0369A1] rounded-lg transition-colors whitespace-nowrap"
                >
                  <Check className="w-3.5 h-3.5" />
                  Save Plan
                </button>
              </div>
            </div>
          </div>
        )}

        {sortedPlans.length === 0 ? (
          <div className="p-10 text-center space-y-3">
            <p className="text-sm font-medium text-slate-900">Abhi koi pricing plan nahi hai</p>
            <p className="text-xs text-slate-500">
              Apne Predictor ka pehla plan add karein taaki AI price bata sake.
            </p>
            <button
              type="button"
              onClick={openCreate}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-[#0284C7] hover:bg-[#0369A1] rounded-lg transition-colors"
            >
              <Plus className="w-4 h-4" />
              Add First Plan
            </button>
          </div>
        ) : (
          <div className="divide-y divide-slate-200">
            {sortedPlans.map((plan) => (
              <div
                key={plan.id}
                className={`px-6 py-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4 transition-colors ${
                  plan.active ? 'bg-white' : 'bg-slate-50/70 opacity-75'
                }`}
              >
                <div className="space-y-1.5 min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                    <h3 className="text-sm font-semibold text-slate-900">{plan.title}</h3>
                    <span className="text-xs text-slate-400" aria-hidden="true">·</span>
                    <span className="text-xs text-slate-600">{plan.duration}</span>
                    {plan.highlighted && (
                      <>
                        <span className="text-xs text-slate-400" aria-hidden="true">·</span>
                        <span className="inline-flex items-center gap-1 text-xs font-medium text-[#0284C7]">
                          <Star className="w-3 h-3 fill-[#0284C7]" />
                          Popular
                        </span>
                      </>
                    )}
                    <span className="text-xs text-slate-400" aria-hidden="true">·</span>
                    <span
                      className={`text-xs font-medium ${
                        plan.active ? 'text-[#16A34A]' : 'text-slate-500'
                      }`}
                    >
                      {plan.active ? 'Active' : 'Paused'}
                    </span>
                  </div>
                  <p className="text-xs text-slate-600">{plan.targetAudience}</p>
                  <p className="text-xs text-slate-500">{plan.features.join('  ·  ')}</p>
                </div>

                <div className="flex items-center justify-between lg:justify-end gap-5 shrink-0">
                  <div className="text-right">
                    <p className="text-lg font-semibold text-slate-900 font-mono tabular-nums">
                      {formatInr(plan.priceInr)}
                    </p>
                    <p className="text-[11px] text-slate-500">{plan.duration}</p>
                  </div>

                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => onUpdatePlan(plan.id, { active: !plan.active })}
                      className="px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 border border-slate-200 rounded-md transition-colors whitespace-nowrap"
                    >
                      {plan.active ? 'Pause' : 'Enable'}
                    </button>
                    <button
                      type="button"
                      onClick={() => openEdit(plan)}
                      className="p-2 text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded-md transition-colors"
                      aria-label={`Edit ${plan.title}`}
                    >
                      <Edit3 className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => onDeletePlan(plan.id)}
                      className="p-2 text-slate-500 hover:text-[#DC2626] hover:bg-red-50 rounded-md transition-colors"
                      aria-label={`Delete ${plan.title}`}
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Game Proof Links Manager */}
      <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-1.5">
              <Link2 className="w-4 h-4 text-[#0284C7]" />
              Game Proof Links (Telegram Proof Channels)
            </h3>
            <p className="mt-0.5 text-xs text-slate-500">
              Game ka naam aur uska exact Telegram proof channel link save karein. Bot khud se kabhi kisi game ka naam reveal nahi karega — customer jab exact game batayega tabhi usi game ka link jayega (app naam jaise 1win bolne par exact game puchhega).
            </p>
          </div>
          <button
            type="button"
            onClick={addProofRow}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-[#0284C7] bg-sky-50 hover:bg-sky-100 border border-sky-200 rounded-lg transition-colors whitespace-nowrap"
          >
            <Plus className="w-3.5 h-3.5" />
            Add Game Proof
          </button>
        </div>

        {proofLinks.length === 0 ? (
          <div className="rounded-lg border border-dashed border-slate-200 bg-slate-50/60 px-4 py-5 text-center text-xs text-slate-500">
            Abhi koi game proof link add nahi hai. &ldquo;Add Game Proof&rdquo; par click karke game naam aur Telegram proof link save karein.
          </div>
        ) : (
          <div className="space-y-2.5">
            {proofLinks.map((row) => (
              <div
                key={row.id}
                className="grid grid-cols-1 md:grid-cols-12 gap-2.5 items-center p-3 rounded-lg border border-slate-200 bg-slate-50/50"
              >
                <input
                  type="text"
                  maxLength={60}
                  value={row.gameName}
                  onChange={(e) => updateProofRow(row.id, { gameName: e.target.value })}
                  placeholder="Exact Game Name"
                  className="md:col-span-4 px-3 py-2 text-xs font-medium bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0284C7]/25 focus:border-[#0284C7]"
                />
                <input
                  type="url"
                  maxLength={300}
                  value={row.proofUrl}
                  onChange={(e) => updateProofRow(row.id, { proofUrl: e.target.value })}
                  placeholder="https://t.me/your_proof_channel"
                  className="md:col-span-6 px-3 py-2 text-xs font-mono bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0284C7]/25 focus:border-[#0284C7]"
                />
                <div className="md:col-span-2 flex items-center justify-end gap-2">
                  <label className="inline-flex items-center gap-1.5 text-[11px] font-medium text-slate-600 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={row.active}
                      onChange={(e) => updateProofRow(row.id, { active: e.target.checked })}
                      className="w-3.5 h-3.5 accent-[#0284C7]"
                    />
                    On
                  </label>
                  <button
                    type="button"
                    onClick={() => removeProofRow(row.id)}
                    className="p-1.5 text-slate-500 hover:text-[#DC2626] hover:bg-red-50 rounded-md transition-colors"
                    aria-label={`Remove ${row.gameName || 'proof link'}`}
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
          <span className="text-xs text-slate-600">{proofStatus || ''}</span>
          <button
            type="button"
            disabled={savingProofs}
            onClick={() => void saveProofLinksLive()}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#0284C7] hover:bg-[#0369A1] rounded-lg transition-colors disabled:opacity-50"
          >
            <Check className="w-3.5 h-3.5" />
            {savingProofs ? 'Saving...' : 'Save Proof Links Live'}
          </button>
        </div>
      </section>

      {/* Discount Policy */}
      <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-3">
        <div>
          <h3 className="text-sm font-semibold text-slate-900">
            Discount & Bargaining Rules (डिस्काउंट कंट्रोल)
          </h3>
          <p className="mt-0.5 text-xs text-slate-500">
            Jab customer bole &ldquo;Bhai rate kam karo&rdquo;, tab AI aapki tarah yahi rule follow karke deal handle karega.
          </p>
        </div>
        <textarea
          rows={3}
          maxLength={500}
          value={profile.discountPolicy}
          onChange={(e) => onUpdateProfile({ discountPolicy: e.target.value })}
          className="w-full px-3.5 py-2.5 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0284C7]/25 focus:border-[#0284C7] leading-relaxed"
        />
      </section>
    </div>
  );
}
