import { Check, Edit3, Plus, Search, ShieldCheck, Trash2, X } from 'lucide-react';
import { useState } from 'react';
import type { BotProfile, CustomerDoubt, DoubtCategory } from '../types/bot.ts';

interface DoubtsViewProps {
  profile: BotProfile;
  doubts: CustomerDoubt[];
  onUpdateProfile: (patch: Partial<BotProfile>) => void;
  onAddDoubt: (doubt: CustomerDoubt) => void;
  onUpdateDoubt: (id: string, patch: Partial<CustomerDoubt>) => void;
  onDeleteDoubt: (id: string) => void;
}

const CATEGORY_LABELS: Record<DoubtCategory, string> = {
  working: 'Working & Demo',
  accuracy: 'Accuracy',
  payment: 'Payment',
  setup: 'Setup & Device',
  trust: 'Trust & Support',
};

export function DoubtsView({
  profile,
  doubts,
  onUpdateProfile,
  onAddDoubt,
  onUpdateDoubt,
  onDeleteDoubt,
}: DoubtsViewProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<'all' | DoubtCategory>('all');
  const [creating, setCreating] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draftCategory, setDraftCategory] = useState<DoubtCategory>('working');
  const [draftQuestion, setDraftQuestion] = useState('');
  const [draftAnswer, setDraftAnswer] = useState('');
  const [validationError, setValidationError] = useState<string | null>(null);

  const filtered = doubts.filter((d) => {
    const matchesCat = categoryFilter === 'all' || d.category === categoryFilter;
    const q = searchQuery.trim().toLowerCase();
    const matchesText =
      !q ||
      d.question.toLowerCase().includes(q) ||
      d.answer.toLowerCase().includes(q);
    return matchesCat && matchesText;
  });

  function openCreate() {
    setEditingId(null);
    setDraftCategory('working');
    setDraftQuestion('');
    setDraftAnswer('');
    setValidationError(null);
    setCreating(true);
  }

  function openEdit(doubt: CustomerDoubt) {
    setCreating(false);
    setEditingId(doubt.id);
    setDraftCategory(doubt.category);
    setDraftQuestion(doubt.question);
    setDraftAnswer(doubt.answer);
    setValidationError(null);
  }

  function handleSave() {
    const q = draftQuestion.trim();
    const a = draftAnswer.trim();
    if (!q || !a) {
      setValidationError('Customer ka sawal aur bot ka jawab dono likhna zaroori hai.');
      return;
    }
    if (creating) {
      onAddDoubt({
        id: `doubt_${Date.now()}`,
        category: draftCategory,
        question: q.slice(0, 240),
        answer: a.slice(0, 1200),
        active: true,
      });
      setCreating(false);
    } else if (editingId) {
      onUpdateDoubt(editingId, {
        category: draftCategory,
        question: q.slice(0, 240),
        answer: a.slice(0, 1200),
      });
      setEditingId(null);
    }
    setDraftQuestion('');
    setDraftAnswer('');
    setValidationError(null);
  }

  return (
    <div className="space-y-6">
      {/* Doubts Knowledge Base */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              Customer Doubts & Verified Answers (डाउट सॉल्विंग बेस)
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">
              AI bot har customer ke doubt ka jawab inhi verified rules aur answers ke base par deta hai.
            </p>
          </div>
          <button
            type="button"
            onClick={openCreate}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-[#0284C7] hover:bg-[#0369A1] rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            <Plus className="w-4 h-4" />
            Add Doubt Answer
          </button>
        </div>

        {/* Filter & Search Toolbar */}
        <div className="px-6 py-3.5 border-b border-slate-200 bg-slate-50/60 flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div className="flex items-center gap-1 p-1 bg-slate-200/60 rounded-lg overflow-x-auto">
            {(['all', 'working', 'accuracy', 'payment', 'setup', 'trust'] as const).map(
              (cat) => (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setCategoryFilter(cat)}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                    categoryFilter === cat
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {cat === 'all' ? `All (${doubts.length})` : CATEGORY_LABELS[cat]}
                </button>
              ),
            )}
          </div>

          <div className="relative w-full md:w-64">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search doubts..."
              className="w-full pl-9 pr-3 py-1.5 text-xs bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0284C7]/25 focus:border-[#0284C7]"
            />
          </div>
        </div>

        {/* Add / Edit Inline Editor */}
        {(creating || editingId) && (
          <div className="p-6 bg-slate-50/70 border-b border-slate-200 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-slate-900">
                {creating ? 'Add Customer Doubt & Answer' : 'Edit Doubt & Answer'}
              </h3>
              <button
                type="button"
                onClick={() => {
                  setCreating(false);
                  setEditingId(null);
                  setValidationError(null);
                }}
                className="p-1.5 text-slate-500 hover:text-slate-900 rounded-md"
                aria-label="Cancel doubt editing"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {validationError && (
              <p className="text-xs text-[#DC2626] font-medium">{validationError}</p>
            )}

            <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
              <label className="block space-y-1">
                <span className="text-xs font-medium text-slate-700">Category</span>
                <select
                  value={draftCategory}
                  onChange={(e) => setDraftCategory(e.target.value as DoubtCategory)}
                  className="w-full px-3 py-2 text-sm bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0284C7]/25 focus:border-[#0284C7]"
                >
                  {(Object.keys(CATEGORY_LABELS) as DoubtCategory[]).map((cat) => (
                    <option key={cat} value={cat}>
                      {CATEGORY_LABELS[cat]}
                    </option>
                  ))}
                </select>
              </label>

              <label className="md:col-span-3 block space-y-1">
                <span className="text-xs font-medium text-slate-700">
                  Customer Question / Doubt
                </span>
                <input
                  type="text"
                  maxLength={240}
                  value={draftQuestion}
                  onChange={(e) => setDraftQuestion(e.target.value)}
                  placeholder="e.g. Kya ek key do phones me chal sakti hai?"
                  className="w-full px-3 py-2 text-sm bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0284C7]/25 focus:border-[#0284C7]"
                />
              </label>
            </div>

            <label className="block space-y-1">
              <span className="text-xs font-medium text-slate-700">
                Verified Bot Reply (Hindi / Hinglish / English)
              </span>
              <textarea
                rows={3}
                maxLength={1200}
                value={draftAnswer}
                onChange={(e) => setDraftAnswer(e.target.value)}
                placeholder="Exact answer likhein jo bot customer ko dega..."
                className="w-full px-3 py-2 text-sm bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0284C7]/25 focus:border-[#0284C7]"
              />
            </label>

            <div className="flex justify-end gap-2">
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
                onClick={handleSave}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-[#0284C7] hover:bg-[#0369A1] rounded-lg transition-colors whitespace-nowrap"
              >
                <Check className="w-3.5 h-3.5" />
                Save Answer
              </button>
            </div>
          </div>
        )}

        {/* Doubts List */}
        {filtered.length === 0 ? (
          <div className="p-10 text-center space-y-3">
            <p className="text-sm font-medium text-slate-900">Koi matching doubt nahi mila</p>
            <p className="text-xs text-slate-500">
              Filter clear karein ya naya customer doubt aur uska exact jawab add karein.
            </p>
            <button
              type="button"
              onClick={openCreate}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-[#0284C7] hover:bg-[#0369A1] rounded-lg transition-colors"
            >
              <Plus className="w-4 h-4" />
              Add Doubt Answer
            </button>
          </div>
        ) : (
          <div className="divide-y divide-slate-200">
            {filtered.map((doubt) => (
              <div
                key={doubt.id}
                className={`px-6 py-4 flex flex-col sm:flex-row sm:items-start justify-between gap-4 ${
                  doubt.active ? 'bg-white' : 'bg-slate-50/70 opacity-75'
                }`}
              >
                <div className="space-y-1.5 min-w-0 flex-1">
                  <div className="flex items-center gap-2 text-xs text-slate-500">
                    <span>{CATEGORY_LABELS[doubt.category]}</span>
                    <span aria-hidden="true">·</span>
                    <span className={doubt.active ? 'text-[#16A34A] font-medium' : 'text-slate-500'}>
                      {doubt.active ? 'Active in AI Bot' : 'Paused'}
                    </span>
                  </div>
                  <h3 className="text-sm font-semibold text-slate-900">{doubt.question}</h3>
                  <p className="text-xs text-slate-600 leading-relaxed whitespace-pre-wrap">
                    {doubt.answer}
                  </p>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => onUpdateDoubt(doubt.id, { active: !doubt.active })}
                    className="px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 border border-slate-200 rounded-md transition-colors whitespace-nowrap"
                  >
                    {doubt.active ? 'Pause' : 'Enable'}
                  </button>
                  <button
                    type="button"
                    onClick={() => openEdit(doubt)}
                    className="p-2 text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded-md transition-colors"
                    aria-label={`Edit doubt: ${doubt.question}`}
                  >
                    <Edit3 className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => onDeleteDoubt(doubt.id)}
                    className="p-2 text-slate-500 hover:text-[#DC2626] hover:bg-red-50 rounded-md transition-colors"
                    aria-label={`Delete doubt: ${doubt.question}`}
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* AI Guardrails & Boundaries */}
      <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-3">
        <div className="flex items-center gap-2">
          <ShieldCheck className="w-4 h-4 text-[#0284C7]" />
          <h3 className="text-sm font-semibold text-slate-900">
            Bot Guardrails & Safety Boundaries
          </h3>
        </div>
        <p className="text-xs text-slate-500">
          Bot ko strict boundaries dein — jaise fake 100% guarantee na dena, hamesha exact price bolna, aur payment confirmation par owner ko tag karna.
        </p>
        <textarea
          rows={3}
          maxLength={800}
          value={profile.guardrails}
          onChange={(e) => onUpdateProfile({ guardrails: e.target.value })}
          className="w-full px-3.5 py-2.5 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0284C7]/25 focus:border-[#0284C7] leading-relaxed"
        />
      </section>
    </div>
  );
}
