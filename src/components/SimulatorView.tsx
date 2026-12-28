import {
  AlertCircle,
  CheckCircle2,
  CreditCard,
  ExternalLink,
  ImagePlus,
  Mic,
  RotateCcw,
  Send,
  Square,
  Volume2,
  XCircle,
} from 'lucide-react';
import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import type {
  BotConfigPayload,
  BotProfile,
  ChatTurn,
  CustomerLead,
  PaymentApprovalRequest,
  ReplyLanguage,
} from '../types/bot.ts';
import { authFetch } from '../lib/adminAuth.ts';
import { AuthImage } from './AuthImage.tsx';
import { BotAvatar } from './BotAvatar.tsx';

interface SimulatorViewProps {
  config: BotConfigPayload;
  pendingPayments: PaymentApprovalRequest[];
  onUpdateProfile: (patch: Partial<BotProfile>) => void;
  onLeadCaptured: (lead: CustomerLead) => void;
  onPaymentCreated: (req: PaymentApprovalRequest) => void;
  onReviewPayment: (
    requestId: string,
    decision: 'approved' | 'rejected',
  ) => Promise<{ deliveryTurn?: ChatTurn } | void>;
}

const SAMPLE_CUSTOMER_MESSAGES = [
  { label: 'Hack dega ya nhi?', text: 'Hack dega ya nhi' },
  { label: 'Monthly plan / QR do', text: 'Theek hai bhai mujhe Monthly VIP plan de do, QR scanner bhejo.' },
  { label: 'Send 12-Digit UTR', text: 'Ye raha mera UTR 412345678901' },
  { label: 'Hosting ke baad aur process?', text: 'Bhai app mil gaya, hosting ke baad bhi koi process hai kya?' },
  { label: 'License key final hai?', text: 'Bhai license key final step hai na? Uske baad chal jayega?' },
];

