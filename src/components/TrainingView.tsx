import {
  AlertCircle,
  Bot,
  CheckCircle2,
  Film,
  ImagePlus,
  Loader2,
  Mic,
  Plus,
  Save,
  Send,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Square,
  Trash2,
  Wrench,
  X,
} from 'lucide-react';
import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import { authFetch } from '../lib/adminAuth.ts';
import type {
  BotBehaviorRules,
  BotConfigPayload,
  BotModifierResult,
  BotProfile,
  TrainingSessionLog,
} from '../types/bot.ts';

type TrainerMode = 'auto' | 'customer_chat_example' | 'bot_mistake_fix';

interface TrainerChatMessage {
  id: string;
  role: 'owner' | 'ai';
  text: string;
  mode?: TrainerMode;
  imagePreviewUrl?: string;
  videoFileName?: string;
  isVoice?: boolean;
  changesSummary?: string[];
  timestamp: string;
}

interface TrainingViewProps {
  config: BotConfigPayload;
  behaviorRules: BotBehaviorRules;
  logs: TrainingSessionLog[];
  onUpdateProfile: (patch: Partial<BotProfile>) => void;
  onUpdateBehaviorRules: (patch: Partial<BotBehaviorRules>) => Promise<void>;
  onAiTrainerApplied: (result: BotModifierResult) => Promise<void>;
  onSaveRulesNow: () => Promise<void>;
  onNotify?: (msg: string) => void;
}

const MODE_OPTIONS: Array<{
  id: TrainerMode;
  label: string;
  helper: string;
  placeholder: string;
}> = [
  {
    id: 'auto',
    label: 'AI Se Change Karao',
    helper: 'Koi bhi rule, plan rate, Q&A ya new function bolo/likho — AI seedha live bot update kar dega.',
    placeholder:
      'Bolo ya likho: e.g. "Sirf mere banaye plans (499, 899) hi customer ko batana, purane 299 wale sab hata do"',
  },
  {
    id: 'customer_chat_example',
    label: 'Customer Chat Sikhao',
    helper:
      'Apni real customer chat ka Screenshot ya Video upload karo — AI aapka baat karne ka style aur sawal-jawab seekh lega.',
    placeholder:
      'Optional note likho (e.g. "Ye dekho main aise trust dilata hu, bot bhi bilkul aise hi bole") ya seedha Send karo...',
  },
  {
    id: 'bot_mistake_fix',
    label: 'Bot ki Galti Sudharo',
    helper:
      'Bot ne galat price ya galat reply diya ho to Screenshot/Video daalo — AI galti dekh kar turant live fix kar dega.',
    placeholder:
      'Batao bot ne kya galti ki (e.g. "Dekho screenshot me bot abhi bhi ₹299 bol raha hai, sirf mere ₹499 aur ₹899 plans batane hain")...',
  },
];

const QUICK_PROMPTS = [
  'Sirf mere active plans hi customer ko batana, purane 299 aur default plans bilkul mat bolna',
  'Customer agar scam ya loss ka bole to pehle trust dilao aur sabse chhota active plan try karne ko bolo',
  'Agar koi discount maange to politely bolo ki rates pehle se fixed hain',
];

function formatTimer(seconds: number): string {
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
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
    return '';
  }
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result);
      } else {
        reject(new Error('Could not read file data.'));
      }
    };
    reader.onerror = () => reject(new Error('File read error.'));
    reader.readAsDataURL(file);
  });
}

function getLogSourceLabel(source: TrainingSessionLog['source']): string {
  if (source === 'screenshot') return 'Screenshot Fix / Chat Training';
  if (source === 'video') return 'Chat Video Training';
  if (source === 'voice') return 'Voice Command';
  if (source === 'ai_trainer') return 'AI Bot Engineer';
  return 'Bot Modification';
}

