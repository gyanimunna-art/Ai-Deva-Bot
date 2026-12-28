import 'dotenv/config';
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { createServer as createViteServer } from 'vite';
import {
  checkLoginRateLimit,
  claimInitialAdminPassword,
  clearLoginFailures,
  extractBearerToken,
  getAuthSourceMode,
  getClientIp,
  isAdminSetupNeeded,
  issueAdminSessionToken,
  recordLoginFailure,
  requireAdminAuth,
  revokeAdminSessionToken,
  verifyAdminSessionToken,
  verifyOwnerPassword,
} from './server/adminAuth.ts';
import {
  analyzeChatVideoTraining,
  analyzeOwnerModificationCommand,
  analyzeOwnerVoiceTraining,
  appendTurnsToLead,
  buildBlockedReplyMessage,
  buildPayNowInfoForChat,
  buildPaymentProblemCustomerReply,
  cancelPendingProofFollowUp,
  clearCompletedPaymentHistory,
  clearCustomScannerImage,
  disableTelegramWebhook,
  enableTelegramWebhook,
  exportFullBotBackup,
  flushRemoteStateNow,
  generateHumanBotReply,
  getActiveBotConfig,
  getBotBehaviorRules,
  getBroadcastLogs,
  getDailyAnalyticsSummary,
  getEffectiveUpiId,
  getGameProofLinks,
  getLeadById,
  getLiveBotStatus,
  getOfferCodes,
  getPaymentRequests,
  getPaymentSupportAdminHandle,
  getPermanentBannedLeads,
  getRuntimeLeads,
  getScannerImageResponse,
  getTrainingLogs,
  handleCustomerScreenshotSubmission,
  handleTelegramWebhookUpdate,
  hydrateLeadsFromCloud,
  hydrateServerStateFromRemote,
  isLeadCurrentlyBlocked,
  isPaymentProblemMessage,
  normalizeTelegramHandle,
  readScreenshotFile,
  restoreFullBotBackup,
  reviewPaymentRequest,
  runAiBotTrainer,
  runPendingProofFollowUps,
  runPendingQrFollowUps,
  saveCustomScannerImage,
  saveScreenshotDataUrl,
  scheduleProofFollowUp,
  sendDailySalesReportToOwner,
  sendDirectOwnerReplyToLead,
  sendTelegramBroadcast,
  setActiveBotConfig,
  setBotBehaviorRules,
  setDetectedPublicBaseUrl,
  setGameProofLinks,
  setOfferCodes,
  tryApplyOfferCodeFromMessage,
  setLeadBlockedState,
  tryResolveGameProofLinkRequest,
  tryResolveInstantCustomerReply,
  startTelegramBotIfConfigured,
  transcribeAudioBase64,
  tryCompleteAwaitingUtr,
  updateRuntimeLeadStatus,
} from './server/botEngine.ts';
import { generateAdminPanelHtml } from './src/lib/adminHtmlGenerator.ts';
import type {
  BotConfigPayload,
  BroadcastAudience,
  ChatTurn,
  CustomerLead,
  DoubtCategory,
  LeadStatus,
  ReplyLanguage,
  SalesTone,
} from './src/types/bot.ts';

const PORT = Number(process.env.PORT) || 3000;
const SERVER_BOOT_TIME = Date.now();

const ALLOWED_LANGUAGES = new Set<ReplyLanguage>(['hinglish', 'hindi', 'english']);
const ALLOWED_TONES = new Set<SalesTone>(['friendly', 'professional', 'direct']);
const ALLOWED_CATEGORIES = new Set<DoubtCategory>([
  'working',
  'accuracy',
  'payment',
  'setup',
  'trust',
]);
const ALLOWED_LEAD_STATUSES = new Set<LeadStatus>([
  'new',
  'doubt_resolved',
  'ready_to_buy',
  'payment_pending',
  'approved',
  'closed',
]);

function str(val: unknown, max: number, fallback = ''): string {
  if (typeof val !== 'string') return fallback;
  return val.trim().slice(0, max);
}

function safeUrl(val: unknown, max: number): string {
  const s = str(val, max);
  if (!s) return '';
  try {
    const u = new URL(s);
    if (u.protocol === 'http:' || u.protocol === 'https:') return u.toString();
    return '';
  } catch {
    return '';
  }
}

function parseMediaDataUrl(
  dataUrl: string,
  allowedPrefix: 'audio/' | 'video/' | 'image/',
  maxBytes: number,
): { base64: string; mimeType: string } {
  const trimmed = dataUrl.trim();
  const match = /^data:([a-zA-Z0-9/+.-]+(?:;[a-zA-Z0-9=.-]+)*);base64,([A-Za-z0-9+/=]+)$/.exec(
    trimmed,
  );
  if (!match) {
    throw new Error('Invalid media upload format.');
  }
  const mimeType = match[1].split(';')[0].trim().toLowerCase();
  if (!mimeType.startsWith(allowedPrefix)) {
    throw new Error(`Expected ${allowedPrefix}* media file.`);
  }
  const base64 = match[2];
  const estimatedBytes = Math.floor((base64.length * 3) / 4);
  if (estimatedBytes === 0 || estimatedBytes > maxBytes) {
    throw new Error(`File size must be under ${Math.round(maxBytes / (1024 * 1024))}MB.`);
  }
  return { base64, mimeType };
}

