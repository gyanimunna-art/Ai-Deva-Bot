import {
  Check,
  CheckCircle2,
  Copy,
  Download,
  Globe,
  Loader2,
  Radio,
  RefreshCw,
  Terminal,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import { authFetch } from '../lib/adminAuth.ts';
import { generateAdminPanelHtml, generateHopWebLauncherHtml } from '../lib/adminHtmlGenerator.ts';
import { generateNodeBotCode, generatePythonBotCode } from '../lib/codeGenerator.ts';
import type { BotConfigPayload, LiveBotStatus } from '../types/bot.ts';

interface DeployCodeViewProps {
  config: BotConfigPayload;
  status: LiveBotStatus | null;
  onRefreshStatus: () => void;
  onNotify?: (msg: string) => void;
}

type CodeLang = 'python' | 'nodejs' | 'admin_html' | 'hopweb_launcher';

export function DeployCodeView({
  config,
  status,
  onRefreshStatus,
  onNotify,
}: DeployCodeViewProps) {
  const [lang, setLang] = useState<CodeLang>('admin_html');
  const [copied, setCopied] = useState(false);
  const [webhookBusy, setWebhookBusy] = useState(false);
  const [webhookError, setWebhookError] = useState<string | null>(null);

  const detectedOrigin =
    typeof window !== 'undefined' ? window.location.origin : '';
  const isPreviewUrl = /ais-dev-/i.test(detectedOrigin);
  const [customBaseUrl, setCustomBaseUrl] = useState(
    isPreviewUrl ? 'https://ai-deva-bot.onrender.com' : detectedOrigin,
  );

  const code = useMemo(() => {
    const targetUrl = (customBaseUrl || detectedOrigin || 'https://ai-deva-bot.onrender.com').trim();
    if (lang === 'hopweb_launcher') {
      return generateHopWebLauncherHtml(targetUrl);
    }
    if (lang === 'admin_html') {
      return generateAdminPanelHtml(targetUrl);
    }
    return lang === 'python'
      ? generatePythonBotCode(config)
      : generateNodeBotCode(config);
  }, [config, customBaseUrl, detectedOrigin, lang]);

  const filename =
    lang === 'hopweb_launcher'
      ? 'hopweb_launcher.html'
      : lang === 'admin_html'
        ? 'admin_panel.html'
        : lang === 'python'
          ? 'predictor_bot.py'
          : 'predictor_bot.mjs';

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  }

  function handleDownload() {
    const blob = new Blob([code], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  async function handleEnableWebhook() {
    const targetUrl = (customBaseUrl || detectedOrigin).trim();
    if (!targetUrl || webhookBusy) return;
    setWebhookBusy(true);
    setWebhookError(null);
    try {
      const res = await authFetch('/api/bot/webhook/enable', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ baseUrl: targetUrl }),
      });
      const data = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok || !data.ok) {
        throw new Error(data.error || 'Webhook enable failed.');
      }
      onRefreshStatus();
      onNotify?.('24/7 Webhook Mode ON ho gaya! Ab bot sone ke baad bhi turant wake up hokar reply karega.');
    } catch (err) {
      setWebhookError(err instanceof Error ? err.message : 'Webhook setup failed.');
    } finally {
      setWebhookBusy(false);
    }
  }

  async function handleDisableWebhook() {
    if (webhookBusy) return;
    setWebhookBusy(true);
    setWebhookError(null);
    try {
      const res = await authFetch('/api/bot/webhook/disable', { method: 'POST' });
      const data = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok || !data.ok) {
        throw new Error(data.error || 'Webhook disable failed.');
      }
      onRefreshStatus();
      onNotify?.('Live Polling mode dobara chalu ho gaya.');
    } catch (err) {
      setWebhookError(err instanceof Error ? err.message : 'Failed to switch mode.');
    } finally {
      setWebhookBusy(false);
    }
  }

  return (
    <div className="space-y-6">
      {/* Option 1: Built-In Live Telegram Bot Connection + 24/7 Auto-Wakeup Webhook */}
      <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1">
            <h2 className="text-base font-semibold text-slate-900">
              Option 1: Direct Live Human-AI Bot (24/7 Auto-Wakeup Webhook)
            </h2>
            <p className="text-xs text-slate-500">
              Bina GitHub ke seedha AI Studio ke Publish button se live karein aur 24/7 Webhook ON kar dein — jab bhi customer message karega, bot turant wake up hokar reply dega.
            </p>
          </div>
          <button
            type="button"
            onClick={onRefreshStatus}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200/70 rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Check Status
          </button>
        </div>

        {/* Status Summary Row */}
        <div className="p-4 bg-slate-50 border border-slate-200 rounded-lg flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            {status?.connected ? (
              <CheckCircle2 className="w-5 h-5 text-[#16A34A] shrink-0" />
            ) : (
              <Radio className="w-5 h-5 text-[#D97706] shrink-0" />
            )}
            <div>
              <p className="text-sm font-semibold text-slate-900">
                {status?.connected
                  ? `Connected on Telegram (${status.botUsername ?? status.botFirstName ?? 'Active'}) · ${
                      status.webhookEnabled ? '24/7 Webhook Active' : 'Preview Polling Active'
                    }`
                  : status?.tokenConfigured
                    ? 'Telegram Token Detected — Connecting'
                    : 'Telegram Bot Token Pending'}
              </p>
              <p className="text-xs text-slate-600">
                {status?.connected
                  ? `Messages handled: ${status.handledTelegramMessages} · Owner Telegram alerts: ${
                      status.ownerChatConfigured ? 'Active' : 'Dashboard Only'
                    }`
                  : status?.lastError
                    ? `Connection note: ${status.lastError}`
                    : 'Settings > Secrets me TELEGRAM_BOT_TOKEN (aur optional OWNER_TELEGRAM_CHAT_ID) add karein.'}
              </p>
            </div>
          </div>
          <div className="text-xs text-slate-500 font-mono tabular-nums">
            Scanner: {status?.hasCustomScanner ? 'Custom QR Uploaded' : 'Default UPI Preview'}
          </div>
        </div>

        {/* 24/7 Auto-Wakeup & Zero-Sleep Solution */}
        <div className="p-4 rounded-xl border border-sky-200/90 bg-sky-50/60 space-y-3">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="space-y-1">
              <div className="flex items-center gap-2 text-xs font-semibold text-slate-900">
                <Globe className="w-4 h-4 text-[#0284C7]" />
                <span>Offline Jane Par Reply Kyu Ruk Jata Tha &amp; 24/7 Permanent Fix</span>
              </div>
              <p className="text-xs text-slate-700 leading-relaxed">
                <strong>Asli wajah:</strong> Jab aap AI Studio ka Preview band karke offline jaate hain, to yeh temporary preview server sleep ho jata hai. Agar aapka AI Studio 2-app Publish limit full ho gaya hai, to neeche diya <strong>Free Forever GitHub + Render + UptimeRobot</strong> tarika 100% free aur 24 ghante non-stop chalta hai — aur Pay Now UPI button bhi isi public URL se chalta hai!
              </p>
            </div>
          </div>

          <div className="flex flex-col sm:flex-row gap-2.5">
            <input
              type="url"
              value={customBaseUrl}
              onChange={(e) => setCustomBaseUrl(e.target.value)}
              placeholder={
                isPreviewUrl
                  ? 'Apna Published ya Render URL (https://your-bot.onrender.com) yahan daalein'
                  : detectedOrigin
              }
              className="flex-1 min-w-0 px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0284C7]/25 focus:border-[#0284C7]"
            />
            {status?.webhookEnabled ? (
              <button
                type="button"
                disabled={webhookBusy}
                onClick={() => void handleDisableWebhook()}
                className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-medium text-slate-800 bg-white hover:bg-slate-100 border border-slate-300 rounded-lg whitespace-nowrap shrink-0 disabled:opacity-50"
              >
                {webhookBusy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                Switch Back to Polling
              </button>
            ) : (
              <button
                type="button"
                disabled={webhookBusy || !customBaseUrl.trim()}
                onClick={() => void handleEnableWebhook()}
                className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-[#0284C7] hover:bg-[#0369A1] rounded-lg whitespace-nowrap shrink-0 disabled:opacity-50"
              >
                {webhookBusy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                Enable 24/7 Webhook Mode
              </button>
            )}
          </div>

          {status?.webhookEnabled && status.webhookUrl && (
            <p className="text-[11px] font-mono text-[#16A34A]">
              Active Webhook: {status.webhookUrl}
            </p>
          )}

          {webhookError && (
            <p className="text-xs text-[#DC2626] bg-white border border-red-200 rounded-lg px-3 py-2">
              {webhookError}
            </p>
          )}
        </div>

        {/* Step-by-Step Permanent Free 24/7 GitHub + Render + UptimeRobot Guide */}
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4 pt-1">
          {[
            {
              step: '01. GitHub Me Code Daalein',
              body: 'GitHub.com par naya Free Private repo banayein aur ye poora workspace (ya neeche se downloaded predictor_bot.mjs / .py) upload kar dein.',
            },
            {
              step: '02. Render.com Free Deploy',
              body: 'Render.com -> New Web Service -> GitHub repo select karein -> Build: npm install --legacy-peer-deps && npm run build, Start: npm start (Free plan).',
            },
            {
              step: '03. Keys Add Karein',
              body: 'Render ke Environment tab me TELEGRAM_BOT_TOKEN, GEMINI_API_KEY, aur OWNER_TELEGRAM_CHAT_ID daal kar Deploy dabayein.',
            },
            {
              step: '04. UptimeRobot 24/7 Keepalive',
              body: 'Free UptimeRobot.com me apna https://your-bot.onrender.com/health link har 5 min ke ping par lagayein — ab bot kabhi sleep nahi hoga!',
            },
          ].map((item) => (
            <div key={item.step} className="p-4 border border-slate-200 rounded-lg space-y-1.5">
              <p className="text-xs font-semibold text-slate-900">{item.step}</p>
              <p className="text-xs text-slate-600 leading-relaxed">{item.body}</p>
            </div>
          ))}
        </div>
      </section>

      {/* Option 2: Ready-to-Run Standalone Bot Code */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              Option 2: Standalone Human-AI Bot Code (Python & Node.js)
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">
              Zero customer buttons, automatic QR scanner photo sending, owner Telegram Approve/Reject alerts, aur automatic App delivery built-in hai.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg overflow-x-auto">
              <button
                type="button"
                onClick={() => setLang('admin_html')}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  lang === 'admin_html'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Admin APK (Full HTML)
              </button>
              <button
                type="button"
                onClick={() => setLang('hopweb_launcher')}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  lang === 'hopweb_launcher'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                HopWeb WebView (14 Lines)
              </button>
              <button
                type="button"
                onClick={() => setLang('python')}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  lang === 'python'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Python (bot.py)
              </button>
              <button
                type="button"
                onClick={() => setLang('nodejs')}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  lang === 'nodejs'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Node.js (bot.mjs)
              </button>
            </div>

            <button
              type="button"
              onClick={() => void handleCopy()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-white hover:bg-slate-50 border border-slate-200 rounded-lg transition-colors whitespace-nowrap"
            >
              {copied ? <Check className="w-3.5 h-3.5 text-[#16A34A]" /> : <Copy className="w-3.5 h-3.5" />}
              {copied ? 'Copied' : 'Copy Code'}
            </button>

            <button
              type="button"
              onClick={handleDownload}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-[#0284C7] hover:bg-[#0369A1] rounded-lg transition-colors whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              Download {filename}
            </button>
          </div>
        </div>

        <div className="px-6 py-3 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center gap-3 text-xs text-slate-600">
          <Terminal className="w-4 h-4 text-slate-500 shrink-0" />
          {lang === 'admin_html' ? (
            <span>
              <strong>HopWeb Full Admin APK:</strong> Zero-emoji dark fintech UI + Payment Screenshots Zoom + UTR + Chats + Train Bot (Video/Photo/Audio) + Plans/QR. HopWeb me paste karke APK banayein.
            </span>
          ) : lang === 'hopweb_launcher' ? (
            <span>
              <strong>Instant Full-Studio APK:</strong> Is 14-line HTML ko HopWeb me daloge to APK kholte hi aapka poora live Render Admin Dashboard seedha full-screen khul jayega.
            </span>
          ) : (
            <>
              <span className="font-medium text-slate-800">Install:</span>
              <code className="font-mono text-slate-900 bg-white border border-slate-200 px-2.5 py-1 rounded">
                {lang === 'python'
                  ? 'pip install pyTelegramBotAPI google-genai python-dotenv'
                  : 'npm install node-telegram-bot-api @google/genai dotenv'}
              </code>
              <span className="text-slate-400" aria-hidden="true">·</span>
              <span className="font-medium text-slate-800">Run:</span>
              <code className="font-mono text-slate-900 bg-white border border-slate-200 px-2.5 py-1 rounded">
                {lang === 'python' ? 'python predictor_bot.py' : 'node predictor_bot.mjs'}
              </code>
            </>
          )}
        </div>

        <div className="bg-[#0F172A] text-slate-100 p-5 overflow-x-auto max-h-[540px] overflow-y-auto">
          <pre className="text-xs font-mono leading-relaxed whitespace-pre">
            <code>{code}</code>
          </pre>
        </div>
      </section>
    </div>
  );
}