function formatClock(iso: string): string {
  try {
    return new Date(iso).toLocaleTimeString('en-IN', {
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return '';
  }
}

export function SimulatorView({
  config,
  pendingPayments,
  onUpdateProfile,
  onLeadCaptured,
  onPaymentCreated,
  onReviewPayment,
}: SimulatorViewProps) {
  const [sessionId, setSessionId] = useState(() => `s_${Date.now()}`);
  const [selectedPlan, setSelectedPlan] = useState('');
  const [messages, setMessages] = useState<ChatTurn[]>(() => [
    {
      id: 'welcome_init',
      role: 'bot',
      text: config.profile.welcomeMessage,
      timestamp: new Date().toISOString(),
    },
  ]);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [isRecordingVoice, setIsRecordingVoice] = useState(false);
  const [voiceSeconds, setVoiceSeconds] = useState(0);
  const [reviewingId, setReviewingId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const voiceChunksRef = useRef<Blob[]>([]);
  const voiceStreamRef = useRef<MediaStream | null>(null);
  const voiceTimerRef = useRef<number | null>(null);

  const currentLeadId = `sim_${sessionId}`;
  const sessionPendingPayment = pendingPayments.find(
    (p) => p.leadId === currentLeadId && p.status === 'pending',
  );

  useEffect(() => {
    setMessages((prev) => {
      if (prev.length === 1 && prev[0].id === 'welcome_init') {
        return [{ ...prev[0], text: config.profile.welcomeMessage }];
      }
      return prev;
    });
  }, [config.profile.welcomeMessage]);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [messages, sending]);

  useEffect(() => {
    return () => {
      if (voiceTimerRef.current) window.clearInterval(voiceTimerRef.current);
      if (voiceStreamRef.current) {
        voiceStreamRef.current.getTracks().forEach((t) => t.stop());
      }
    };
  }, []);

  async function sendToBot(text: string) {
    const cleanText = text.trim();
    if (!cleanText || sending) return;

    setErrorMsg(null);
    const now = new Date().toISOString();
    const customerTurn: ChatTurn = {
      id: `cust_${Date.now()}`,
      role: 'customer',
      text: cleanText,
      timestamp: now,
    };

    setMessages((prev) => [...prev, customerTurn]);
    setInput('');
    setSending(true);

    try {
      const res = await authFetch('/api/bot/simulate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message: cleanText,
          sessionId,
          customerName: 'Test Customer',
          history: messages.slice(-10).map((m) => ({ role: m.role, text: m.text })),
          config,
        }),
      });

      const data = (await res.json()) as {
        botTurn?: ChatTurn;
        selectedPlan?: string;
        lead?: CustomerLead;
        createdPaymentRequest?: PaymentApprovalRequest;
        error?: string;
      };

      if (!res.ok || !data.botTurn) {
        throw new Error(data.error || 'Bot reply failed. Please try again.');
      }

      if (data.selectedPlan) setSelectedPlan(data.selectedPlan);
      setMessages((prev) => [...prev, data.botTurn!]);
      if (data.createdPaymentRequest) onPaymentCreated(data.createdPaymentRequest);
      if (data.lead) onLeadCaptured(data.lead);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to reach bot engine.');
    } finally {
      setSending(false);
    }
  }

  async function sendPaymentScreenshot(dataUrl?: string) {
    if (sending) return;
    setErrorMsg(null);
    setSending(true);
    try {
      const res = await authFetch('/api/bot/simulate-payment', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sessionId,
          customerName: 'Test Customer',
          planTitle: selectedPlan,
          note: 'Payment kar diya bhai, ye raha screenshot. Check kar lo.',
          dataUrl: dataUrl || '',
          config,
        }),
      });
      const data = (await res.json()) as {
        status?:
          | 'blocked_duplicate'
          | 'blocked_rejected'
          | 'invalid_screenshot'
          | 'awaiting_utr'
          | 'submitted';
        request?: PaymentApprovalRequest;
        customerTurn?: ChatTurn;
        botAckTurn?: ChatTurn;
        lead?: CustomerLead;
        error?: string;
      };
      if (!res.ok || !data.customerTurn || !data.botAckTurn) {
        throw new Error(data.error || 'Could not send payment screenshot.');
      }

      setMessages((prev) => [...prev, data.customerTurn!, data.botAckTurn!]);
      if (data.request) onPaymentCreated(data.request);
      if (data.lead) onLeadCaptured(data.lead);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Screenshot send failed.');
    } finally {
      setSending(false);
    }
  }

  function handleFileChange(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        void sendPaymentScreenshot(reader.result);
      }
    };
    reader.readAsDataURL(file);
  }

  async function sendVoiceNoteDataUrl(dataUrl: string) {
    setSending(true);
    setErrorMsg(null);
    try {
      const res = await authFetch('/api/bot/simulate-voice', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          dataUrl,
          sessionId,
          customerName: 'Test Customer',
          history: messages.slice(-10).map((m) => ({ role: m.role, text: m.text })),
          config,
        }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        customerTurn?: ChatTurn;
        botTurn?: ChatTurn;
        selectedPlan?: string;
        lead?: CustomerLead;
        error?: string;
      };
      if (!res.ok || !data.customerTurn || !data.botTurn) {
        throw new Error(data.error || 'Voice message samajh nahi aaya, dobara try karein.');
      }
      if (data.selectedPlan) setSelectedPlan(data.selectedPlan);
      setMessages((prev) => [...prev, data.customerTurn!, data.botTurn!]);
      if (data.lead) onLeadCaptured(data.lead);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Voice note send failed.');
    } finally {
      setSending(false);
    }
  }

  async function handleToggleCustomerVoice() {
    if (isRecordingVoice) {
      if (voiceTimerRef.current) {
        window.clearInterval(voiceTimerRef.current);
        voiceTimerRef.current = null;
      }
      setIsRecordingVoice(false);
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
        mediaRecorderRef.current.stop();
      }
      return;
    }

    if (sending) return;
    setErrorMsg(null);
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      setErrorMsg('Browser microphone available nahi hai.');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      voiceStreamRef.current = stream;
      const mimeCandidates = ['audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus', 'audio/mp4'];
      const chosenMime = mimeCandidates.find((m) => MediaRecorder.isTypeSupported(m)) || '';
      const recorder = chosenMime
        ? new MediaRecorder(stream, { mimeType: chosenMime })
        : new MediaRecorder(stream);

      voiceChunksRef.current = [];
      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) voiceChunksRef.current.push(ev.data);
      };
      recorder.onstop = () => {
        const chunks = voiceChunksRef.current;
        if (voiceStreamRef.current) {
          voiceStreamRef.current.getTracks().forEach((t) => t.stop());
          voiceStreamRef.current = null;
        }
        if (chunks.length === 0) return;
        const blob = new Blob(chunks, { type: recorder.mimeType || 'audio/webm' });
        const reader = new FileReader();
        reader.onload = () => {
          if (typeof reader.result === 'string') {
            void sendVoiceNoteDataUrl(reader.result);
          }
        };
        reader.readAsDataURL(blob);
      };

      mediaRecorderRef.current = recorder;
      recorder.start();
      setVoiceSeconds(0);
      setIsRecordingVoice(true);
      voiceTimerRef.current = window.setInterval(() => {
        setVoiceSeconds((s) => s + 1);
      }, 1000);
    } catch {
      setErrorMsg('Microphone permission allow karein customer voice test karne ke liye.');
    }
  }

  async function handleOwnerDecision(requestId: string, decision: 'approved' | 'rejected') {
    setReviewingId(requestId);
    try {
      const res = await onReviewPayment(requestId, decision);
      if (res && res.deliveryTurn) {
        setMessages((prev) => [...prev, res.deliveryTurn!]);
      }
    } finally {
      setReviewingId(null);
    }
  }

  function handleReset() {
    setSessionId(`s_${Date.now()}`);
    setSelectedPlan('');
    setErrorMsg(null);
    setMessages([
      {
        id: 'welcome_init',
        role: 'bot',
        text: config.profile.welcomeMessage,
        timestamp: new Date().toISOString(),
      },
    ]);
  }

  return (
    <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
      {/* Left 7 columns: Pure Human-Style Telegram DM Preview (ZERO bot option buttons!) */}
      <section className="xl:col-span-7 bg-white border border-slate-200 rounded-xl overflow-hidden flex flex-col h-[700px]">
        {/* Chat Header */}
        <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between gap-4 bg-white">
          <div className="flex items-center gap-3 min-w-0">
            <BotAvatar name={config.profile.botName} size="md" />
            <div className="min-w-0">
              <h2 className="text-sm font-semibold text-slate-900 truncate">
                {config.profile.botName}
              </h2>
              <p className="text-xs text-slate-500 truncate">
                Human AI Seller Mode · Zero Menu Buttons · Direct Chat
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={handleReset}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 hover:text-slate-900 bg-slate-100 hover:bg-slate-200/80 rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            Reset Chat
          </button>
        </div>

        {/* Message Stream */}
        <div
          ref={scrollRef}
          className="flex-1 overflow-y-auto px-5 py-5 space-y-3.5 bg-[#EEF4F8]"
        >
          {messages.map((turn) => {
            const isCustomer = turn.role === 'customer';
            return (
              <div
                key={turn.id}
                className={`flex flex-col ${isCustomer ? 'items-end' : 'items-start'}`}
              >
                <div
                  className={`max-w-[85%] rounded-2xl px-4 py-3 text-sm leading-relaxed whitespace-pre-wrap break-words space-y-2.5 ${
                    isCustomer
                      ? 'bg-[#0284C7] text-white rounded-br-sm'
                      : turn.attachmentType === 'app_delivery'
                        ? 'bg-[#F0FDF4] text-slate-900 border border-emerald-300 rounded-bl-sm'
                        : 'bg-white text-slate-900 border border-slate-200/90 rounded-bl-sm'
                  }`}
                >
                  {turn.imageUrl && (
                    <div className="rounded-lg overflow-hidden border border-slate-200 bg-white">
                      <AuthImage
                        src={turn.imageUrl}
                        alt={turn.imageCaption || 'Attachment'}
                        referrerPolicy="no-referrer"
                        className="max-h-64 w-full object-contain bg-white"
                      />
                      {turn.imageCaption && (
                        <p className="px-3 py-1.5 text-[11px] font-mono text-slate-600 bg-slate-50 border-t border-slate-200">
                          {turn.imageCaption}
                        </p>
                      )}
                    </div>
                  )}

                  {turn.attachmentType === 'voice_note' && (
                    <div
                      className={`flex items-center gap-1.5 text-[11px] font-medium ${
                        isCustomer ? 'text-sky-100' : 'text-slate-500'
                      }`}
                    >
                      <Volume2 className="w-3.5 h-3.5 shrink-0" />
                      <span>Customer Voice Note · Transcribed</span>
                    </div>
                  )}

                  {turn.attachmentType === 'app_delivery' && (
                    <div className="flex items-center gap-1.5 text-xs font-semibold text-[#16A34A]">
                      <CheckCircle2 className="w-4 h-4 shrink-0" />
                      <span>Payment Approved · App Delivered Automatically</span>
                    </div>
                  )}

                  <div>{turn.voiceTranscript || turn.text}</div>

                  {!isCustomer && turn.attachmentType === 'scanner' && turn.paymentButton && (
                    <div className="pt-1 space-y-1">
                      <a
                        href={turn.paymentButton.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-semibold text-white bg-[#16A34A] hover:bg-[#15803D] rounded-lg transition-colors shadow-xs"
                      >
                        <CreditCard className="w-4 h-4 shrink-0" />
                        <span>{turn.paymentButton.label}</span>
                        <ExternalLink className="w-3.5 h-3.5 opacity-85 shrink-0" />
                      </a>
                      <p className="text-[10px] text-slate-500 text-center">
                        PhonePe, GPay, Paytm ya koi bhi UPI app seedha khulega — apna amount khud daalkar pay karein (koi note nahi)
                      </p>
                    </div>
                  )}

                  <div
                    className={`text-[11px] text-right font-mono tabular-nums ${
                      isCustomer ? 'text-sky-100' : 'text-slate-400'
                    }`}
                  >
                    {formatClock(turn.timestamp)}
                  </div>
                </div>
              </div>
            );
          })}

          {sending && (
            <div className="flex items-start">
              <div className="bg-white border border-slate-200 rounded-2xl rounded-bl-sm px-4 py-2.5 text-xs text-slate-500">
                typing...
              </div>
            </div>
          )}

          {errorMsg && (
            <div className="flex items-center gap-2 px-3.5 py-2.5 text-xs text-[#DC2626] bg-red-50 border border-red-200 rounded-lg">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{errorMsg}</span>
            </div>
          )}
        </div>

        {/* Sample Customer Messages + Quick Screenshot Test */}
        <div className="px-4 py-2.5 border-t border-slate-200 bg-slate-50/80 flex items-center gap-2 overflow-x-auto">
          <span className="text-xs text-slate-500 whitespace-nowrap shrink-0">
            Customer try:
          </span>
          {SAMPLE_CUSTOMER_MESSAGES.map((item) => (
            <button
              key={item.label}
              type="button"
              disabled={sending}
              onClick={() => void sendToBot(item.text)}
              className="px-2.5 py-1 text-xs font-medium text-slate-700 bg-white hover:bg-slate-100 border border-slate-200 rounded-md transition-colors whitespace-nowrap shrink-0 disabled:opacity-50"
            >
              {item.label}
            </button>
          ))}
          <button
            type="button"
            disabled={sending}
            onClick={() => void sendPaymentScreenshot()}
            className="px-2.5 py-1 text-xs font-medium text-[#0369A1] bg-sky-50 hover:bg-sky-100 border border-sky-200 rounded-md transition-colors whitespace-nowrap shrink-0 disabled:opacity-50"
          >
            Send Payment Screenshot
          </button>
        </div>

        {/* Chat Input Bar with Screenshot Upload */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void sendToBot(input);
          }}
          className="px-4 py-3 border-t border-slate-200 bg-white flex items-center gap-2"
        >
          <input
            ref={fileInputRef}
            type="file"
            accept="image/png,image/jpeg,image/webp"
            onChange={handleFileChange}
            className="hidden"
          />
          <button
            type="button"
            disabled={sending || isRecordingVoice}
            onClick={() => fileInputRef.current?.click()}
            title="Customer sends payment screenshot"
            aria-label="Send payment screenshot"
            className="p-2.5 text-slate-600 hover:text-[#0284C7] hover:bg-slate-100 border border-slate-200 rounded-lg transition-colors shrink-0 disabled:opacity-50"
          >
            <ImagePlus className="w-4 h-4" />
          </button>

          <button
            type="button"
            disabled={sending}
            onClick={() => void handleToggleCustomerVoice()}
            title={isRecordingVoice ? 'Stop & send voice note' : 'Test customer voice note'}
            aria-label={isRecordingVoice ? 'Stop and send voice note' : 'Record customer voice note'}
            className={`inline-flex items-center gap-1.5 px-2.5 py-2.5 border rounded-lg transition-colors shrink-0 disabled:opacity-50 ${
              isRecordingVoice
                ? 'bg-[#DC2626] text-white border-[#DC2626]'
                : 'text-slate-600 hover:text-[#0284C7] hover:bg-slate-100 border-slate-200'
            }`}
          >
            {isRecordingVoice ? (
              <>
                <Square className="w-3.5 h-3.5 fill-current" />
                <span className="text-xs font-mono tabular-nums">
                  {String(Math.floor(voiceSeconds / 60)).padStart(2, '0')}:
                  {String(voiceSeconds % 60).padStart(2, '0')}
                </span>
              </>
            ) : (
              <Mic className="w-4 h-4" />
            )}
          </button>

          <input
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder={
              isRecordingVoice
                ? 'Customer voice note record ho raha hai... stop dabakar bhejein'
                : 'Customer ki tarah kuch bhi likhein ya mic se voice bhejein...'
            }
            disabled={isRecordingVoice}
            className="flex-1 min-w-0 px-3.5 py-2.5 text-sm bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0284C7]/25 focus:border-[#0284C7] focus:bg-white transition-colors disabled:opacity-60"
          />
          <button
            type="submit"
            disabled={sending || !input.trim()}
            className="inline-flex items-center gap-1.5 px-4 py-2.5 text-sm font-medium text-white bg-[#0284C7] hover:bg-[#0369A1] disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            <Send className="w-4 h-4" />
            Send
          </button>
        </form>
      </section>

      {/* Right 5 columns: Live Owner Approval Alert + Owner Human Persona Controls */}
      <div className="xl:col-span-5 space-y-6">
        {/* Live Payment Verification Box when customer sends a screenshot */}
        {sessionPendingPayment && (
          <section className="bg-white border border-amber-300 rounded-xl p-5 space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">
                  Owner Approval Needed (पेमेंट चेक करें)
                </h3>
                <p className="mt-0.5 text-xs text-slate-600">
                  {sessionPendingPayment.customerName} ne{' '}
                  <strong>{sessionPendingPayment.planTitle}</strong> ka screenshot aur UTR bheja hai.
                </p>
                {sessionPendingPayment.utrNumber && (
                  <p className="mt-1 text-xs font-mono tabular-nums text-slate-900">
                    UTR / Ref ID: <strong>{sessionPendingPayment.utrNumber}</strong>
                  </p>
                )}
              </div>
              <span className="text-xs font-semibold text-[#D97706] whitespace-nowrap">
                Pending
              </span>
            </div>

            <div className="rounded-lg overflow-hidden border border-slate-200 bg-slate-50">
              <AuthImage
                src={sessionPendingPayment.screenshotUrl}
                alt="Customer payment screenshot"
                referrerPolicy="no-referrer"
                className="max-h-44 w-full object-contain"
              />
            </div>

            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                disabled={reviewingId === sessionPendingPayment.id}
                onClick={() => void handleOwnerDecision(sessionPendingPayment.id, 'rejected')}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-[#DC2626] bg-white hover:bg-red-50 border border-red-200 rounded-lg transition-colors whitespace-nowrap disabled:opacity-50"
              >
                <XCircle className="w-3.5 h-3.5" />
                Reject
              </button>
              <button
                type="button"
                disabled={reviewingId === sessionPendingPayment.id}
                onClick={() => void handleOwnerDecision(sessionPendingPayment.id, 'approved')}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-[#16A34A] hover:bg-[#15803D] rounded-lg transition-colors whitespace-nowrap disabled:opacity-50"
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
                {reviewingId === sessionPendingPayment.id
                  ? 'Delivering...'
                  : 'Approve & Send App'}
              </button>
            </div>
          </section>
        )}

        {/* Human Persona & Style Controls */}
        <aside className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
          <div>
            <h3 className="text-base font-semibold text-slate-900">
              Human Seller Style (बिल्कुल मेरे जैसा बात करे)
            </h3>
            <p className="mt-1 text-xs text-slate-500">
              Koi robotic button ya menu nahi — AI seedha aapki tarah natural Hinglish/Hindi me baat karega aur deal close karega.
            </p>
          </div>

          <div className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <label className="block space-y-1.5">
                <span className="text-xs font-medium text-slate-700">Your Chat Name</span>
                <input
                  type="text"
                  maxLength={80}
                  value={config.profile.botName}
                  onChange={(e) => onUpdateProfile({ botName: e.target.value })}
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0284C7]/25 focus:border-[#0284C7]"
                />
              </label>
              <label className="block space-y-1.5">
                <span className="text-xs font-medium text-slate-700">Predictor Name</span>
                <input
                  type="text"
                  maxLength={100}
                  value={config.profile.productName}
                  onChange={(e) => onUpdateProfile({ productName: e.target.value })}
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0284C7]/25 focus:border-[#0284C7]"
                />
              </label>
            </div>

            <div className="space-y-1.5">
              <span className="text-xs font-medium text-slate-700 block">
                Reply Language (भाषा)
              </span>
              <div className="grid grid-cols-3 gap-1 p-1 bg-slate-100 rounded-lg">
                {(
                  [
                    { id: 'hinglish', label: 'Hinglish' },
                    { id: 'hindi', label: 'हिंदी' },
                    { id: 'english', label: 'English' },
                  ] as Array<{ id: ReplyLanguage; label: string }>
                ).map((lang) => (
                  <button
                    key={lang.id}
                    type="button"
                    onClick={() => onUpdateProfile({ replyLanguage: lang.id })}
                    className={`py-1.5 px-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                      config.profile.replyLanguage === lang.id
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {lang.label}
                  </button>
                ))}
              </div>
            </div>

            <label className="block space-y-1.5">
              <span className="text-xs font-medium text-slate-700">
                Owner Talking Persona (आप कैसे बात करते हैं?)
              </span>
              <textarea
                rows={4}
                maxLength={800}
                value={config.profile.ownerPersona}
                onChange={(e) => onUpdateProfile({ ownerPersona: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0284C7]/25 focus:border-[#0284C7] leading-relaxed"
              />
            </label>

            <label className="block space-y-1.5">
              <span className="text-xs font-medium text-slate-700">
                First Greeting (जब कस्टमर पहली बार आए)
              </span>
              <textarea
                rows={2}
                maxLength={1000}
                value={config.profile.welcomeMessage}
                onChange={(e) => onUpdateProfile({ welcomeMessage: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0284C7]/25 focus:border-[#0284C7] leading-relaxed"
              />
            </label>
          </div>
        </aside>
      </div>
    </div>
  );
}