function validateBotConfig(body: unknown): BotConfigPayload | null {
  if (!body || typeof body !== 'object') return null;
  const raw = body as Record<string, unknown>;
  const p = raw.profile as Record<string, unknown> | undefined;
  if (!p || typeof p !== 'object') return null;

  const replyLanguage = ALLOWED_LANGUAGES.has(p.replyLanguage as ReplyLanguage)
    ? (p.replyLanguage as ReplyLanguage)
    : 'hinglish';
  const salesTone = ALLOWED_TONES.has(p.salesTone as SalesTone)
    ? (p.salesTone as SalesTone)
    : 'friendly';

  const rawPlans = Array.isArray(raw.plans) ? raw.plans.slice(0, 30) : [];
  const plans = rawPlans.map((item, idx) => {
    const obj = (item ?? {}) as Record<string, unknown>;
    const rawFeatures = Array.isArray(obj.features) ? obj.features : [];
    return {
      id: str(obj.id, 80, `plan_${idx + 1}`).replace(/[^a-zA-Z0-9_-]/g, '_'),
      title: str(obj.title, 80, `Plan ${idx + 1}`),
      targetAudience: str(obj.targetAudience, 100, 'All users'),
      duration: str(obj.duration, 40, '30 Days'),
      priceInr: Math.max(0, Math.min(10000000, Number(obj.priceInr) || 0)),
      features: rawFeatures
        .map((f) => str(f, 140))
        .filter(Boolean)
        .slice(0, 8),
      highlighted: Boolean(obj.highlighted),
      active: Boolean(obj.active),
      sortOrder: Math.max(0, Math.min(1000, Math.trunc(Number(obj.sortOrder) || idx + 1))),
    };
  });

  const rawDoubts = Array.isArray(raw.doubts) ? raw.doubts.slice(0, 80) : [];
  const doubts = rawDoubts.map((item, idx) => {
    const obj = (item ?? {}) as Record<string, unknown>;
    const cat = ALLOWED_CATEGORIES.has(obj.category as DoubtCategory)
      ? (obj.category as DoubtCategory)
      : 'working';
    return {
      id: str(obj.id, 80, `doubt_${idx + 1}`).replace(/[^a-zA-Z0-9_-]/g, '_'),
      category: cat,
      question: str(obj.question, 240, 'Customer question'),
      answer: str(obj.answer, 1200, 'Bot response'),
      active: Boolean(obj.active),
    };
  });

  return {
    profile: {
      botName: str(p.botName, 80, 'Predictor Desk'),
      productName: str(p.productName, 100, 'Smart Predictor'),
      welcomeMessage: str(p.welcomeMessage, 1000, 'Haan bhai bolo, kya chahiye?'),
      replyLanguage,
      salesTone,
      ownerPersona: str(p.ownerPersona, 800, ''),
      discountPolicy: str(p.discountPolicy, 500, ''),
      upiId: str(p.upiId, 100, ''),
      paymentInstructions: str(p.paymentInstructions, 800, 'Scanner par pay karke screenshot bhej do.'),
      appDownloadUrl: safeUrl(p.appDownloadUrl, 300),
      appDeliveryMessage: str(
        p.appDeliveryMessage,
        1000,
        'Payment approve ho gayi bhai! Ye raha aapka app.',
      ),
      ownerTelegramHandle: str(p.ownerTelegramHandle, 64, '@support'),
      paymentSupportAdminHandle:
        p.paymentSupportAdminHandle === undefined
          ? getActiveBotConfig().profile.paymentSupportAdminHandle || ''
          : normalizeTelegramHandle(str(p.paymentSupportAdminHandle, 64, '')),
      guardrails: str(p.guardrails, 800, ''),
      trainingNotes: str(p.trainingNotes, 2000, ''),
    },
    plans,
    doubts,
  };
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '28mb' }));

  function isAllowedOrigin(origin: string, req: express.Request): boolean {
    if (!origin) return false;
    // HopWeb local Android WebView HTML sends Origin: null when making Bearer-authenticated calls
    if (origin === 'null') return true;
    const host = (req.get('x-forwarded-host') || req.get('host') || '').trim().toLowerCase();
    const appUrl = (process.env.APP_URL || '').trim();
    try {
      const parsed = new URL(origin);
      if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false;
      if (host && parsed.host.toLowerCase() === host) return true;
      if (appUrl && parsed.origin.toLowerCase() === new URL(appUrl).origin.toLowerCase()) return true;
    } catch {
      return false;
    }
    return false;
  }

  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');

    const origin = typeof req.headers.origin === 'string' ? req.headers.origin.trim() : '';
    const isProtectedApi = req.path.startsWith('/api/bot') || req.path.startsWith('/api/auth');
    if (isProtectedApi) {
      if (origin && isAllowedOrigin(origin, req)) {
        res.setHeader('Access-Control-Allow-Origin', origin);
        res.setHeader('Vary', 'Origin');
      }
    } else if (origin && isAllowedOrigin(origin, req)) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
    }

    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Requested-With');
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    const host = req.get('host');
    const proto = req.get('x-forwarded-proto') || req.protocol;
    if (host && proto === 'https') {
      setDetectedPublicBaseUrl(`https://${host}`);
    }
    next();
  });

  // Owner Authentication Lifecycle Routes (brute-force protected)
  app.get('/api/auth/status', (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const token = extractBearerToken(req);
    const verified = token ? verifyAdminSessionToken(token) : { valid: false };
    res.json({
      authenticated: verified.valid,
      needsSetup: isAdminSetupNeeded(),
      authMode: getAuthSourceMode(),
    });
  });

  app.post('/api/auth/setup', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const ip = getClientIp(req);
    const limit = checkLoginRateLimit(ip);
    if (limit.blocked) {
      res.setHeader('Retry-After', String(limit.retryAfterSec));
      res.status(429).json({
        error: `Too many attempts. Try again in ${Math.ceil(limit.retryAfterSec / 60)} minute(s).`,
      });
      return;
    }
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    const claimed = claimInitialAdminPassword(password);
    if (!claimed.ok) {
      if (claimed.status === 403) recordLoginFailure(ip);
      res.status(claimed.status).json({ error: claimed.error });
      return;
    }
    await flushRemoteStateNow().catch(() => {});
    clearLoginFailures(ip);
    const session = issueAdminSessionToken();
    res.json({ ok: true, token: session.token, expiresAt: session.expiresAt });
  });

  app.post('/api/auth/login', (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const ip = getClientIp(req);
    const limit = checkLoginRateLimit(ip);
    if (limit.blocked) {
      res.setHeader('Retry-After', String(limit.retryAfterSec));
      res.status(429).json({
        error: `Too many wrong password attempts. Locked for ${Math.ceil(limit.retryAfterSec / 60)} minute(s).`,
      });
      return;
    }
    if (isAdminSetupNeeded()) {
      res.status(409).json({
        error: 'Owner password is not set yet. Please complete first-time setup.',
        needsSetup: true,
      });
      return;
    }
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    if (!verifyOwnerPassword(password)) {
      const fail = recordLoginFailure(ip);
      if (fail.locked) {
        res.setHeader('Retry-After', String(fail.retryAfterSec));
        res.status(429).json({
          error: '5 wrong attempts — login locked for 15 minutes.',
        });
        return;
      }
      res.status(401).json({
        error: `Galat password! ${fail.attemptsLeft} attempt(s) left before 15-min lock.`,
      });
      return;
    }
    clearLoginFailures(ip);
    const session = issueAdminSessionToken();
    res.json({ ok: true, token: session.token, expiresAt: session.expiresAt });
  });

  app.post('/api/auth/logout', (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const token = extractBearerToken(req);
    if (token) revokeAdminSessionToken(token);
    res.json({ ok: true });
  });

  app.get('/admin', (req, res) => {
    const host = req.get('host') || '';
    const proto = req.get('x-forwarded-proto') || req.protocol || 'https';
    const origin = host ? `${proto}://${host}` : '';
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    res.send(generateAdminPanelHtml(origin));
  });

  app.get(['/health', '/api/health'], (_req, res) => {
    const status = getLiveBotStatus();
    res.json({
      ok: true,
      uptimeSeconds: Math.round((Date.now() - SERVER_BOOT_TIME) / 1000),
      connected: status.connected,
      webhookEnabled: status.webhookEnabled,
    });
  });

  // Require valid Owner Bearer session on EVERY /api/bot/* route except public QR image GET /api/bot/scanner
  app.use('/api/bot', (req, res, next) => {
    if (req.method === 'GET' && req.path === '/scanner') {
      next();
      return;
    }
    requireAdminAuth(req, res, next);
  });

  // Universal UPI App Chooser redirect page — open amount, zero note (exact real QR scan experience)
  app.get('/pay/upi', (req, res) => {
    const activeCfg = getActiveBotConfig();
    const fallbackUpi = getEffectiveUpiId(activeCfg);
    const rawPa = str(req.query.pa, 120).replace(/\s+/g, '') || fallbackUpi;
    const pa = /^[a-zA-Z0-9._-]+@[a-zA-Z0-9._-]+$/.test(rawPa) ? rawPa : fallbackUpi;
    if (!pa) {
      res.status(400).send('UPI ID is not configured yet.');
      return;
    }

    // Pure NPCI open-amount UPI link: NO fixed "am=", NO "tn=" note, NO "pn=" name.
    // Customer picks PhonePe / GPay / Paytm / any UPI app & types amount themselves.
    const cleanUpiQuery = `pa=${pa}&cu=INR`;
    const upiUrl = `upi://pay?${cleanUpiQuery}`;
    const androidIntentUrl = `intent://pay?${cleanUpiQuery}#Intent;scheme=upi;end`;
    const phonePeUrl = `phonepe://pay?${cleanUpiQuery}`;
    const paytmUrl = `paytmmp://pay?${cleanUpiQuery}`;
    const gpayUrl = `tez://upi/pay?${cleanUpiQuery}`;

    const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Direct UPI Payment</title>
  <style>
    * { box-sizing: border-box; font-family: system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif; }
    body { margin: 0; min-height: 100vh; display: flex; align-items: center; justify-content: center; background: #0f172a; padding: 16px; color: #0f172a; }
    .card { width: 100%; max-width: 390px; background: #ffffff; border-radius: 20px; padding: 24px 20px; text-align: center; box-shadow: 0 20px 50px rgba(0,0,0,0.32); }
    .badge { display: inline-flex; align-items: center; gap: 6px; background: #dcfce7; color: #166534; font-size: 11.5px; font-weight: 700; padding: 5px 12px; border-radius: 999px; letter-spacing: 0.02em; }
    h1 { margin: 14px 0 4px; font-size: 23px; font-weight: 800; color: #0f172a; letter-spacing: -0.02em; }
    .note { margin: 0 0 18px; font-size: 13px; color: #475569; line-height: 1.45; }
    .upi-box { background: #f8fafc; border: 1.5px dashed #94a3b8; border-radius: 12px; padding: 11px 12px; margin-bottom: 16px; display: flex; align-items: center; justify-content: space-between; gap: 8px; }
    .upi-id { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 13.5px; font-weight: 700; color: #0f172a; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .copy-btn { background: #0f172a; border: none; border-radius: 8px; padding: 7px 12px; font-size: 12px; font-weight: 700; cursor: pointer; color: #fff; flex-shrink: 0; }
    .pay-btn { display: block; width: 100%; padding: 15px 18px; background: linear-gradient(135deg, #16a34a, #15803d); color: #fff; text-decoration: none; font-weight: 800; font-size: 15.5px; border-radius: 14px; margin-bottom: 12px; box-shadow: 0 6px 18px rgba(22,163,74,0.35); letter-spacing: 0.01em; }
    .app-grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px; margin-bottom: 10px; }
    .app-btn { display: block; padding: 12px 6px; background: #f8fafc; color: #0f172a; border: 1.5px solid #e2e8f0; border-radius: 12px; text-decoration: none; font-size: 13px; font-weight: 700; }
    .alt-btn { display: block; width: 100%; padding: 11px 16px; background: #f1f5f9; color: #1e293b; border: 1px solid #cbd5e1; text-decoration: none; font-weight: 700; font-size: 13px; border-radius: 12px; }
    .hint { margin-top: 14px; font-size: 12px; color: #64748b; line-height: 1.5; }
  </style>
</head>
<body>
  <div class="card">
    <span class="badge">DIRECT UPI CHECKOUT</span>
    <h1>Choose Your UPI App</h1>
    <p class="note">Apna UPI app chunein, amount khud daalein aur seedha pay karein. Koi note lagane ki zaroorat nahi hai.</p>
    <div class="upi-box">
      <span class="upi-id" id="upiText">${escapeHtml(pa)}</span>
      <button type="button" class="copy-btn" onclick="copyUpi()">Copy UPI</button>
    </div>
    <a class="pay-btn" href="${escapeHtml(upiUrl)}">Open UPI Apps &amp; Pay</a>
    <div class="app-grid">
      <a class="app-btn" href="${escapeHtml(phonePeUrl)}">PhonePe</a>
      <a class="app-btn" href="${escapeHtml(paytmUrl)}">Paytm</a>
      <a class="app-btn" href="${escapeHtml(gpayUrl)}">GPay</a>
    </div>
    <a class="alt-btn" href="${escapeHtml(androidIntentUrl)}">Choose Any Other UPI App</a>
    <p class="hint">Pay karne ke baad payment screenshot Telegram bot chat me bhej dein.</p>
  </div>
  <script>
    (function autoOpenUpi() {
      var ua = navigator.userAgent || '';
      if (/Android/i.test(ua)) {
        try { window.location.href = ${JSON.stringify(androidIntentUrl)}; } catch (e) {}
      } else if (/iPhone|iPad|iPod/i.test(ua)) {
        try { window.location.href = ${JSON.stringify(upiUrl)}; } catch (e) {}
      }
    })();
    function copyUpi() {
      const txt = ${JSON.stringify(pa)};
      const done = function() {
        const btn = document.querySelector('.copy-btn');
        if (btn) btn.textContent = 'Copied!';
      };
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(txt).then(done).catch(function() { fallbackCopy(txt); done(); });
      } else {
        fallbackCopy(txt); done();
      }
    }
    function fallbackCopy(val) {
      const ta = document.createElement('textarea');
      ta.value = val; document.body.appendChild(ta); ta.select();
      try { document.execCommand('copy'); } catch (e) {}
      document.body.removeChild(ta);
    }
  </script>
</body>
</html>`;
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    res.send(html);
  });

  app.get('/api/bot/status', (_req, res) => {
    res.json(getLiveBotStatus());
  });

  app.get('/api/bot/config', (_req, res) => {
    res.json(getActiveBotConfig());
  });

  app.post('/api/bot/config', (req, res) => {
    const validated = validateBotConfig(req.body);
    if (!validated) {
      res.status(400).json({ error: 'Invalid bot configuration payload.' });
      return;
    }
    const saved = setActiveBotConfig(validated);
    res.json({ ok: true, config: saved, syncedAt: getLiveBotStatus().syncedAt });
  });

  // Game Proof Links (exact game -> Telegram proof channel URL, kept separate from AI prompt)
  app.get('/api/bot/proof-links', (_req, res) => {
    res.json({ links: getGameProofLinks() });
  });

  app.post('/api/bot/proof-links', (req, res) => {
    const body = (req.body ?? {}) as { links?: unknown };
    if (!Array.isArray(body.links)) {
      res.status(400).json({ error: 'Invalid proof links array.' });
      return;
    }
    const saved = setGameProofLinks(body.links);
    res.json({ ok: true, links: saved });
  });

  // Live Behavior Rules (1-pending lock, 12-digit UTR, Post-approval Hosting/License Key, Custom Rules)
  app.get('/api/bot/behavior', (_req, res) => {
    res.json({ rules: getBotBehaviorRules() });
  });

  app.post('/api/bot/behavior', (req, res) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const updated = setBotBehaviorRules({
      singlePendingRequestOnly:
        typeof body.singlePendingRequestOnly === 'boolean'
          ? body.singlePendingRequestOnly
          : undefined,
      requireUtrWithScreenshot:
        typeof body.requireUtrWithScreenshot === 'boolean'
          ? body.requireUtrWithScreenshot
          : undefined,
      autoReadScreenshotUtr:
        typeof body.autoReadScreenshotUtr === 'boolean' ? body.autoReadScreenshotUtr : undefined,
      utrDigitsRequired:
        typeof body.utrDigitsRequired === 'number' ? body.utrDigitsRequired : undefined,
      trackApprovedCustomers:
        typeof body.trackApprovedCustomers === 'boolean' ? body.trackApprovedCustomers : undefined,
      antiTimepassGuard:
        typeof body.antiTimepassGuard === 'boolean' ? body.antiTimepassGuard : undefined,
      qrFollowUpEnabled:
        typeof body.qrFollowUpEnabled === 'boolean' ? body.qrFollowUpEnabled : undefined,
      qrFollowUpDelayMinutes:
        typeof body.qrFollowUpDelayMinutes === 'number' ? body.qrFollowUpDelayMinutes : undefined,
      maintenanceMode:
        typeof body.maintenanceMode === 'boolean' ? body.maintenanceMode : undefined,
      maintenanceMessage:
        typeof body.maintenanceMessage === 'string' ? body.maintenanceMessage : undefined,
      dailyReportEnabled:
        typeof body.dailyReportEnabled === 'boolean' ? body.dailyReportEnabled : undefined,
      dailyReportHourIst:
        typeof body.dailyReportHourIst === 'number' ? body.dailyReportHourIst : undefined,
      proofFollowUpEnabled:
        typeof body.proofFollowUpEnabled === 'boolean' ? body.proofFollowUpEnabled : undefined,
      proofFollowUpDelayMinutes:
        typeof body.proofFollowUpDelayMinutes === 'number'
          ? body.proofFollowUpDelayMinutes
          : undefined,
      postApprovalHostingGuide:
        typeof body.postApprovalHostingGuide === 'string'
          ? body.postApprovalHostingGuide
          : undefined,
      postApprovalLicenseKeyGuide:
        typeof body.postApprovalLicenseKeyGuide === 'string'
          ? body.postApprovalLicenseKeyGuide
          : undefined,
      customWorkflowRules: Array.isArray(body.customWorkflowRules)
        ? body.customWorkflowRules.map((r) => String(r))
        : undefined,
    });
    res.json({ ok: true, rules: updated });
  });

  // #5 Daily Sales & Analytics Report
  app.get('/api/bot/analytics', (_req, res) => {
    res.json({ analytics: getDailyAnalyticsSummary() });
  });

  app.post('/api/bot/analytics/send-report', async (_req, res) => {
    try {
      const result = await sendDailySalesReportToOwner(true);
      res.json({ ok: true, ...result });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Report send failed.' });
    }
  });

  // #7 Permanent Ban List (Scammer Block)
  app.get('/api/bot/bans', (_req, res) => {
    res.json({ banned: getPermanentBannedLeads() });
  });

  app.post('/api/bot/bans', (req, res) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    let targetId = str(body.leadId, 100);
    if (!targetId) {
      res.status(400).json({ error: 'Lead ID or Telegram numeric ID is required.' });
      return;
    }
    if (/^\d+$/.test(targetId)) {
      targetId = `tg_${targetId}`;
    }
    const note = str(body.note, 160);
    const updated = setLeadBlockedState(targetId, true, note);
    if (!updated) {
      res.status(404).json({ error: 'Customer not found. Telegram numeric ID use karein (e.g. 123456789).' });
      return;
    }
    res.json({ ok: true, lead: updated, banned: getPermanentBannedLeads() });
  });

  app.delete('/api/bot/bans/:id', (req, res) => {
    const id = str(req.params.id, 100);
    const updated = setLeadBlockedState(id, false);
    if (!updated) {
      res.status(404).json({ error: 'Banned lead not found.' });
      return;
    }
    res.json({ ok: true, lead: updated, banned: getPermanentBannedLeads() });
  });

  // #8 Offer / Discount Codes
  app.get('/api/bot/offers', (_req, res) => {
    res.json({ offers: getOfferCodes() });
  });

  app.post('/api/bot/offers', (req, res) => {
    const body = (req.body ?? {}) as { offers?: unknown };
    if (!Array.isArray(body.offers)) {
      res.status(400).json({ error: 'Invalid offer codes array.' });
      return;
    }
    const saved = setOfferCodes(body.offers);
    res.json({ ok: true, offers: saved });
  });

  // Training Logs + AI Self-Modifying Voice/Text Bot Engineer + Chat Video Training
  app.get('/api/bot/training-logs', (_req, res) => {
    res.json({ logs: getTrainingLogs() });
  });

  app.post('/api/bot/train/command', async (req, res) => {
    try {
      const command = str(req.body?.command, 2000);
      if (!command) {
        res.status(400).json({ error: 'Command ya instruction likhna zaroori hai.' });
        return;
      }
      const result = await analyzeOwnerModificationCommand(command, 'command');
      res.json({ ok: true, ...result });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Command analysis failed.',
      });
    }
  });

  app.post('/api/bot/train/voice', async (req, res) => {
    try {
      const dataUrl = typeof req.body?.dataUrl === 'string' ? req.body.dataUrl : '';
      const { base64, mimeType } = parseMediaDataUrl(dataUrl, 'audio/', 12 * 1024 * 1024);
      const result = await analyzeOwnerVoiceTraining(base64, mimeType);
      res.json({ ok: true, ...result });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Voice training failed.',
      });
    }
  });

  app.post('/api/bot/train/video', async (req, res) => {
    try {
      const dataUrl = typeof req.body?.dataUrl === 'string' ? req.body.dataUrl : '';
      const { base64, mimeType } = parseMediaDataUrl(dataUrl, 'video/', 18 * 1024 * 1024);
      const result = await analyzeChatVideoTraining(base64, mimeType);
      res.json({ ok: true, ...result });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Video training analysis failed.',
      });
    }
  });

  app.post('/api/bot/train/ai', async (req, res) => {
    try {
      const body = (req.body ?? {}) as Record<string, unknown>;
      if (body.currentConfig) {
        const validated = validateBotConfig(body.currentConfig);
        if (validated) {
          setActiveBotConfig(validated);
        }
      }

      const commandText = str(body.message, 2500);
      const modeRaw = str(body.mode, 40);
      const mode =
        modeRaw === 'customer_chat_example' || modeRaw === 'bot_mistake_fix' ? modeRaw : 'auto';

      const audioParsed =
        typeof body.audioDataUrl === 'string' && body.audioDataUrl.trim()
          ? parseMediaDataUrl(body.audioDataUrl, 'audio/', 12 * 1024 * 1024)
          : null;
      const imageParsed =
        typeof body.imageDataUrl === 'string' && body.imageDataUrl.trim()
          ? parseMediaDataUrl(body.imageDataUrl, 'image/', 6 * 1024 * 1024)
          : null;
      const videoParsed =
        typeof body.videoDataUrl === 'string' && body.videoDataUrl.trim()
          ? parseMediaDataUrl(body.videoDataUrl, 'video/', 18 * 1024 * 1024)
          : null;

      const result = await runAiBotTrainer({
        commandText,
        audioBase64: audioParsed?.base64,
        audioMimeType: audioParsed?.mimeType,
        imageBase64: imageParsed?.base64,
        imageMimeType: imageParsed?.mimeType,
        videoBase64: videoParsed?.base64,
        videoMimeType: videoParsed?.mimeType,
        mode,
        autoApply: true,
      });

      res.json({ ok: true, ...result });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'AI Bot Trainer request failed.',
      });
    }
  });

  // QR Scanner image upload / serve / reset
  app.get('/api/bot/scanner', (_req, res) => {
    const img = getScannerImageResponse();
    res.setHeader('Content-Type', img.mimeType);
    res.setHeader('Cache-Control', 'no-store');
    res.send(img.buffer);
  });

  app.post('/api/bot/scanner', (req, res) => {
    try {
      const dataUrl = typeof req.body?.dataUrl === 'string' ? req.body.dataUrl : '';
      const result = saveCustomScannerImage(dataUrl);
      res.json({ ok: true, ...result });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid scanner image.' });
    }
  });

  app.delete('/api/bot/scanner', (_req, res) => {
    clearCustomScannerImage();
    res.json({ ok: true, scannerUrl: `/api/bot/scanner?v=${Date.now()}` });
  });

  app.get('/api/bot/screenshots/:filename', (req, res) => {
    const file = readScreenshotFile(req.params.filename || '');
    if (!file) {
      res.status(404).json({ error: 'Screenshot not found.' });
      return;
    }
    res.setHeader('Content-Type', file.mimeType);
    res.setHeader('Cache-Control', 'private, max-age=3600');
    res.send(file.buffer);
  });

  app.get('/api/bot/leads', (_req, res) => {
    res.json({ leads: getRuntimeLeads() });
  });

  app.post('/api/bot/leads/hydrate', (req, res) => {
    const rawLeads = Array.isArray(req.body?.leads) ? (req.body.leads as CustomerLead[]) : [];
    const merged = hydrateLeadsFromCloud(rawLeads);
    res.json({ ok: true, leads: merged });
  });

  app.get('/api/bot/leads/:id', (req, res) => {
    const lead = getLeadById(str(req.params.id, 100));
    if (!lead) {
      res.status(404).json({ error: 'Lead not found.' });
      return;
    }
    res.json({ lead });
  });

  app.patch('/api/bot/leads/:id', (req, res) => {
    const id = str(req.params.id, 100);
    const status = req.body?.status as LeadStatus;
    if (!id || !ALLOWED_LEAD_STATUSES.has(status)) {
      res.status(400).json({ error: 'Invalid lead status update.' });
      return;
    }
    const updated = updateRuntimeLeadStatus(id, status);
    if (!updated) {
      res.status(404).json({ error: 'Lead not found.' });
      return;
    }
    res.json({ ok: true, lead: updated });
  });

  app.post('/api/bot/leads/:id/block', (req, res) => {
    const id = str(req.params.id, 100);
    const blocked = Boolean(req.body?.blocked);
    const note = str(req.body?.note, 160);
    const updated = setLeadBlockedState(id, blocked, note);
    if (!updated) {
      res.status(404).json({ error: 'Lead not found.' });
      return;
    }
    res.json({ ok: true, lead: updated });
  });

  app.post('/api/bot/leads/:id/reply', async (req, res) => {
    try {
      const id = str(req.params.id, 100);
      const text = str(req.body?.text, 1500);
      if (!id || !text) {
        res.status(400).json({ error: 'Message text is required.' });
        return;
      }
      const result = await sendDirectOwnerReplyToLead(id, text);
      res.json({ ok: true, ...result });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Direct reply failed.' });
    }
  });

  app.post('/api/bot/followups/run', async (_req, res) => {
    try {
      const [qr, proof] = await Promise.all([
        runPendingQrFollowUps(true),
        runPendingProofFollowUps(true),
      ]);
      res.json({
        ok: true,
        sentCount: qr.sentCount + proof.sentCount,
        qrSentCount: qr.sentCount,
        proofSentCount: proof.sentCount,
        leadsReminded: [...qr.leadsReminded, ...proof.leadsReminded],
      });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Follow-up run failed.' });
    }
  });

  // Broadcast (Text + Image + Link together with Smart Targeted Segments)
  app.get('/api/bot/broadcasts', (_req, res) => {
    res.json({ broadcasts: getBroadcastLogs() });
  });

  app.post('/api/bot/broadcast', async (req, res) => {
    try {
      const body = (req.body ?? {}) as Record<string, unknown>;
      const rawAud = String(body.audience ?? 'all');
      const allowedAud = new Set<BroadcastAudience>([
        'all',
        'approved',
        'unpaid',
        'qr_unpaid',
        'proof_askers',
        'pending',
      ]);
      const audience: BroadcastAudience = allowedAud.has(rawAud as BroadcastAudience)
        ? (rawAud as BroadcastAudience)
        : 'all';
      const entry = await sendTelegramBroadcast({
        audience,
        text: str(body.text, 2000),
        linkUrl: str(body.linkUrl, 400),
        linkLabel: str(body.linkLabel, 40),
        imageDataUrl: typeof body.imageDataUrl === 'string' ? body.imageDataUrl : undefined,
        testOnly: Boolean(body.testOnly),
      });
      res.json({ ok: true, broadcast: entry });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Broadcast send failed.' });
    }
  });

  // 24/7 Telegram Webhook Auto-Wakeup Endpoints
  app.post('/api/telegram/webhook', async (req, res) => {
    const secretHeader = str(req.header('x-telegram-bot-api-secret-token'), 128);
    const update = (req.body ?? {}) as Record<string, unknown>;
    const result = await handleTelegramWebhookUpdate(update, secretHeader);
    if (!result.accepted) {
      res.status(403).json({ ok: false, error: result.reason });
      return;
    }
    res.json({ ok: true });
  });

  app.post('/api/bot/webhook/enable', async (req, res) => {
    try {
      const baseUrl = str(req.body?.baseUrl, 300);
      const status = await enableTelegramWebhook(baseUrl);
      res.json({ ok: true, status });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Webhook setup failed.' });
    }
  });

  app.post('/api/bot/webhook/disable', async (_req, res) => {
    try {
      const status = await disableTelegramWebhook();
      res.json({ ok: true, status });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Webhook disable failed.' });
    }
  });

  app.get('/api/bot/payments', (_req, res) => {
    res.json({ payments: getPaymentRequests() });
  });

  app.post('/api/bot/payments/clear-history', (_req, res) => {
    const result = clearCompletedPaymentHistory();
    res.json({ ok: true, ...result });
  });

  app.get('/api/bot/backup', (_req, res) => {
    res.json(exportFullBotBackup());
  });

  app.post('/api/bot/restore', (req, res) => {
    try {
      const body = (req.body ?? {}) as Record<string, unknown>;
      const validatedConfig = body.config ? validateBotConfig(body.config) : null;
      const rawRules =
        body.behaviorRules && typeof body.behaviorRules === 'object'
          ? (body.behaviorRules as Record<string, unknown>)
          : null;
      const sanitizedRules = rawRules
        ? {
            singlePendingRequestOnly:
              typeof rawRules.singlePendingRequestOnly === 'boolean'
                ? rawRules.singlePendingRequestOnly
                : undefined,
            requireUtrWithScreenshot:
              typeof rawRules.requireUtrWithScreenshot === 'boolean'
                ? rawRules.requireUtrWithScreenshot
                : undefined,
            autoReadScreenshotUtr:
              typeof rawRules.autoReadScreenshotUtr === 'boolean'
                ? rawRules.autoReadScreenshotUtr
                : undefined,
            utrDigitsRequired:
              typeof rawRules.utrDigitsRequired === 'number'
                ? rawRules.utrDigitsRequired
                : undefined,
            trackApprovedCustomers:
              typeof rawRules.trackApprovedCustomers === 'boolean'
                ? rawRules.trackApprovedCustomers
                : undefined,
            antiTimepassGuard:
              typeof rawRules.antiTimepassGuard === 'boolean'
                ? rawRules.antiTimepassGuard
                : undefined,
            qrFollowUpEnabled:
              typeof rawRules.qrFollowUpEnabled === 'boolean'
                ? rawRules.qrFollowUpEnabled
                : undefined,
            qrFollowUpDelayMinutes:
              typeof rawRules.qrFollowUpDelayMinutes === 'number'
                ? rawRules.qrFollowUpDelayMinutes
                : undefined,
            maintenanceMode:
              typeof rawRules.maintenanceMode === 'boolean'
                ? rawRules.maintenanceMode
                : undefined,
            maintenanceMessage:
              typeof rawRules.maintenanceMessage === 'string'
                ? rawRules.maintenanceMessage
                : undefined,
            dailyReportEnabled:
              typeof rawRules.dailyReportEnabled === 'boolean'
                ? rawRules.dailyReportEnabled
                : undefined,
            dailyReportHourIst:
              typeof rawRules.dailyReportHourIst === 'number'
                ? rawRules.dailyReportHourIst
                : undefined,
            proofFollowUpEnabled:
              typeof rawRules.proofFollowUpEnabled === 'boolean'
                ? rawRules.proofFollowUpEnabled
                : undefined,
            proofFollowUpDelayMinutes:
              typeof rawRules.proofFollowUpDelayMinutes === 'number'
                ? rawRules.proofFollowUpDelayMinutes
                : undefined,
            postApprovalHostingGuide:
              typeof rawRules.postApprovalHostingGuide === 'string'
                ? rawRules.postApprovalHostingGuide
                : undefined,
            postApprovalLicenseKeyGuide:
              typeof rawRules.postApprovalLicenseKeyGuide === 'string'
                ? rawRules.postApprovalLicenseKeyGuide
                : undefined,
            customWorkflowRules: Array.isArray(rawRules.customWorkflowRules)
              ? rawRules.customWorkflowRules.map((r) => String(r))
              : undefined,
          }
        : null;
      const scannerDataUrl =
        typeof body.customScannerDataUrl === 'string' ? body.customScannerDataUrl : null;
      const restored = restoreFullBotBackup({
        config: validatedConfig,
        behaviorRules: sanitizedRules,
        gameProofLinks: Array.isArray(body.gameProofLinks) ? body.gameProofLinks : undefined,
        offerCodes: Array.isArray(body.offerCodes) ? body.offerCodes : undefined,
        customScannerDataUrl: scannerDataUrl,
      });
      res.json({ ok: true, ...restored });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Restore failed.' });
    }
  });

  app.post('/api/bot/payments/:id/review', async (req, res) => {
    try {
      const id = str(req.params.id, 100);
      const decision = req.body?.decision;
      if (decision !== 'approved' && decision !== 'rejected') {
        res.status(400).json({ error: 'Decision must be approved or rejected.' });
        return;
      }
      const reviewed = await reviewPaymentRequest(id, decision);
      res.json({ ok: true, ...reviewed });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Review failed.' });
    }
  });

  // Human-Style Chat Simulator (Text)
  app.post('/api/bot/simulate', async (req, res) => {
    try {
      const body = (req.body ?? {}) as Record<string, unknown>;
      const message = str(body.message, 600);
      const sessionId = str(body.sessionId, 60, 'sim_default').replace(/[^a-zA-Z0-9_-]/g, '_');
      const customerName = str(body.customerName, 80, 'Demo Customer');

      if (!message) {
        res.status(400).json({ error: 'Message is required.' });
        return;
      }

      const rawHistory = Array.isArray(body.history) ? body.history.slice(-12) : [];
      const history = rawHistory
        .map((item) => {
          const obj = (item ?? {}) as Record<string, unknown>;
          return {
            role: (obj.role === 'bot' ? 'bot' : 'customer') as 'customer' | 'bot',
            text: str(obj.text, 1000),
          };
        })
        .filter((h) => h.text.length > 0);

      const inlineConfig = body.config ? validateBotConfig(body.config) : null;
      const cfg = inlineConfig ?? getActiveBotConfig();
      const leadId = `sim_${sessionId}`;
      cancelPendingProofFollowUp(leadId);

      // #6 Maintenance Mode preview inside simulator
      const currentRules = getBotBehaviorRules();
      if (currentRules.maintenanceMode) {
        const botTurn: ChatTurn = {
          id: `sim_maint_${Date.now()}`,
          role: 'bot',
          text:
            currentRules.maintenanceMessage ||
            'Bhai abhi booking aur server maintenance par hai, thoda wait karo.',
          timestamp: new Date().toISOString(),
        };
        res.json({
          botTurn,
          sendScanner: false,
          selectedPlan: '',
          detectedIntent: 'new',
          lead: getLeadById(leadId),
        });
        return;
      }

      // If simulator customer previously uploaded screenshot and is now sending 12-digit UTR:
      const utrCompletion = await tryCompleteAwaitingUtr({
        leadId,
        messageText: message,
        config: cfg,
      });
      if (utrCompletion.handled && utrCompletion.botTurn) {
        res.json({
          botTurn: utrCompletion.botTurn,
          sendScanner: false,
          selectedPlan: utrCompletion.request?.planTitle || '',
          detectedIntent: utrCompletion.status === 'submitted' ? 'payment_pending' : 'ready_to_buy',
          lead: utrCompletion.lead,
          createdPaymentRequest: utrCompletion.request,
        });
        return;
      }

      if (isPaymentProblemMessage(message)) {
        const replyText = buildPaymentProblemCustomerReply(cfg, false);
        const now = new Date().toISOString();
        const customerTurn: ChatTurn = {
          id: `sim_u_${Date.now()}`,
          role: 'customer',
          text: message,
          timestamp: now,
        };
        const botTurn: ChatTurn = {
          id: `sim_b_${Date.now() + 1}`,
          role: 'bot',
          text: replyText,
          timestamp: new Date(Date.now() + 100).toISOString(),
        };
        const lead = appendTurnsToLead({
          id: leadId,
          customerName,
          customerHandle: '@test_customer',
          channel: 'simulator',
          interestedPlan: getLeadById(leadId)?.interestedPlan || '',
          status: 'ready_to_buy',
          turns: [customerTurn, botTurn],
          lastMessage: `Payment problem escalated to ${getPaymentSupportAdminHandle(cfg)}`,
        });
        res.json({
          botTurn,
          sendScanner: false,
          selectedPlan: '',
          detectedIntent: 'ready_to_buy',
          lead,
        });
        return;
      }

      const offerAttempt = tryApplyOfferCodeFromMessage(leadId, message);
      if (offerAttempt.applied && offerAttempt.replyText) {
        const now = new Date().toISOString();
        const botTurn: ChatTurn = {
          id: `sim_off_${Date.now()}`,
          role: 'bot',
          text: offerAttempt.replyText,
          timestamp: now,
        };
        const lead = appendTurnsToLead({
          id: leadId,
          customerName,
          customerHandle: '@test_customer',
          channel: 'simulator',
          interestedPlan: getLeadById(leadId)?.interestedPlan || '',
          status: 'ready_to_buy',
          turns: [
            { id: `sim_u_${Date.now()}`, role: 'customer', text: message, timestamp: now },
            botTurn,
          ],
          lastMessage: offerAttempt.offer ? `Applied offer ${offerAttempt.offer.code}` : 'Expired offer attempted',
        });
        res.json({
          botTurn,
          sendScanner: false,
          selectedPlan: '',
          detectedIntent: 'ready_to_buy',
          lead,
        });
        return;
      }

      const proofCheck = tryResolveGameProofLinkRequest({
        leadId,
        message,
        history,
        cfg,
      });
      if (proofCheck.handled && proofCheck.reply) {
        const now = new Date().toISOString();
        const customerTurn: ChatTurn = {
          id: `sim_u_${Date.now()}`,
          role: 'customer',
          text: message,
          timestamp: now,
        };
        const botTurn: ChatTurn = {
          id: `sim_b_${Date.now() + 1}`,
          role: 'bot',
          text: proofCheck.reply,
          timestamp: new Date(Date.now() + 100).toISOString(),
        };
        const lead = appendTurnsToLead({
          id: leadId,
          customerName,
          customerHandle: '@test_customer',
          channel: 'simulator',
          interestedPlan: getLeadById(leadId)?.interestedPlan || '',
          status: 'doubt_resolved',
          turns: [customerTurn, botTurn],
          lastMessage:
            proofCheck.action === 'delivered_proof'
              ? `Sent ${proofCheck.matchedGame} proof link`
              : `Proof request: ${proofCheck.action}`,
        });
        if (proofCheck.action === 'delivered_proof' && proofCheck.matchedGame) {
          scheduleProofFollowUp({
            leadId,
            telegramChatId: null,
            channel: 'simulator',
            customerName,
            gameName: proofCheck.matchedGame,
          });
        }
        res.json({
          botTurn,
          sendScanner: false,
          selectedPlan: '',
          detectedIntent: 'doubt_resolved',
          lead,
        });
        return;
      }

      const instantReply = tryResolveInstantCustomerReply({
        leadId,
        message,
        cfg,
      });
      if (instantReply.handled && instantReply.reply) {
        const payBtn = instantReply.sendScanner
          ? buildPayNowInfoForChat({
              selectedPlan: instantReply.selectedPlan || '',
              userText: message,
              replyText: instantReply.reply,
              leadInterestedPlan: getLeadById(leadId)?.interestedPlan,
              config: cfg,
            })
          : null;
        const now = new Date().toISOString();
        const scannerUrl = `/api/bot/scanner?v=${Date.now()}`;
        const customerTurn: ChatTurn = {
          id: `sim_u_${Date.now()}`,
          role: 'customer',
          text: message,
          timestamp: now,
        };
        const botTurn: ChatTurn = {
          id: `sim_b_${Date.now() + 1}`,
          role: 'bot',
          text: instantReply.reply,
          timestamp: new Date(Date.now() + 80).toISOString(),
          imageUrl: instantReply.sendScanner ? scannerUrl : undefined,
          imageCaption: instantReply.sendScanner
            ? `UPI ID: ${cfg.profile.upiId || 'Check Scanner'}`
            : undefined,
          attachmentType: instantReply.sendScanner ? 'scanner' : undefined,
          paymentButton: payBtn ?? undefined,
        };
        const lead = appendTurnsToLead({
          id: leadId,
          customerName,
          customerHandle: '@test_customer',
          channel: 'simulator',
          interestedPlan: payBtn?.planTitle || instantReply.selectedPlan || '',
          status: instantReply.detectedIntent || 'new',
          turns: [customerTurn, botTurn],
          lastMessage: message,
          scannerSent: Boolean(instantReply.sendScanner),
        });
        res.json({
          botTurn,
          sendScanner: Boolean(instantReply.sendScanner),
          selectedPlan: payBtn?.planTitle || instantReply.selectedPlan || '',
          detectedIntent: instantReply.detectedIntent || 'new',
          lead,
        });
        return;
      }

      const result = await generateHumanBotReply({
        message,
        history,
        config: cfg,
        leadId,
      });

      const payBtn = result.sendScanner
        ? buildPayNowInfoForChat({
            selectedPlan: result.selectedPlan,
            userText: message,
            replyText: result.reply,
            leadInterestedPlan: getLeadById(leadId)?.interestedPlan,
            config: cfg,
          })
        : null;

      const now = new Date().toISOString();
      const scannerUrl = `/api/bot/scanner?v=${Date.now()}`;
      const customerTurn: ChatTurn = {
        id: `sim_u_${Date.now()}`,
        role: 'customer',
        text: message,
        timestamp: now,
      };
      const botTurn: ChatTurn = {
        id: `sim_b_${Date.now() + 1}`,
        role: 'bot',
        text: result.reply,
        timestamp: new Date(Date.now() + 100).toISOString(),
        imageUrl: result.sendScanner ? scannerUrl : undefined,
        imageCaption: result.sendScanner ? `UPI ID: ${cfg.profile.upiId || 'Check Scanner'}` : undefined,
        attachmentType: result.sendScanner ? 'scanner' : undefined,
        paymentButton: payBtn ?? undefined,
      };

      const lead = appendTurnsToLead({
        id: leadId,
        customerName,
        customerHandle: '@test_customer',
        channel: 'simulator',
        interestedPlan: payBtn?.planTitle || result.selectedPlan,
        status: result.detectedIntent,
        turns: [customerTurn, botTurn],
        lastMessage: message,
        scannerSent: result.sendScanner,
      });

      res.json({
        botTurn,
        sendScanner: result.sendScanner,
        selectedPlan: result.selectedPlan,
        detectedIntent: result.detectedIntent,
        lead,
      });
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Unable to generate bot reply right now.';
      console.error('Simulate endpoint error:', message);
      res.status(502).json({ error: message });
    }
  });

  // Customer Sends Voice Note in Simulator -> Transcribe & Reply
  app.post('/api/bot/simulate-voice', async (req, res) => {
    try {
      const body = (req.body ?? {}) as Record<string, unknown>;
      const dataUrl = typeof body.dataUrl === 'string' ? body.dataUrl : '';
      const sessionId = str(body.sessionId, 60, 'sim_default').replace(/[^a-zA-Z0-9_-]/g, '_');
      const customerName = str(body.customerName, 80, 'Demo Customer');
      const simVoiceLeadId = `sim_${sessionId}`;

      // Block 10h-locked/banned users BEFORE spending Gemini transcription quota
      const blockState = isLeadCurrentlyBlocked(simVoiceLeadId);
      if (blockState.blocked) {
        const now = new Date().toISOString();
        const blockedMsg = buildBlockedReplyMessage(blockState);
        res.json({
          customerTurn: {
            id: `sim_v_${Date.now()}`,
            role: 'customer',
            text: '[Voice Note]',
            timestamp: now,
            attachmentType: 'voice_note',
          },
          botTurn: {
            id: `sim_b_${Date.now() + 1}`,
            role: 'bot',
            text: blockedMsg,
            timestamp: new Date(Date.now() + 100).toISOString(),
          },
          sendScanner: false,
          selectedPlan: '',
          detectedIntent: 'closed',
          blocked: true,
        });
        return;
      }

      const { base64, mimeType } = parseMediaDataUrl(dataUrl, 'audio/', 10 * 1024 * 1024);

      const transcript =
        (await transcribeAudioBase64(base64, mimeType)) ||
        'Bhai mujhe predictor ke baare me jaankari chahiye.';

      const rawHistory = Array.isArray(body.history) ? body.history.slice(-12) : [];
      const history = rawHistory
        .map((item) => {
          const obj = (item ?? {}) as Record<string, unknown>;
          return {
            role: (obj.role === 'bot' ? 'bot' : 'customer') as 'customer' | 'bot',
            text: str(obj.text, 1000),
          };
        })
        .filter((h) => h.text.length > 0);

      const inlineConfig = body.config ? validateBotConfig(body.config) : null;
      const cfg = inlineConfig ?? getActiveBotConfig();

      const result = await generateHumanBotReply({
        message: transcript,
        history,
        config: cfg,
        isVoiceInput: true,
        leadId: simVoiceLeadId,
      });

      const payBtn = result.sendScanner
        ? buildPayNowInfoForChat({
            selectedPlan: result.selectedPlan,
            userText: transcript,
            replyText: result.reply,
            leadInterestedPlan: getLeadById(simVoiceLeadId)?.interestedPlan,
            config: cfg,
          })
        : null;

      const now = new Date().toISOString();
      const customerTurn: ChatTurn = {
        id: `sim_v_${Date.now()}`,
        role: 'customer',
        text: `[Voice Note] ${transcript}`,
        timestamp: now,
        attachmentType: 'voice_note',
        voiceTranscript: transcript,
      };
      const botTurn: ChatTurn = {
        id: `sim_b_${Date.now() + 1}`,
        role: 'bot',
        text: result.reply,
        timestamp: new Date(Date.now() + 100).toISOString(),
        imageUrl: result.sendScanner ? `/api/bot/scanner?v=${Date.now()}` : undefined,
        imageCaption: result.sendScanner ? `UPI ID: ${cfg.profile.upiId || 'Check Scanner'}` : undefined,
        attachmentType: result.sendScanner ? 'scanner' : undefined,
        paymentButton: payBtn ?? undefined,
      };

      const lead = appendTurnsToLead({
        id: simVoiceLeadId,
        customerName,
        customerHandle: '@test_customer',
        channel: 'simulator',
        interestedPlan: payBtn?.planTitle || result.selectedPlan,
        status: result.detectedIntent,
        turns: [customerTurn, botTurn],
        lastMessage: `[Voice] ${transcript}`,
        scannerSent: result.sendScanner,
      });

      res.json({
        ok: true,
        transcript,
        customerTurn,
        botTurn,
        selectedPlan: result.selectedPlan,
        lead,
      });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Could not process voice message.',
      });
    }
  });

  app.post('/api/bot/simulate-payment', async (req, res) => {
    try {
      const body = (req.body ?? {}) as Record<string, unknown>;
      const sessionId = str(body.sessionId, 60, 'sim_default').replace(/[^a-zA-Z0-9_-]/g, '_');
      const customerName = str(body.customerName, 80, 'Demo Customer');
      const planTitle = str(body.planTitle, 80, '');
      const customerNote = str(body.note, 300, 'Payment kar diya bhai, ye raha screenshot.');
      const dataUrl = typeof body.dataUrl === 'string' ? body.dataUrl : '';
      const inlineConfig = body.config ? validateBotConfig(body.config) : null;

      let screenshotUrl = '';
      if (dataUrl) {
        screenshotUrl = saveScreenshotDataUrl(dataUrl);
      } else {
        const amount = inlineConfig?.plans[0]?.priceInr ?? 499;
        const sampleSvg = `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="320" height="220" viewBox="0 0 320 220">
  <rect width="320" height="220" rx="14" fill="#F0FDF4" stroke="#BBF7D0" stroke-width="2"/>
  <circle cx="160" cy="52" r="22" fill="#16A34A"/>
  <path d="M150 52 l7 7 l14 -14" stroke="#FFFFFF" stroke-width="3.5" fill="none" stroke-linecap="round" stroke-linejoin="round"/>
  <text x="160" y="102" text-anchor="middle" fill="#14532D" font-family="system-ui, sans-serif" font-size="16" font-weight="700">Payment Successful</text>
  <text x="160" y="128" text-anchor="middle" fill="#0F172A" font-family="monospace" font-size="20" font-weight="700">₹${amount}</text>
  <text x="160" y="156" text-anchor="middle" fill="#475569" font-family="monospace" font-size="11">UPI Ref: UTR${String(Date.now()).slice(-8)}</text>
  <text x="160" y="182" text-anchor="middle" fill="#64748B" font-family="system-ui, sans-serif" font-size="11">Test Payment Screenshot</text>
</svg>`;
        screenshotUrl = `data:image/svg+xml;base64,${Buffer.from(sampleSvg, 'utf-8').toString('base64')}`;
      }

      const submission = await handleCustomerScreenshotSubmission({
        leadId: `sim_${sessionId}`,
        telegramChatId: null,
        customerName,
        customerHandle: '@test_customer',
        channel: 'simulator',
        planTitle,
        screenshotUrl,
        customerNote,
        config: inlineConfig ?? undefined,
      });

      res.json({
        ok: true,
        ...submission,
      });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Screenshot upload failed.' });
    }
  });

  const isProd = process.env.NODE_ENV === 'production';
  const distDir = path.resolve(process.cwd(), 'dist');

  if (!isProd) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else if (fs.existsSync(distDir)) {
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  await hydrateServerStateFromRemote();
  startTelegramBotIfConfigured();

  const server = app.listen(PORT, '0.0.0.0', () => {
    console.log(`PredictorBot Studio server running on http://0.0.0.0:${PORT}`);
  });

  let shuttingDown = false;
  const gracefulFlush = (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`Received ${signal}, flushing bot state & password to cloud backup...`);
    flushRemoteStateNow()
      .catch(() => {})
      .finally(() => {
        server.close(() => process.exit(0));
        setTimeout(() => process.exit(0), 4000);
      });
  };
  process.on('SIGTERM', () => gracefulFlush('SIGTERM'));
  process.on('SIGINT', () => gracefulFlush('SIGINT'));
}

void startServer();