export function TrainingView({
  config,
  behaviorRules,
  logs,
  onUpdateProfile,
  onUpdateBehaviorRules,
  onAiTrainerApplied,
  onSaveRulesNow,
  onNotify,
}: TrainingViewProps) {
  const [mode, setMode] = useState<TrainerMode>('auto');
  const [messageInput, setMessageInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Voice recording state
  const [isRecording, setIsRecording] = useState(false);
  const [recordSeconds, setRecordSeconds] = useState(0);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const streamRef = useRef<MediaStream | null>(null);
  const timerRef = useRef<number | null>(null);

  // Screenshot / Video attachment state
  const [attachedImageDataUrl, setAttachedImageDataUrl] = useState<string | null>(null);
  const [attachedImageName, setAttachedImageName] = useState<string | null>(null);
  const [attachedVideoDataUrl, setAttachedVideoDataUrl] = useState<string | null>(null);
  const [attachedVideoName, setAttachedVideoName] = useState<string | null>(null);

  const imageInputRef = useRef<HTMLInputElement>(null);
  const videoInputRef = useRef<HTMLInputElement>(null);
  const chatEndRef = useRef<HTMLDivElement>(null);

  const [messages, setMessages] = useState<TrainerChatMessage[]>([
    {
      id: 'welcome_ai_trainer',
      role: 'ai',
      text: 'Namaste! Main aapka AI Bot Engineer hoon. Yahan aap Voice, Text, apni Customer Chat ki Photo/Video ya Bot ki galti ka Screenshot bhej sakte hain — main sab dekh kar seedha aapke live Telegram bot ko update kar dunga.',
      timestamp: new Date().toISOString(),
    },
  ]);

  // Live switches & guides state
  const [hostingGuideDraft, setHostingGuideDraft] = useState(
    behaviorRules.postApprovalHostingGuide,
  );
  const [licenseGuideDraft, setLicenseGuideDraft] = useState(
    behaviorRules.postApprovalLicenseKeyGuide,
  );
  const [newWorkflowRule, setNewWorkflowRule] = useState('');
  const [savingBehavior, setSavingBehavior] = useState(false);
  const [savingRules, setSavingRules] = useState(false);
  const [runningFollowups, setRunningFollowups] = useState(false);

  useEffect(() => {
    setHostingGuideDraft(behaviorRules.postApprovalHostingGuide);
    setLicenseGuideDraft(behaviorRules.postApprovalLicenseKeyGuide);
  }, [behaviorRules.postApprovalHostingGuide, behaviorRules.postApprovalLicenseKeyGuide]);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }, [messages, busy]);

  useEffect(() => {
    return () => {
      if (timerRef.current) window.clearInterval(timerRef.current);
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((t) => t.stop());
      }
    };
  }, []);

  const activePlans = config.plans
    .filter((p) => p.active)
    .sort((a, b) => a.sortOrder - b.sortOrder);
  const inactivePlansCount = config.plans.length - activePlans.length;
  const activeModeMeta = MODE_OPTIONS.find((m) => m.id === mode) ?? MODE_OPTIONS[0];

  function clearAttachments() {
    setAttachedImageDataUrl(null);
    setAttachedImageName(null);
    setAttachedVideoDataUrl(null);
    setAttachedVideoName(null);
  }

  async function handleImageSelect(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    setErrorMsg(null);
    if (!file) return;
    if (file.size > 6 * 1024 * 1024) {
      setErrorMsg('Screenshot image 6MB se chhoti honi chahiye.');
      return;
    }
    try {
      const dataUrl = await readFileAsDataUrl(file);
      setAttachedVideoDataUrl(null);
      setAttachedVideoName(null);
      setAttachedImageDataUrl(dataUrl);
      setAttachedImageName(file.name);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Screenshot read nahi ho paya.');
    }
  }

  async function handleVideoSelect(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    setErrorMsg(null);
    if (!file) return;
    if (file.size > 18 * 1024 * 1024) {
      setErrorMsg('Video 18MB se chhoti honi chahiye (20-60 sec screen recording best hai).');
      return;
    }
    try {
      const dataUrl = await readFileAsDataUrl(file);
      setAttachedImageDataUrl(null);
      setAttachedImageName(null);
      setAttachedVideoDataUrl(dataUrl);
      setAttachedVideoName(file.name);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Video read nahi ho payi.');
    }
  }

  async function sendToAiTrainer(override?: { audioDataUrl?: string; text?: string }) {
    const text = (override?.text ?? messageInput).trim();
    const audioDataUrl = override?.audioDataUrl;
    const imageDataUrl = attachedImageDataUrl;
    const videoDataUrl = attachedVideoDataUrl;

    if (!text && !audioDataUrl && !imageDataUrl && !videoDataUrl) return;
    if (busy) return;

    setBusy(true);
    setErrorMsg(null);

    const ownerMsgId = `own_${Date.now()}`;
    const displayOwnerText =
      text ||
      (audioDataUrl
        ? '[Voice Instruction]'
        : imageDataUrl
          ? mode === 'bot_mistake_fix'
            ? '[Bot ki Galti ka Screenshot]'
            : '[Customer Chat Screenshot]'
          : '[Customer Chat Video]');

    setMessages((prev) => [
      ...prev,
      {
        id: ownerMsgId,
        role: 'owner',
        text: displayOwnerText,
        mode,
        imagePreviewUrl: imageDataUrl || undefined,
        videoFileName: attachedVideoName || undefined,
        isVoice: Boolean(audioDataUrl),
        timestamp: new Date().toISOString(),
      },
    ]);

    if (!override?.audioDataUrl && !override?.text) {
      setMessageInput('');
    }
    clearAttachments();

    try {
      const res = await authFetch('/api/bot/train/ai', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message: text,
          mode,
          audioDataUrl: audioDataUrl || undefined,
          imageDataUrl: imageDataUrl || undefined,
          videoDataUrl: videoDataUrl || undefined,
          currentConfig: config,
        }),
      });

      const data = (await res.json()) as Partial<BotModifierResult> & {
        ok?: boolean;
        error?: string;
      };
      if (!res.ok || !data.ok || !data.log) {
        throw new Error(data.error || 'AI Engineer request failed.');
      }

      const result = data as BotModifierResult;
      await onAiTrainerApplied(result);

      if (audioDataUrl && result.transcriptOrSummary) {
        setMessages((prev) =>
          prev.map((m) =>
            m.id === ownerMsgId ? { ...m, text: `Voice: "${result.transcriptOrSummary}"` } : m,
          ),
        );
      }

      setMessages((prev) => [
        ...prev,
        {
          id: `ai_${Date.now()}`,
          role: 'ai',
          text: result.summary,
          changesSummary: result.changesSummary,
          timestamp: new Date().toISOString(),
        },
      ]);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Update fail ho gaya, dobara try karein.';
      setErrorMsg(msg);
      setMessages((prev) => [
        ...prev,
        {
          id: `ai_err_${Date.now()}`,
          role: 'ai',
          text: `Oops! ${msg}`,
          timestamp: new Date().toISOString(),
        },
      ]);
    } finally {
      setBusy(false);
    }
  }

  async function handleStartVoiceRecording() {
    setErrorMsg(null);
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      setErrorMsg('Browser microphone support nahi kar raha. Neeche likhkar ya photo/video bhejkar batao.');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;

      const mimeCandidates = [
        'audio/webm;codecs=opus',
        'audio/webm',
        'audio/ogg;codecs=opus',
        'audio/mp4',
      ];
      const chosenMime = mimeCandidates.find((m) => MediaRecorder.isTypeSupported(m)) || '';
      const recorder = chosenMime
        ? new MediaRecorder(stream, { mimeType: chosenMime })
        : new MediaRecorder(stream);

      audioChunksRef.current = [];
      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) {
          audioChunksRef.current.push(ev.data);
        }
      };
      recorder.onstop = () => {
        const chunks = audioChunksRef.current;
        if (streamRef.current) {
          streamRef.current.getTracks().forEach((t) => t.stop());
          streamRef.current = null;
        }
        if (chunks.length === 0) return;
        const blob = new Blob(chunks, { type: recorder.mimeType || 'audio/webm' });
        const reader = new FileReader();
        reader.onload = () => {
          if (typeof reader.result === 'string') {
            void sendToAiTrainer({ audioDataUrl: reader.result });
          }
        };
        reader.readAsDataURL(blob);
      };

      mediaRecorderRef.current = recorder;
      recorder.start();
      setRecordSeconds(0);
      setIsRecording(true);
      timerRef.current = window.setInterval(() => {
        setRecordSeconds((s) => s + 1);
      }, 1000);
    } catch {
      setErrorMsg('Microphone permission allow karein ya text/screenshot se batao.');
    }
  }

  function handleStopVoiceRecording() {
    if (timerRef.current) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    setIsRecording(false);
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      mediaRecorderRef.current.stop();
    }
  }

  async function handleToggleBehavior(
    key:
      | 'singlePendingRequestOnly'
      | 'requireUtrWithScreenshot'
      | 'autoReadScreenshotUtr'
      | 'trackApprovedCustomers'
      | 'antiTimepassGuard'
      | 'qrFollowUpEnabled',
  ) {
    setSavingBehavior(true);
    try {
      await onUpdateBehaviorRules({ [key]: !behaviorRules[key] });
    } finally {
      setSavingBehavior(false);
    }
  }

  async function handleDelayChange(minutes: number) {
    setSavingBehavior(true);
    try {
      await onUpdateBehaviorRules({ qrFollowUpDelayMinutes: minutes });
    } finally {
      setSavingBehavior(false);
    }
  }

  async function handleRunPendingFollowups() {
    if (runningFollowups) return;
    setRunningFollowups(true);
    try {
      const res = await authFetch('/api/bot/followups/run', { method: 'POST' });
      const data = (await res.json()) as { sentCount?: number; error?: string };
      if (!res.ok) throw new Error(data.error || 'Reminder send failed.');
      onNotify?.(
        data.sentCount && data.sentCount > 0
          ? `${data.sentCount} unpaid users ko QR payment reminder bhej diya gaya!`
          : 'Abhi koi unpaid QR pending user nahi mila.',
      );
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : 'Follow-up run failed.');
    } finally {
      setRunningFollowups(false);
    }
  }

  async function handleSaveGuides() {
    setSavingBehavior(true);
    try {
      await onUpdateBehaviorRules({
        postApprovalHostingGuide: hostingGuideDraft.trim(),
        postApprovalLicenseKeyGuide: licenseGuideDraft.trim(),
      });
    } finally {
      setSavingBehavior(false);
    }
  }

  async function handleAddWorkflowRule() {
    const clean = newWorkflowRule.trim();
    if (!clean || savingBehavior) return;
    setSavingBehavior(true);
    try {
      const next = [...behaviorRules.customWorkflowRules, clean].slice(-25);
      await onUpdateBehaviorRules({ customWorkflowRules: next });
      setNewWorkflowRule('');
    } finally {
      setSavingBehavior(false);
    }
  }

  async function handleRemoveWorkflowRule(idx: number) {
    setSavingBehavior(true);
    try {
      const next = behaviorRules.customWorkflowRules.filter((_, i) => i !== idx);
      await onUpdateBehaviorRules({ customWorkflowRules: next });
    } finally {
      setSavingBehavior(false);
    }
  }

  async function handleSaveRulesClick() {
    setSavingRules(true);
    try {
      await onSaveRulesNow();
    } finally {
      setSavingRules(false);
    }
  }

  return (
    <div className="space-y-6">
      {/* Live Plans Awareness Strip */}
      <div className="bg-white border border-slate-200 rounded-xl px-5 py-3.5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2 min-w-0">
          <span className="text-xs font-semibold text-slate-800 whitespace-nowrap">
            Bot ke Active Plans:
          </span>
          {activePlans.length === 0 ? (
            <span className="text-xs text-[#DC2626] font-medium">
              Koi active plan nahi hai — Plans tab me add karein ya neeche AI ko bolkar banwa lein.
            </span>
          ) : (
            <span className="text-xs font-mono text-[#0369A1]">
              {activePlans.map((p) => `${p.title} ₹${p.priceInr}`).join(' · ')}
            </span>
          )}
          {inactivePlansCount > 0 && (
            <span className="text-[11px] text-slate-400">
              ({inactivePlansCount} hidden)
            </span>
          )}
        </div>
        <span className="text-[11px] font-mono text-[#16A34A] flex items-center gap-1 whitespace-nowrap">
          <ShieldCheck className="w-3.5 h-3.5" />
          Auto-Sync Live
        </span>
      </div>

      {/* Main Conversational AI Bot Engineer */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden flex flex-col">
        {/* Header + 3 Simple Modes */}
        <div className="p-5 border-b border-slate-200 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <div className="w-9 h-9 rounded-lg bg-sky-50 border border-sky-200 flex items-center justify-center text-[#0284C7] shrink-0">
                <Sparkles className="w-4 h-4" />
              </div>
              <div>
                <h2 className="text-base font-semibold text-slate-900">
                  AI Bot Engineer (Voice · Chat · Screenshot · Video)
                </h2>
                <p className="text-xs text-slate-500">
                  {activeModeMeta.helper}
                </p>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            <button
              type="button"
              onClick={() => setMode('auto')}
              className={`flex items-center gap-2 px-3.5 py-2.5 rounded-lg border text-left text-xs font-medium transition-colors ${
                mode === 'auto'
                  ? 'bg-sky-50 border-[#0284C7] text-[#0369A1]'
                  : 'bg-slate-50/70 border-slate-200 text-slate-700 hover:bg-slate-100'
              }`}
            >
              <Sparkles className="w-3.5 h-3.5 shrink-0" />
              <span>AI Se Change Karao</span>
            </button>

            <button
              type="button"
              onClick={() => setMode('customer_chat_example')}
              className={`flex items-center gap-2 px-3.5 py-2.5 rounded-lg border text-left text-xs font-medium transition-colors ${
                mode === 'customer_chat_example'
                  ? 'bg-sky-50 border-[#0284C7] text-[#0369A1]'
                  : 'bg-slate-50/70 border-slate-200 text-slate-700 hover:bg-slate-100'
              }`}
            >
              <Film className="w-3.5 h-3.5 shrink-0" />
              <span>Customer Chat Sikhao (Photo/Video)</span>
            </button>

            <button
              type="button"
              onClick={() => setMode('bot_mistake_fix')}
              className={`flex items-center gap-2 px-3.5 py-2.5 rounded-lg border text-left text-xs font-medium transition-colors ${
                mode === 'bot_mistake_fix'
                  ? 'bg-sky-50 border-[#0284C7] text-[#0369A1]'
                  : 'bg-slate-50/70 border-slate-200 text-slate-700 hover:bg-slate-100'
              }`}
            >
              <Wrench className="w-3.5 h-3.5 shrink-0" />
              <span>Bot ki Galti Sudharo (Screenshot)</span>
            </button>
          </div>
        </div>

        {/* Chat Thread */}
        <div className="p-5 bg-slate-50/60 space-y-4 max-h-[420px] overflow-y-auto">
          {messages.map((msg) => (
            <div
              key={msg.id}
              className={`flex ${msg.role === 'owner' ? 'justify-end' : 'justify-start'}`}
            >
              <div
                className={`max-w-[88%] sm:max-w-[78%] rounded-xl px-4 py-3 text-xs leading-relaxed space-y-2 ${
                  msg.role === 'owner'
                    ? 'bg-slate-900 text-white'
                    : 'bg-white border border-slate-200 text-slate-800'
                }`}
              >
                {msg.role === 'ai' && (
                  <div className="flex items-center gap-1.5 text-[11px] font-semibold text-[#0284C7]">
                    <Bot className="w-3.5 h-3.5" />
                    <span>AI Bot Engineer</span>
                  </div>
                )}

                {msg.imagePreviewUrl && (
                  <img
                    src={msg.imagePreviewUrl}
                    alt="Uploaded chat screenshot"
                    className="max-h-48 rounded-lg border border-white/15 object-contain bg-black/20"
                  />
                )}

                {msg.videoFileName && (
                  <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded bg-white/10 text-[11px] font-mono">
                    <Film className="w-3.5 h-3.5" />
                    <span>{msg.videoFileName}</span>
                  </div>
                )}

                <p className="whitespace-pre-wrap">{msg.text}</p>

                {msg.changesSummary && msg.changesSummary.length > 0 && (
                  <ul className="pt-2 border-t border-slate-200 space-y-1">
                    {msg.changesSummary.map((line, i) => (
                      <li
                        key={i}
                        className="flex items-start gap-1.5 text-[11px] text-[#15803D] font-medium"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5 shrink-0 mt-0.5 text-[#16A34A]" />
                        <span>{line}</span>
                      </li>
                    ))}
                  </ul>
                )}

                <p
                  className={`text-[10px] font-mono ${
                    msg.role === 'owner' ? 'text-slate-400' : 'text-slate-400'
                  }`}
                >
                  {formatDateTime(msg.timestamp)}
                </p>
              </div>
            </div>
          ))}

          {busy && (
            <div className="flex justify-start">
              <div className="bg-white border border-slate-200 rounded-xl px-4 py-3 text-xs text-slate-600 flex items-center gap-2">
                <Loader2 className="w-3.5 h-3.5 animate-spin text-[#0284C7]" />
                <span>AI analyze karke live bot me apply kar raha hai...</span>
              </div>
            </div>
          )}
          <div ref={chatEndRef} />
        </div>

        {/* Unified Composer */}
        <div className="p-5 border-t border-slate-200 bg-white space-y-3">
          {(attachedImageDataUrl || attachedVideoDataUrl) && (
            <div className="flex items-center justify-between gap-3 px-3 py-2 rounded-lg bg-sky-50 border border-sky-200">
              <div className="flex items-center gap-2.5 min-w-0">
                {attachedImageDataUrl ? (
                  <img
                    src={attachedImageDataUrl}
                    alt="Attachment preview"
                    className="w-10 h-10 rounded object-cover border border-sky-200 shrink-0"
                  />
                ) : (
                  <Film className="w-4 h-4 text-[#0284C7] shrink-0" />
                )}
                <span className="text-xs font-medium text-slate-800 truncate">
                  {attachedImageName || attachedVideoName || 'Attachment ready'}
                </span>
              </div>
              <button
                type="button"
                onClick={clearAttachments}
                className="p-1 text-slate-500 hover:text-[#DC2626] rounded"
                aria-label="Remove attachment"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          )}

          {isRecording && (
            <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg bg-red-50 border border-red-200 text-xs text-[#DC2626] font-medium">
              <span className="font-mono tabular-nums">
                Recording {formatTimer(recordSeconds)} — apni baat bolkar Stop &amp; Apply dabao
              </span>
              <button
                type="button"
                onClick={handleStopVoiceRecording}
                className="inline-flex items-center gap-1.5 px-3 py-1 bg-[#DC2626] text-white rounded-md text-xs font-medium"
              >
                <Square className="w-3 h-3 fill-current" />
                Stop &amp; Apply
              </button>
            </div>
          )}

          <div className="flex flex-col gap-2.5">
            <textarea
              rows={2}
              value={messageInput}
              disabled={busy || isRecording}
              onChange={(e) => setMessageInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  void sendToAiTrainer();
                }
              }}
              placeholder={activeModeMeta.placeholder}
              className="w-full px-3.5 py-2.5 text-sm bg-slate-50/70 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-[#0284C7]/25 focus:border-[#0284C7] resize-none"
            />

            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                {!isRecording ? (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleStartVoiceRecording()}
                    className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200/80 disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap"
                  >
                    <Mic className="w-3.5 h-3.5 text-[#0284C7]" />
                    Bolkar Batao
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={handleStopVoiceRecording}
                    className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-white bg-[#DC2626] hover:bg-red-700 rounded-lg whitespace-nowrap"
                  >
                    <Square className="w-3.5 h-3.5 fill-current" />
                    Stop ({formatTimer(recordSeconds)})
                  </button>
                )}

                <input
                  ref={imageInputRef}
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  onChange={(e) => void handleImageSelect(e)}
                  className="hidden"
                />
                <button
                  type="button"
                  disabled={busy || isRecording}
                  onClick={() => imageInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200/80 disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap"
                >
                  <ImagePlus className="w-3.5 h-3.5 text-[#0284C7]" />
                  Screenshot Upload
                </button>

                <input
                  ref={videoInputRef}
                  type="file"
                  accept="video/mp4,video/webm,video/quicktime,video/*"
                  onChange={(e) => void handleVideoSelect(e)}
                  className="hidden"
                />
                <button
                  type="button"
                  disabled={busy || isRecording}
                  onClick={() => videoInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200/80 disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap"
                >
                  <Film className="w-3.5 h-3.5 text-[#0284C7]" />
                  Chat Video Upload
                </button>
              </div>

              <button
                type="button"
                disabled={
                  busy ||
                  isRecording ||
                  (!messageInput.trim() && !attachedImageDataUrl && !attachedVideoDataUrl)
                }
                onClick={() => void sendToAiTrainer()}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-[#0284C7] hover:bg-[#0369A1] disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                {busy ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Send className="w-3.5 h-3.5" />
                )}
                {busy ? 'Updating Live Bot...' : 'Apply Live to Bot'}
              </button>
            </div>
          </div>

          {/* 3 Quick Tap Suggestions */}
          <div className="flex flex-wrap gap-1.5 pt-1">
            {QUICK_PROMPTS.map((q) => (
              <button
                key={q}
                type="button"
                disabled={busy || isRecording}
                onClick={() => setMessageInput(q)}
                className="text-[11px] text-slate-600 hover:text-slate-900 bg-slate-50 hover:bg-slate-100 border border-slate-200 rounded-md px-2.5 py-1 text-left transition-colors"
              >
                {q}
              </button>
            ))}
          </div>

          {errorMsg && (
            <div className="flex items-start gap-2 text-xs text-[#DC2626] bg-red-50 border border-red-200 rounded-lg px-3 py-2">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{errorMsg}</span>
            </div>
          )}
        </div>
      </section>

      {/* Live Bot Functions & Switches */}
      <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-4">
          <div className="flex items-center gap-2">
            <SlidersHorizontal className="w-4 h-4 text-[#0284C7]" />
            <div>
              <h2 className="text-base font-semibold text-slate-900">
                Live Bot Automation &amp; Rules
              </h2>
              <p className="text-xs text-slate-500">
                Direct 1-tap switches aur post-approval guides — upar AI ko bolkar bhi badal sakte hain.
              </p>
            </div>
          </div>
          <span className="text-xs font-mono text-[#16A34A] flex items-center gap-1 whitespace-nowrap">
            <ShieldCheck className="w-3.5 h-3.5" />
            Live Synced
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          <button
            type="button"
            disabled={savingBehavior}
            onClick={() => void handleToggleBehavior('autoReadScreenshotUtr')}
            className="text-left p-4 rounded-xl border border-slate-200 bg-slate-50/70 hover:bg-slate-50 transition-colors space-y-2"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-900">
                AI Screenshot UTR &amp; Time OCR
              </span>
              <span
                className={`text-[11px] font-mono font-semibold ${
                  behaviorRules.autoReadScreenshotUtr ? 'text-[#16A34A]' : 'text-slate-400'
                }`}
              >
                {behaviorRules.autoReadScreenshotUtr ? 'ON' : 'OFF'}
              </span>
            </div>
            <p className="text-[11px] text-slate-600 leading-relaxed">
              Screenshot me 12-digit UTR saaf dikhe to bot khud padh lega aur Date/Time bhi nikalega.
            </p>
          </button>

          <button
            type="button"
            disabled={savingBehavior}
            onClick={() => void handleToggleBehavior('antiTimepassGuard')}
            className="text-left p-4 rounded-xl border border-slate-200 bg-slate-50/70 hover:bg-slate-50 transition-colors space-y-2"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-900">
                Anti-Timepass Warning &amp; Limit
              </span>
              <span
                className={`text-[11px] font-mono font-semibold ${
                  behaviorRules.antiTimepassGuard ? 'text-[#16A34A]' : 'text-slate-400'
                }`}
              >
                {behaviorRules.antiTimepassGuard ? 'ON' : 'OFF'}
              </span>
            </div>
            <p className="text-[11px] text-slate-600 leading-relaxed">
              Faltu timepass karne par pehle warning dega aur 3rd strike par 2 ghante ki chat limit laga dega.
            </p>
          </button>

          <div className="p-4 rounded-xl border border-slate-200 bg-slate-50/70 space-y-2.5">
            <button
              type="button"
              disabled={savingBehavior}
              onClick={() => void handleToggleBehavior('qrFollowUpEnabled')}
              className="w-full text-left space-y-1.5"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-slate-900">
                  QR Payment Auto Reminder
                </span>
                <span
                  className={`text-[11px] font-mono font-semibold ${
                    behaviorRules.qrFollowUpEnabled ? 'text-[#16A34A]' : 'text-slate-400'
                  }`}
                >
                  {behaviorRules.qrFollowUpEnabled ? 'ON' : 'OFF'}
                </span>
              </div>
              <p className="text-[11px] text-slate-600 leading-relaxed">
                Scanner bhejne ke baad payment na aaye to customer ko pyaar se follow-up poochega.
              </p>
            </button>
            <div className="flex items-center justify-between gap-2 pt-1 border-t border-slate-200/80">
              <select
                value={behaviorRules.qrFollowUpDelayMinutes}
                disabled={savingBehavior}
                onChange={(e) => void handleDelayChange(Number(e.target.value))}
                className="px-2 py-1 text-[11px] bg-white border border-slate-200 rounded-md"
              >
                <option value={5}>5 min baad</option>
                <option value={15}>15 min baad</option>
                <option value={30}>30 min baad</option>
                <option value={60}>60 min baad</option>
              </select>
              <button
                type="button"
                disabled={runningFollowups}
                onClick={() => void handleRunPendingFollowups()}
                className="text-[11px] font-medium text-[#0284C7] hover:underline whitespace-nowrap disabled:opacity-50"
              >
                {runningFollowups ? 'Sending...' : 'Send Reminders Now'}
              </button>
            </div>
          </div>

          <button
            type="button"
            disabled={savingBehavior}
            onClick={() => void handleToggleBehavior('singlePendingRequestOnly')}
            className="text-left p-4 rounded-xl border border-slate-200 bg-slate-50/70 hover:bg-slate-50 transition-colors space-y-2"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-900">
                1 Pending Request Lock
              </span>
              <span
                className={`text-[11px] font-mono font-semibold ${
                  behaviorRules.singlePendingRequestOnly ? 'text-[#16A34A]' : 'text-slate-400'
                }`}
              >
                {behaviorRules.singlePendingRequestOnly ? 'ON' : 'OFF'}
              </span>
            </div>
            <p className="text-[11px] text-slate-600 leading-relaxed">
              Ek payment verification pending ho to dusri request block rahegi jab tak aap Approve/Reject na karein.
            </p>
          </button>

          <button
            type="button"
            disabled={savingBehavior}
            onClick={() => void handleToggleBehavior('requireUtrWithScreenshot')}
            className="text-left p-4 rounded-xl border border-slate-200 bg-slate-50/70 hover:bg-slate-50 transition-colors space-y-2"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-900">
                Screenshot + 12-Digit UTR
              </span>
              <span
                className={`text-[11px] font-mono font-semibold ${
                  behaviorRules.requireUtrWithScreenshot ? 'text-[#16A34A]' : 'text-slate-400'
                }`}
              >
                {behaviorRules.requireUtrWithScreenshot ? 'ON' : 'OFF'}
              </span>
            </div>
            <p className="text-[11px] text-slate-600 leading-relaxed">
              Agar photo me UTR na dikhe to customer se 12-digit UTR / Reference ID mangega.
            </p>
          </button>

          <button
            type="button"
            disabled={savingBehavior}
            onClick={() => void handleToggleBehavior('trackApprovedCustomers')}
            className="text-left p-4 rounded-xl border border-slate-200 bg-slate-50/70 hover:bg-slate-50 transition-colors space-y-2"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-900">
                Approved Buyer Memory
              </span>
              <span
                className={`text-[11px] font-mono font-semibold ${
                  behaviorRules.trackApprovedCustomers ? 'text-[#16A34A]' : 'text-slate-400'
                }`}
              >
                {behaviorRules.trackApprovedCustomers ? 'ON' : 'OFF'}
              </span>
            </div>
            <p className="text-[11px] text-slate-600 leading-relaxed">
              Approve hone ke baad customer ka status save rahega aur Hosting / License Key guide dega.
            </p>
          </button>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 pt-1">
          <label className="block space-y-1.5">
            <span className="text-xs font-medium text-slate-700">
              Approved Customer — Hosting Guide
            </span>
            <textarea
              rows={3}
              maxLength={1200}
              value={hostingGuideDraft}
              onChange={(e) => setHostingGuideDraft(e.target.value)}
              className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0284C7]/25 focus:border-[#0284C7] leading-relaxed"
            />
          </label>

          <label className="block space-y-1.5">
            <span className="text-xs font-medium text-slate-700">
              Approved Customer — License Key Guide
            </span>
            <textarea
              rows={3}
              maxLength={1200}
              value={licenseGuideDraft}
              onChange={(e) => setLicenseGuideDraft(e.target.value)}
              className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0284C7]/25 focus:border-[#0284C7] leading-relaxed"
            />
          </label>
        </div>

        <div className="flex justify-end">
          <button
            type="button"
            disabled={savingBehavior}
            onClick={() => void handleSaveGuides()}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-[#0284C7] hover:bg-[#0369A1] disabled:opacity-50 rounded-lg whitespace-nowrap"
          >
            <Save className="w-3.5 h-3.5" />
            {savingBehavior ? 'Saving...' : 'Save Post-Approval Guides'}
          </button>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 pt-4 border-t border-slate-200">
          {/* Custom Workflow Rules */}
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-xs font-semibold text-slate-800 uppercase tracking-wide">
                Custom Workflow Rules ({behaviorRules.customWorkflowRules.length})
              </h3>
            </div>

            {behaviorRules.customWorkflowRules.length > 0 && (
              <div className="space-y-2 max-h-48 overflow-y-auto">
                {behaviorRules.customWorkflowRules.map((rule, idx) => (
                  <div
                    key={`${idx}_${rule.slice(0, 16)}`}
                    className="flex items-start justify-between gap-3 px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg"
                  >
                    <span className="text-xs text-slate-700 leading-relaxed">{rule}</span>
                    <button
                      type="button"
                      disabled={savingBehavior}
                      onClick={() => void handleRemoveWorkflowRule(idx)}
                      className="p-1 text-slate-400 hover:text-[#DC2626] shrink-0"
                      aria-label="Remove workflow rule"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}

            <div className="flex gap-2">
              <input
                type="text"
                value={newWorkflowRule}
                onChange={(e) => setNewWorkflowRule(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    void handleAddWorkflowRule();
                  }
                }}
                placeholder="Manual rule likhein..."
                className="flex-1 min-w-0 px-3 py-1.5 text-xs bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0284C7]/25 focus:border-[#0284C7]"
              />
              <button
                type="button"
                disabled={!newWorkflowRule.trim() || savingBehavior}
                onClick={() => void handleAddWorkflowRule()}
                className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200/80 disabled:opacity-50 rounded-lg whitespace-nowrap shrink-0"
              >
                <Plus className="w-3.5 h-3.5" />
                Add
              </button>
            </div>
          </div>

          {/* Learned Training Notes */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-xs font-semibold text-slate-800 uppercase tracking-wide">
                Daily Learned Notes ({config.profile.trainingNotes.length}/2000)
              </h3>
              <button
                type="button"
                disabled={savingRules}
                onClick={() => void handleSaveRulesClick()}
                className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-[#0284C7] hover:bg-sky-50 rounded-md disabled:opacity-50"
              >
                <Save className="w-3.5 h-3.5" />
                {savingRules ? 'Syncing...' : 'Sync Notes'}
              </button>
            </div>
            <textarea
              rows={5}
              maxLength={2000}
              value={config.profile.trainingNotes}
              onChange={(e) => onUpdateProfile({ trainingNotes: e.target.value })}
              placeholder="AI Engineer se seekhe saare instructions yahan save hote hain..."
              className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0284C7]/25 focus:border-[#0284C7] leading-relaxed"
            />
          </div>
        </div>
      </section>

      {/* Recent AI Training History */}
      <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-base font-semibold text-slate-900">
            Recent AI Training &amp; Fix History
          </h2>
          <span className="text-xs font-mono tabular-nums text-slate-500">
            {logs.length} updates
          </span>
        </div>

        {logs.length === 0 ? (
          <p className="text-xs text-slate-500 py-3">
            Abhi tak koi AI update nahi hua. Upar AI Bot Engineer se apna pehla change bolkar ya screenshot bhejkar try karein.
          </p>
        ) : (
          <div className="divide-y divide-slate-200">
            {logs.slice(0, 12).map((entry) => (
              <div key={entry.id} className="py-3 first:pt-0 last:pb-0 space-y-1">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-slate-800">
                    {getLogSourceLabel(entry.source)}
                    {' · '}
                    <span className="font-mono font-normal text-slate-500">
                      {entry.extractedCount} changes
                    </span>
                  </span>
                  <span className="text-[11px] font-mono tabular-nums text-slate-400">
                    {formatDateTime(entry.createdAt)}
                  </span>
                </div>
                <p className="text-xs text-slate-600 leading-relaxed">
                  {entry.transcriptOrSummary}
                </p>
                {entry.learnedStyle && (
                  <p className="text-xs text-[#0369A1] leading-relaxed">
                    Applied: {entry.learnedStyle}
                  </p>
                )}
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
