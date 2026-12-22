import { GoogleGenAI } from '@google/genai';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  getAdminCredentialSnapshot,
  hydrateAdminCredentialFromRemote,
  setAdminCredentialChangeHook,
} from './adminAuth.ts';
import { DEFAULT_BOT_CONFIG } from '../src/data/defaultBotConfig.ts';
import type {
  BotBehaviorRules,
  BotConfigPayload,
  BotModifierPlanChange,
  BotModifierResult,
  BotProfile,
  BroadcastAudience,
  BroadcastLog,
  ChatTurn,
  CustomerLead,
  DoubtCategory,
  LeadStatus,
  LiveBotStatus,
  PaymentApprovalRequest,
  TrainingSessionLog,
} from '../src/types/bot.ts';

const DATA_DIR = path.resolve(process.cwd(), '.bot-runtime');
const SCREENSHOTS_DIR = path.join(DATA_DIR, 'screenshots');
const CONFIG_FILE = path.join(DATA_DIR, 'config.json');
const LEADS_FILE = path.join(DATA_DIR, 'leads.json');
const PAYMENTS_FILE = path.join(DATA_DIR, 'payments.json');
const TRAINING_LOGS_FILE = path.join(DATA_DIR, 'training-logs.json');
const SCANNER_META_FILE = path.join(DATA_DIR, 'scanner-meta.json');
const BEHAVIOR_RULES_FILE = path.join(DATA_DIR, 'behavior-rules.json');
const AWAITING_UTR_FILE = path.join(DATA_DIR, 'awaiting-utr.json');
const BROADCASTS_FILE = path.join(DATA_DIR, 'broadcasts.json');
const WEBHOOK_META_FILE = path.join(DATA_DIR, 'webhook-meta.json');

export const DEFAULT_BEHAVIOR_RULES: BotBehaviorRules = {
  singlePendingRequestOnly: true,
  requireUtrWithScreenshot: true,
  autoReadScreenshotUtr: true,
  utrDigitsRequired: 12,
  trackApprovedCustomers: true,
  antiTimepassGuard: true,
  qrFollowUpEnabled: true,
  qrFollowUpDelayMinutes: 30,
  postApprovalHostingGuide:
    'Jab approved customer Hosting ya License Key ke baare me pooche: use bolo ki bhai app ke andar hi aapko saari detail milegi, aap app open karke dekho. Agar wo pooche ki "hosting ke baad bhi koi process hai kya?", to bilkul seedha "nahi koi process nahi hai" mat bolo — balki aise samjhao ki bhai abhi aapko sirf hosting par dhyan dena hai, aage ka kuch sochne ki zaroorat nahi hai; jaise hi aap hosting complete karoge aapka app khul jayega aur fir aap app ke andar sab kuch acche se dekh paoge.',
  postApprovalLicenseKeyGuide:
    'Jab approved customer License Key ke baare me pooche: use bolo ki aap app ke andar check karo wahan saari detail hai, aur License Key bilkul final step hai — iske baad koi aur process nahi hai, activate karte hi predictor/hack poora chalne lagega.',
  customWorkflowRules: [],
};

interface AwaitingUtrDraft {
  leadId: string;
  telegramChatId: number | null;
  customerName: string;
  customerHandle: string;
  channel: 'telegram' | 'simulator';
  planTitle: string;
  screenshotUrl: string;
  telegramFileId?: string;
  aiDetectedAmount?: string;
  aiPaymentDateTime?: string;
  aiPaymentApp?: string;
  customerNote: string;
  createdAt: string;
}

interface WebhookMeta {
  enabled: boolean;
  url: string;
}

let activeConfig: BotConfigPayload = structuredClone(DEFAULT_BOT_CONFIG);
let activeLeads: CustomerLead[] = [];
let paymentRequests: PaymentApprovalRequest[] = [];
let trainingLogs: TrainingSessionLog[] = [];
let broadcastLogs: BroadcastLog[] = [];
let behaviorRules: BotBehaviorRules = structuredClone(DEFAULT_BEHAVIOR_RULES);
let awaitingUtrByLead: Record<string, AwaitingUtrDraft> = {};
let webhookMeta: WebhookMeta = { enabled: false, url: '' };
let lastSyncedAt: string | null = null;
let customScannerMeta: { filename: string; mimeType: string } | null = null;

function ensureDirs() {
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
  if (!fs.existsSync(SCREENSHOTS_DIR)) fs.mkdirSync(SCREENSHOTS_DIR, { recursive: true });
}

function loadRuntimeState() {
  try {
    if (fs.existsSync(CONFIG_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf-8')) as Partial<BotConfigPayload>;
      if (parsed?.profile && Array.isArray(parsed?.plans) && Array.isArray(parsed?.doubts)) {
        const mergedProfile = { ...DEFAULT_BOT_CONFIG.profile, ...parsed.profile };
        if (mergedProfile.discountPolicy?.includes('trial ₹299 se shuru hai')) {
          mergedProfile.discountPolicy = DEFAULT_BOT_CONFIG.profile.discountPolicy;
        }
        if (mergedProfile.trainingNotes?.includes('chhote ₹299 trial se check karne bolo')) {
          mergedProfile.trainingNotes = mergedProfile.trainingNotes.replace(
            'chhote ₹299 trial se check karne bolo',
            'apne sabse chhote active starter plan se check karne bolo',
          );
        }
        const cleanedDoubts = parsed.doubts.map((d) => {
          const fallback = DEFAULT_BOT_CONFIG.doubts.find((def) => def.id === d.id);
          if (fallback && /₹299\s*(?:wale|wala|ka)\s*3-day\s*trial/i.test(d.answer)) {
            return { ...d, answer: fallback.answer };
          }
          return d;
        });
        activeConfig = {
          profile: mergedProfile,
          plans: parsed.plans,
          doubts: cleanedDoubts,
        };
        if (!lastSyncedAt) {
          lastSyncedAt = new Date().toISOString();
        }
      }
    }
    if (fs.existsSync(LEADS_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(LEADS_FILE, 'utf-8')) as CustomerLead[];
      if (Array.isArray(parsed)) activeLeads = parsed.slice(0, 100);
    }
    if (fs.existsSync(PAYMENTS_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(PAYMENTS_FILE, 'utf-8')) as PaymentApprovalRequest[];
      if (Array.isArray(parsed)) {
        paymentRequests = parsed.slice(0, 100).map((r) => ({
          ...r,
          utrNumber: typeof r.utrNumber === 'string' ? r.utrNumber : '',
        }));
      }
    }
    if (fs.existsSync(TRAINING_LOGS_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(TRAINING_LOGS_FILE, 'utf-8')) as TrainingSessionLog[];
      if (Array.isArray(parsed)) trainingLogs = parsed.slice(0, 50);
    }
    if (fs.existsSync(BEHAVIOR_RULES_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(BEHAVIOR_RULES_FILE, 'utf-8')) as Partial<BotBehaviorRules>;
      if (parsed && typeof parsed === 'object') {
        const legacyHostingSnippet = 'aapko app ke andar hi bataya jayega';
        const hostingGuide =
          typeof parsed.postApprovalHostingGuide === 'string' &&
          !parsed.postApprovalHostingGuide.includes(legacyHostingSnippet)
            ? parsed.postApprovalHostingGuide
            : DEFAULT_BEHAVIOR_RULES.postApprovalHostingGuide;
        behaviorRules = {
          ...DEFAULT_BEHAVIOR_RULES,
          ...parsed,
          postApprovalHostingGuide: hostingGuide,
          customWorkflowRules: Array.isArray(parsed.customWorkflowRules)
            ? parsed.customWorkflowRules.map((r) => String(r).trim()).filter(Boolean).slice(0, 25)
            : [],
        };
      }
    }
    if (fs.existsSync(BROADCASTS_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(BROADCASTS_FILE, 'utf-8')) as BroadcastLog[];
      if (Array.isArray(parsed)) broadcastLogs = parsed.slice(0, 50);
    }
    if (fs.existsSync(WEBHOOK_META_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(WEBHOOK_META_FILE, 'utf-8')) as Partial<WebhookMeta>;
      if (parsed && typeof parsed.url === 'string') {
        webhookMeta = { enabled: Boolean(parsed.enabled), url: parsed.url };
      }
    }
    if (fs.existsSync(AWAITING_UTR_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(AWAITING_UTR_FILE, 'utf-8')) as Record<
        string,
        AwaitingUtrDraft
      >;
      if (parsed && typeof parsed === 'object') awaitingUtrByLead = parsed;
    }
    if (fs.existsSync(SCANNER_META_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(SCANNER_META_FILE, 'utf-8')) as {
        filename?: string;
        mimeType?: string;
      };
      if (parsed?.filename && parsed?.mimeType) {
        const candidate = path.resolve(DATA_DIR, path.basename(parsed.filename));
        if (candidate.startsWith(DATA_DIR + path.sep) && fs.existsSync(candidate)) {
          customScannerMeta = { filename: path.basename(parsed.filename), mimeType: parsed.mimeType };
        }
      }
    }
  } catch (err) {
    console.warn('Runtime state load skipped:', err instanceof Error ? err.message : String(err));
  }
}

const REMOTE_STATE_KEY = 'predictorbot:state:v1';
let remoteSaveTimer: ReturnType<typeof setTimeout> | null = null;
let hydratingFromRemote = false;

export function isRemotePersistenceEnabled(): boolean {
  return Boolean(
    process.env.UPSTASH_REDIS_REST_URL?.trim() && process.env.UPSTASH_REDIS_REST_TOKEN?.trim(),
  );
}

function getCustomScannerBackupPayload(): { dataUrl: string; mimeType: string } | null {
  if (!customScannerMeta) return null;
  const fullPath = path.resolve(DATA_DIR, path.basename(customScannerMeta.filename));
  if (!fullPath.startsWith(DATA_DIR + path.sep) || !fs.existsSync(fullPath)) return null;
  try {
    const b64 = fs.readFileSync(fullPath).toString('base64');
    return {
      dataUrl: `data:${customScannerMeta.mimeType};base64,${b64}`,
      mimeType: customScannerMeta.mimeType,
    };
  } catch {
    return null;
  }
}

export function getCustomScannerDataUrl(): string {
  return getCustomScannerBackupPayload()?.dataUrl ?? '';
}

function buildRemoteStateSnapshot() {
  return {
    version: 1,
    savedAt: new Date().toISOString(),
    lastSyncedAt,
    config: activeConfig,
    behaviorRules,
    customScanner: getCustomScannerBackupPayload(),
    trainingLogs: trainingLogs.slice(0, 50),
    leads: activeLeads.slice(0, 100),
    payments: paymentRequests.slice(0, 100),
    broadcasts: broadcastLogs.slice(0, 50),
    webhookMeta,
    awaitingUtrByLead,
    adminCredential: getAdminCredentialSnapshot(),
  };
}

async function pushRemoteStateToUpstash(): Promise<void> {
  const baseUrl = process.env.UPSTASH_REDIS_REST_URL?.trim().replace(/\/+$/, '');
  const token = process.env.UPSTASH_REDIS_REST_TOKEN?.trim();
  if (!baseUrl || !token) return;
  try {
    const payload = JSON.stringify(buildRemoteStateSnapshot());
    await fetchWithTimeout(
      `${baseUrl}/set/${encodeURIComponent(REMOTE_STATE_KEY)}`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'text/plain; charset=utf-8',
        },
        body: payload,
      },
      8000,
    );
  } catch (err) {
    console.warn('Remote state sync skipped:', err instanceof Error ? err.message : String(err));
  }
}

function scheduleRemoteStateSave() {
  if (hydratingFromRemote || !isRemotePersistenceEnabled()) return;
  if (remoteSaveTimer) clearTimeout(remoteSaveTimer);
  remoteSaveTimer = setTimeout(() => {
    remoteSaveTimer = null;
    void pushRemoteStateToUpstash();
  }, 450);
}

setAdminCredentialChangeHook(() => {
  scheduleRemoteStateSave();
});

export async function hydrateServerStateFromRemote(): Promise<boolean> {
  const baseUrl = process.env.UPSTASH_REDIS_REST_URL?.trim().replace(/\/+$/, '');
  const token = process.env.UPSTASH_REDIS_REST_TOKEN?.trim();
  if (!baseUrl || !token) return false;
  try {
    const res = await fetchWithTimeout(
      `${baseUrl}/get/${encodeURIComponent(REMOTE_STATE_KEY)}`,
      {
        method: 'GET',
        headers: { Authorization: `Bearer ${token}` },
      },
      8000,
    );
    if (!res.ok) return false;
    const json = (await res.json()) as { result?: string | null };
    if (!json.result || typeof json.result !== 'string') return false;
    const snap = JSON.parse(json.result) as Partial<ReturnType<typeof buildRemoteStateSnapshot>>;
    if (!snap || typeof snap !== 'object') return false;

    hydratingFromRemote = true;
    try {
      if (snap.config?.profile && Array.isArray(snap.config.plans) && Array.isArray(snap.config.doubts)) {
        activeConfig = snap.config;
        lastSyncedAt = snap.lastSyncedAt || snap.savedAt || new Date().toISOString();
        persistJson(CONFIG_FILE, activeConfig);
      }
      if (snap.behaviorRules && typeof snap.behaviorRules === 'object') {
        behaviorRules = { ...DEFAULT_BEHAVIOR_RULES, ...snap.behaviorRules };
        persistJson(BEHAVIOR_RULES_FILE, behaviorRules);
      }
      if (snap.customScanner?.dataUrl) {
        saveCustomScannerImage(snap.customScanner.dataUrl);
      }
      if (Array.isArray(snap.trainingLogs)) {
        trainingLogs = snap.trainingLogs.slice(0, 50);
        persistJson(TRAINING_LOGS_FILE, trainingLogs);
      }
      if (Array.isArray(snap.leads)) {
        activeLeads = snap.leads.slice(0, 100);
        persistJson(LEADS_FILE, activeLeads);
      }
      if (Array.isArray(snap.payments)) {
        paymentRequests = snap.payments.slice(0, 100);
        persistJson(PAYMENTS_FILE, paymentRequests);
      }
      if (Array.isArray(snap.broadcasts)) {
        broadcastLogs = snap.broadcasts.slice(0, 50);
        persistJson(BROADCASTS_FILE, broadcastLogs);
      }
      if (snap.webhookMeta && typeof snap.webhookMeta.url === 'string') {
        webhookMeta = { enabled: Boolean(snap.webhookMeta.enabled), url: snap.webhookMeta.url };
        persistJson(WEBHOOK_META_FILE, webhookMeta);
      }
      if (snap.awaitingUtrByLead && typeof snap.awaitingUtrByLead === 'object') {
        awaitingUtrByLead = snap.awaitingUtrByLead;
        persistJson(AWAITING_UTR_FILE, awaitingUtrByLead);
      }
      if (snap.adminCredential) {
        hydrateAdminCredentialFromRemote(snap.adminCredential);
      }
      pruneOldCompletedPayments();
      console.log('Restored bot configuration, plans, QR & state from Upstash cloud backup.');
      return true;
    } finally {
      hydratingFromRemote = false;
    }
  } catch (err) {
    console.warn('Remote state restore skipped:', err instanceof Error ? err.message : String(err));
    return false;
  }
}

export function exportFullBotBackup() {
  return {
    version: 1,
    exportedAt: new Date().toISOString(),
    syncedAt: lastSyncedAt,
    config: activeConfig,
    behaviorRules,
    customScannerDataUrl: getCustomScannerDataUrl(),
    webhookUrl: webhookMeta.url || '',
  };
}

export function restoreFullBotBackup(input: {
  config?: BotConfigPayload | null;
  behaviorRules?: Partial<BotBehaviorRules> | null;
  customScannerDataUrl?: string | null;
}) {
  if (input.config?.profile && Array.isArray(input.config.plans) && Array.isArray(input.config.doubts)) {
    setActiveBotConfig(input.config);
  }
  if (input.behaviorRules && typeof input.behaviorRules === 'object') {
    setBotBehaviorRules(input.behaviorRules);
  }
  if (typeof input.customScannerDataUrl === 'string' && input.customScannerDataUrl.startsWith('data:image/')) {
    saveCustomScannerImage(input.customScannerDataUrl);
  }
  return {
    config: activeConfig,
    behaviorRules,
    hasCustomScanner: Boolean(customScannerMeta),
    syncedAt: lastSyncedAt,
  };
}

function persistJson(filePath: string, data: unknown) {
  try {
    ensureDirs();
    fs.writeFileSync(filePath, JSON.stringify(data, null, 2), 'utf-8');
    scheduleRemoteStateSave();
  } catch (err) {
    console.warn('Could not persist runtime file:', err instanceof Error ? err.message : String(err));
  }
}

function getIstDateKey(isoOrNow?: string | Date | null): string {
  const dt = isoOrNow ? new Date(isoOrNow) : new Date();
  if (Number.isNaN(dt.getTime())) return '';
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(dt);
}

function ensureApprovedLeadMarked(leadId: string, approvedAtIso: string | null) {
  const lead = activeLeads.find((l) => l.id === leadId);
  if (lead && lead.status !== 'approved') {
    lead.status = 'approved';
    if (!lead.approvedAt) lead.approvedAt = approvedAtIso || new Date().toISOString();
    persistJson(LEADS_FILE, activeLeads);
  }
}

export function pruneOldCompletedPayments(): number {
  const todayIst = getIstDateKey();
  const before = paymentRequests.length;
  const kept: PaymentApprovalRequest[] = [];
  let leadsTouched = false;

  for (const req of paymentRequests) {
    if (req.status === 'pending') {
      kept.push(req);
      continue;
    }
    const dayKey = getIstDateKey(req.reviewedAt || req.createdAt);
    if (dayKey === todayIst) {
      kept.push(req);
    } else if (req.status === 'approved') {
      const lead = activeLeads.find((l) => l.id === req.leadId);
      if (lead && lead.status !== 'approved') {
        lead.status = 'approved';
        if (!lead.approvedAt) lead.approvedAt = req.reviewedAt || req.createdAt;
        leadsTouched = true;
      }
    }
  }

  const removed = before - kept.length;
  if (removed > 0) {
    paymentRequests = kept;
    if (leadsTouched) persistJson(LEADS_FILE, activeLeads);
    persistJson(PAYMENTS_FILE, paymentRequests);
  }
  return removed;
}

export function clearCompletedPaymentHistory(): {
  removedCount: number;
  payments: PaymentApprovalRequest[];
} {
  const before = paymentRequests.length;
  for (const req of paymentRequests) {
    if (req.status === 'approved') {
      ensureApprovedLeadMarked(req.leadId, req.reviewedAt || req.createdAt);
    }
  }
  paymentRequests = paymentRequests.filter((r) => r.status === 'pending');
  const removedCount = before - paymentRequests.length;
  if (removedCount > 0) {
    persistJson(PAYMENTS_FILE, paymentRequests);
  }
  return { removedCount, payments: paymentRequests };
}

loadRuntimeState();
pruneOldCompletedPayments();

export function getActiveBotConfig(): BotConfigPayload {
  return activeConfig;
}

export function setActiveBotConfig(next: BotConfigPayload): BotConfigPayload {
  activeConfig = next;
  lastSyncedAt = new Date().toISOString();
  persistJson(CONFIG_FILE, activeConfig);
  return activeConfig;
}

export function getRuntimeLeads(): CustomerLead[] {
  return activeLeads;
}

export function getLeadById(id: string): CustomerLead | null {
  return activeLeads.find((l) => l.id === id) ?? null;
}

export function getPaymentRequests(): PaymentApprovalRequest[] {
  pruneOldCompletedPayments();
  return paymentRequests;
}

export function getTrainingLogs(): TrainingSessionLog[] {
  return trainingLogs;
}

export function getBotBehaviorRules(): BotBehaviorRules {
  return behaviorRules;
}

export function getBroadcastLogs(): BroadcastLog[] {
  return broadcastLogs;
}

export function setBotBehaviorRules(patch: Partial<BotBehaviorRules>): BotBehaviorRules {
  const nextDigits =
    typeof patch.utrDigitsRequired === 'number' && Number.isFinite(patch.utrDigitsRequired)
      ? Math.max(8, Math.min(20, Math.trunc(patch.utrDigitsRequired)))
      : behaviorRules.utrDigitsRequired;

  const nextDelay =
    typeof patch.qrFollowUpDelayMinutes === 'number' && Number.isFinite(patch.qrFollowUpDelayMinutes)
      ? Math.max(1, Math.min(1440, Math.trunc(patch.qrFollowUpDelayMinutes)))
      : behaviorRules.qrFollowUpDelayMinutes;

  behaviorRules = {
    singlePendingRequestOnly:
      typeof patch.singlePendingRequestOnly === 'boolean'
        ? patch.singlePendingRequestOnly
        : behaviorRules.singlePendingRequestOnly,
    requireUtrWithScreenshot:
      typeof patch.requireUtrWithScreenshot === 'boolean'
        ? patch.requireUtrWithScreenshot
        : behaviorRules.requireUtrWithScreenshot,
    autoReadScreenshotUtr:
      typeof patch.autoReadScreenshotUtr === 'boolean'
        ? patch.autoReadScreenshotUtr
        : behaviorRules.autoReadScreenshotUtr,
    utrDigitsRequired: nextDigits,
    trackApprovedCustomers:
      typeof patch.trackApprovedCustomers === 'boolean'
        ? patch.trackApprovedCustomers
        : behaviorRules.trackApprovedCustomers,
    antiTimepassGuard:
      typeof patch.antiTimepassGuard === 'boolean'
        ? patch.antiTimepassGuard
        : behaviorRules.antiTimepassGuard,
    qrFollowUpEnabled:
      typeof patch.qrFollowUpEnabled === 'boolean'
        ? patch.qrFollowUpEnabled
        : behaviorRules.qrFollowUpEnabled,
    qrFollowUpDelayMinutes: nextDelay,
    postApprovalHostingGuide:
      typeof patch.postApprovalHostingGuide === 'string'
        ? patch.postApprovalHostingGuide.trim().slice(0, 1200)
        : behaviorRules.postApprovalHostingGuide,
    postApprovalLicenseKeyGuide:
      typeof patch.postApprovalLicenseKeyGuide === 'string'
        ? patch.postApprovalLicenseKeyGuide.trim().slice(0, 1200)
        : behaviorRules.postApprovalLicenseKeyGuide,
    customWorkflowRules: Array.isArray(patch.customWorkflowRules)
      ? patch.customWorkflowRules
          .map((r) => String(r).trim().slice(0, 300))
          .filter(Boolean)
          .slice(0, 25)
      : behaviorRules.customWorkflowRules,
  };
  persistJson(BEHAVIOR_RULES_FILE, behaviorRules);
  return behaviorRules;
}

export function hasPendingPaymentRequest(leadId: string): boolean {
  return paymentRequests.some((r) => r.leadId === leadId && r.status === 'pending');
}

export function isLeadApproved(leadId: string): boolean {
  const lead = getLeadById(leadId);
  if (lead && (lead.status === 'approved' || Boolean(lead.approvedAt))) return true;
  return paymentRequests.some((r) => r.leadId === leadId && r.status === 'approved');
}

export function hasAwaitingUtrDraft(leadId: string): boolean {
  return Boolean(awaitingUtrByLead[leadId]);
}

export const MAX_PAYMENT_REJECTIONS_BEFORE_LOCK = 2;
export const PAYMENT_REJECTION_LOCK_HOURS = 10;
const PAYMENT_REJECTION_LOCK_MS = PAYMENT_REJECTION_LOCK_HOURS * 60 * 60 * 1000;

export function formatRemainingCooldown(untilIso: string | null): string {
  if (!untilIso) return '';
  const diffMs = Date.parse(untilIso) - Date.now();
  if (!Number.isFinite(diffMs) || diffMs <= 0) return '';
  const totalMinutes = Math.max(1, Math.ceil(diffMs / 60000));
  const hours = Math.floor(totalMinutes / 60);
  const mins = totalMinutes % 60;
  if (hours > 0 && mins > 0) return `${hours} ghante ${mins} minute`;
  if (hours > 0) return `${hours} ghanta`;
  return `${mins} minute`;
}

export function isLeadCurrentlyBlocked(leadId: string): {
  blocked: boolean;
  permanent: boolean;
  until: string | null;
  reason: 'timepass' | 'payment_rejected_twice' | 'owner' | null;
} {
  const lead = getLeadById(leadId);
  if (!lead) return { blocked: false, permanent: false, until: null, reason: null };
  if (lead.isBlocked) return { blocked: true, permanent: true, until: null, reason: 'owner' };
  if (lead.blockedUntil) {
    const ts = Date.parse(lead.blockedUntil);
    if (!Number.isNaN(ts) && ts > Date.now()) {
      return {
        blocked: true,
        permanent: false,
        until: lead.blockedUntil,
        reason: lead.blockReason ?? 'timepass',
      };
    }
    const wasRejectionLock = lead.blockReason === 'payment_rejected_twice';
    lead.blockedUntil = null;
    lead.blockReason = null;
    if (wasRejectionLock) {
      lead.paymentRejections = 0;
      lead.rejectionResetAt = new Date().toISOString();
    }
    persistJson(LEADS_FILE, activeLeads);
  }
  return { blocked: false, permanent: false, until: null, reason: null };
}

function formatOwnerContactHandle(cfg: BotConfigPayload = activeConfig): string {
  const raw = (cfg.profile.ownerTelegramHandle || '').trim();
  if (!raw) return '';
  if (raw.startsWith('@') || raw.startsWith('http://') || raw.startsWith('https://') || /^\d+$/.test(raw)) {
    return raw;
  }
  return `@${raw}`;
}

export function buildBlockedReplyMessage(blockState: {
  permanent: boolean;
  until: string | null;
  reason: 'timepass' | 'payment_rejected_twice' | 'owner' | null;
}): string {
  const ownerHandle = formatOwnerContactHandle();
  const ownerLine = ownerHandle
    ? ` Adhik jaankari ke liye mere owner se contact karein: ${ownerHandle}`
    : ' Adhik jaankari ke liye mere owner se contact karein.';
  if (blockState.permanent) {
    return `Bhai aapka chat account owner ke dwara limit/block kiya gaya hai.${ownerLine}`;
  }
  if (blockState.reason === 'payment_rejected_twice') {
    const remText = formatRemainingCooldown(blockState.until);
    return `Bhai aapka limit full ho gaya hai — aap already ${MAX_PAYMENT_REJECTIONS_BEFORE_LOCK} baar reject ho chuke ho. Ab aap ${PAYMENT_REJECTION_LOCK_HOURS} ghante baad hi${remText ? ` (lagbhag ${remText} baad)` : ''} nayi request bhej sakte ho aur mujhse chat kar sakte ho.${ownerLine}`;
  }
  return `Bhai aapki chat par abhi temporary limit lagi hui hai. Thodi der baad sirf genuine kaam ya payment ke liye message karna.${ownerLine}`;
}

function getRecentRejectionCountForLead(leadId: string, resetAtIso?: string | null): number {
  const tenHoursAgo = Date.now() - PAYMENT_REJECTION_LOCK_MS;
  const resetTs = resetAtIso ? Date.parse(resetAtIso) : NaN;
  const sinceMs = Number.isFinite(resetTs) ? Math.max(tenHoursAgo, resetTs) : tenHoursAgo;
  return paymentRequests.filter((r) => {
    if (r.leadId !== leadId || r.status !== 'rejected') return false;
    const revTs = r.reviewedAt ? Date.parse(r.reviewedAt) : Date.parse(r.createdAt);
    return Number.isFinite(revTs) && revTs >= sinceMs;
  }).length;
}

export function setLeadBlockedState(leadId: string, blocked: boolean): CustomerLead | null {
  const lead = getLeadById(leadId);
  if (!lead) return null;
  lead.isBlocked = blocked;
  lead.blockedUntil = null;
  lead.blockReason = blocked ? 'owner' : null;
  if (!blocked) {
    lead.spamWarnings = 0;
    lead.paymentRejections = 0;
    lead.rejectionResetAt = new Date().toISOString();
  }
  lead.updatedAt = new Date().toISOString();
  persistJson(LEADS_FILE, activeLeads);
  return lead;
}

function addTrainingLog(entry: TrainingSessionLog) {
  trainingLogs = [entry, ...trainingLogs].slice(0, 50);
  persistJson(TRAINING_LOGS_FILE, trainingLogs);
}

// ============================================================================
// Shared Gemini Clients with True Round-Robin Multi-Key & Multi-Model Rotation
// ============================================================================

type GeminiTextModel = 'gemini-4-hydrogen' | 'gemini-helium' | 'gemini-3.5-flash-lite';
const TEXT_MODEL_TIERS: readonly GeminiTextModel[] = [
  'gemini-4-hydrogen',
  'gemini-helium',
  'gemini-3.5-flash-lite',
];

interface GeminiKeyEntry {
  key: string;
  varName: string;
  slot: number;
}

const aiClientsByKey = new Map<string, GoogleGenAI>();
const audioAiClientsByKey = new Map<string, GoogleGenAI>();
const keyModelCooldownUntil = new Map<string, number>();
const keyAuthCooldownUntil = new Map<string, number>();
const keyLastReason = new Map<string, string>();
let keyRoundRobinIndex = 0;

function keyModelId(apiKey: string, model: string): string {
  return `${apiKey}::${model}`;
}

function isTransientOrTimeoutError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err ?? '');
  return /timed out|timeout|aborted|ContinuationInterruptedError|ECONNRESET|ETIMEDOUT|\b500\b|\b502\b|\b503\b|\b504\b|unavailable|overloaded/i.test(
    msg,
  );
}

function isModelUnavailableError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err ?? '');
  return /\b404\b|not found|unsupported model|model .* not available|is not supported/i.test(msg);
}

function isQuotaOrRateLimitError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err ?? '');
  return /429|RESOURCE_EXHAUSTED|Rate limit|rate_limit|quota|per\s*day|limit:\s*\d+/i.test(msg);
}

function isAuthOrConfigError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err ?? '');
  return /API_KEY_INVALID|API key not valid|invalid[_ ]api[_ ]key|PERMISSION_DENIED|UNAUTHENTICATED|unauthorized|GEMINI_API_KEY is not configured|\b401\b|\b403\b/i.test(
    msg,
  );
}

function isFatalAiConfigOrQuotaError(err: unknown): boolean {
  return isQuotaOrRateLimitError(err) || isAuthOrConfigError(err);
}

function parseRetryCooldownMs(errMsg: string): number {
  const match =
    /retry\s+(?:in|after)\s+(?:(\d+)\s*h)?\s*(?:(\d+)\s*m)?\s*(?:(\d+(?:\.\d+)?)\s*s)?/i.exec(
      errMsg,
    );
  if (match && (match[1] || match[2] || match[3])) {
    const totalMs =
      (Number(match[1] || 0) * 3600 + Number(match[2] || 0) * 60 + Number(match[3] || 0)) * 1000;
    if (totalMs > 0) {
      return Math.min(Math.max(totalMs + 5000, 60_000), 60 * 60 * 1000);
    }
  }
  if (/per\s*day|daily|limit:\s*(?:500|250|200|100|50|20)\b/i.test(errMsg)) {
    return 45 * 60 * 1000;
  }
  return 3 * 60 * 1000;
}

function formatCooldownShort(ms: number): string {
  const mins = Math.max(1, Math.ceil(ms / 60_000));
  return mins >= 60 ? `${Math.round((mins / 60) * 10) / 10}h` : `${mins}m`;
}

function isGeminiKeyEnvName(name: string): boolean {
  if (!/^GEMINI(?:_API)?_KEYS?(?:[_\s-]?[A-Z0-9]+)?$/i.test(name)) return false;
  if (/(?:_URL|_MODEL|_MODELS|_NAME|_COUNT|_ENABLED|_DIR|_PATH|_TIMEOUT|_HOST)$/i.test(name)) {
    return false;
  }
  return true;
}

function getConfiguredGeminiKeyEntries(): GeminiKeyEntry[] {
  const candidates = Object.entries(process.env)
    .filter(([name, val]) => isGeminiKeyEnvName(name) && Boolean(val?.trim()))
    .sort(([a], [b]) => {
      const rank = (k: string) =>
        /^GEMINI_API_KEY$/i.test(k) ? 0 : /^GEMINI_API_KEYS$/i.test(k) ? 1 : 2;
      const diff = rank(a) - rank(b);
      return diff !== 0 ? diff : a.localeCompare(b, undefined, { numeric: true });
    });

  const seen = new Set<string>();
  const entries: GeminiKeyEntry[] = [];

  for (const [varName, rawVal] of candidates) {
    const parts = String(rawVal ?? '')
      .split(/[\s,;]+/)
      .map((s) => s.trim())
      .filter((s) => s.length >= 15 && s !== 'MY_GEMINI_API_KEY');
    parts.forEach((keyVal, idx) => {
      if (seen.has(keyVal)) return;
      seen.add(keyVal);
      const label = parts.length > 1 ? `${varName}#${idx + 1}` : varName;
      entries.push({
        key: keyVal,
        varName: label,
        slot: entries.length + 1,
      });
    });
  }
  return entries;
}

function getGeminiKeyDiagnostics(): {
  geminiKeyCount: number;
  geminiActiveKeysCount: number;
  geminiKeyVarNames: string[];
  geminiKeySummary: Array<{
    slot: number;
    varName: string;
    state: 'ready' | 'cooldown' | 'auth_error';
    note: string;
  }>;
} {
  const entries = getConfiguredGeminiKeyEntries();
  const now = Date.now();
  const summary = entries.map((entry) => {
    const authUntil = keyAuthCooldownUntil.get(entry.key) ?? 0;
    if (authUntil > now) {
      return {
        slot: entry.slot,
        varName: entry.varName,
        state: 'auth_error' as const,
        note: `Auth/Invalid (${formatCooldownShort(authUntil - now)} left)`,
      };
    }
    const readyModels = TEXT_MODEL_TIERS.filter(
      (m) => (keyModelCooldownUntil.get(keyModelId(entry.key, m)) ?? 0) <= now,
    );
    if (readyModels.length > 0) {
      const last = keyLastReason.get(entry.key);
      return {
        slot: entry.slot,
        varName: entry.varName,
        state: 'ready' as const,
        note:
          readyModels.length === TEXT_MODEL_TIERS.length
            ? last || 'Ready (3 models)'
            : `Ready (${readyModels.length}/${TEXT_MODEL_TIERS.length} models)`,
      };
    }
    const soonest = Math.min(
      ...TEXT_MODEL_TIERS.map((m) => keyModelCooldownUntil.get(keyModelId(entry.key, m)) ?? 0),
    );
    return {
      slot: entry.slot,
      varName: entry.varName,
      state: 'cooldown' as const,
      note: `429 cooldown (${formatCooldownShort(Math.max(0, soonest - now))} left)`,
    };
  });

  return {
    geminiKeyCount: entries.length,
    geminiActiveKeysCount: summary.filter((s) => s.state === 'ready').length,
    geminiKeyVarNames: entries.map((e) => e.varName),
    geminiKeySummary: summary,
  };
}

function getRotatedGeminiEntries(): GeminiKeyEntry[] {
  const all = getConfiguredGeminiKeyEntries();
  if (all.length === 0) {
    throw new Error(
      'GEMINI_API_KEY is not configured. Please check your API key in Settings > Secrets.',
    );
  }
  const start = keyRoundRobinIndex % all.length;
  keyRoundRobinIndex = (keyRoundRobinIndex + 1) % all.length;
  const rotated = all.map((_, idx) => all[(start + idx) % all.length]);
  const now = Date.now();
  const nonAuth = rotated.filter((e) => (keyAuthCooldownUntil.get(e.key) ?? 0) <= now);
  return nonAuth.length > 0 ? nonAuth : rotated;
}

function getAiClientForKey(apiKey: string): GoogleGenAI {
  let client = aiClientsByKey.get(apiKey);
  if (!client) {
    client = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
        retryOptions: {
          attempts: 1,
        },
      },
    });
    aiClientsByKey.set(apiKey, client);
  }
  return client;
}

function getAudioAiClientForKey(apiKey: string): GoogleGenAI {
  let client = audioAiClientsByKey.get(apiKey);
  if (!client) {
    client = new GoogleGenAI({
      apiKey,
      apiVersion: 'v1beta',
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
        retryOptions: {
          attempts: 1,
        },
      },
    });
    audioAiClientsByKey.set(apiKey, client);
  }
  return client;
}

type InteractionCreateParams = Parameters<GoogleGenAI['interactions']['create']>[0];

async function createInteractionWithFailover(
  params: Omit<InteractionCreateParams, 'model' | 'store' | 'stream'>,
  timeoutMs: number,
  label: string,
): Promise<{ output_text?: string }> {
  const entries = getRotatedGeminiEntries();
  const now = Date.now();
  const authBlocked = new Set<string>();
  const attempts: Array<{ entry: GeminiKeyEntry; model: GeminiTextModel }> = [];

  // Model-tier major + round-robin keys so every key shares load evenly and one key's
  // cooldown NEVER blocks another key or another model pool.
  for (const model of TEXT_MODEL_TIERS) {
    for (const entry of entries) {
      if ((keyModelCooldownUntil.get(keyModelId(entry.key, model)) ?? 0) <= now) {
        attempts.push({ entry, model });
      }
    }
  }

  // If every (key, model) pair is currently cooled down, retry only the single soonest-expiring pair
  // so dead/quota-exhausted keys aren't slammed repeatedly while still allowing early recovery.
  if (attempts.length === 0) {
    let bestEntry = entries[0];
    let bestModel: GeminiTextModel = TEXT_MODEL_TIERS[0];
    let soonestTs = Number.POSITIVE_INFINITY;
    for (const entry of entries) {
      for (const model of TEXT_MODEL_TIERS) {
        const ts = keyModelCooldownUntil.get(keyModelId(entry.key, model)) ?? 0;
        if (ts < soonestTs) {
          soonestTs = ts;
          bestEntry = entry;
          bestModel = model;
        }
      }
    }
    attempts.push({ entry: bestEntry, model: bestModel });
  }

  let lastErr: unknown;

  for (let i = 0; i < attempts.length; i += 1) {
    const { entry, model } = attempts[i];
    if (authBlocked.has(entry.key)) continue;

    const hasMore = i < attempts.length - 1;
    const ai = getAiClientForKey(entry.key);
    const attemptTimeoutMs = hasMore
      ? timeoutMs > 25000
        ? Math.min(timeoutMs, 12000)
        : Math.min(timeoutMs, 8000)
      : Math.max(timeoutMs, 24000);

    try {
      const requestPayload = {
        ...params,
        model,
        store: false,
        stream: false,
        ...(model === 'gemini-4-hydrogen'
          ? { generation_config: { thinking_level: 'low' as const } }
          : {}),
      } as InteractionCreateParams;
      // Disable SDK internal 32s retry loop so 429/timeout rotates key or model immediately (<1s)
      const result = (await withTimeout(
        ai.interactions.create(requestPayload, {
          timeout_ms: attemptTimeoutMs,
          retries: { strategy: 'none' },
        }),
        attemptTimeoutMs + 500,
        `${label} [K${entry.slot}:${model}]`,
      )) as { output_text?: string };
      keyModelCooldownUntil.delete(keyModelId(entry.key, model));
      keyLastReason.set(entry.key, `Active (${model})`);
      return result;
    } catch (err) {
      lastErr = err;
      const errMsg = err instanceof Error ? err.message : String(err ?? '');
      if (isAuthOrConfigError(err)) {
        authBlocked.add(entry.key);
        keyAuthCooldownUntil.set(entry.key, Date.now() + 60 * 60 * 1000);
        keyLastReason.set(entry.key, '401/403 Auth Invalid');
        console.warn(`[Gemini K${entry.slot} ${entry.varName}] Auth error, cooling key 60m:`, errMsg.slice(0, 140));
        continue;
      }
      if (isQuotaOrRateLimitError(err)) {
        const cdMs = parseRetryCooldownMs(errMsg);
        keyModelCooldownUntil.set(keyModelId(entry.key, model), Date.now() + cdMs);
        keyLastReason.set(entry.key, `429 ${model} (${formatCooldownShort(cdMs)})`);
        console.warn(
          `[Gemini K${entry.slot} ${entry.varName}] 429 on ${model}, rotating (cooldown ${formatCooldownShort(cdMs)}).`,
        );
        continue;
      }
      if (isModelUnavailableError(err)) {
        keyModelCooldownUntil.set(keyModelId(entry.key, model), Date.now() + 60 * 60 * 1000);
        continue;
      }
      if (isTransientOrTimeoutError(err)) {
        keyModelCooldownUntil.set(keyModelId(entry.key, model), Date.now() + 3 * 60 * 1000);
        keyLastReason.set(entry.key, `Timeout/Net ${model}`);
        continue;
      }
      keyLastReason.set(entry.key, `Err ${model}`);
    }
  }

  console.error(
    `${label} exhausted ${attempts.length} Gemini attempts across ${entries.length} keys:`,
    lastErr instanceof Error ? lastErr.message.slice(0, 220) : String(lastErr),
  );
  throw lastErr instanceof Error ? lastErr : new Error(`${label} failed on all Gemini models.`);
}

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms);
    promise
      .then((val) => {
        clearTimeout(timer);
        resolve(val);
      })
      .catch((err) => {
        clearTimeout(timer);
        reject(err);
      });
  });
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs: number,
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

// ============================================================================
// Audio Transcription (Customer Voice Notes & Owner Daily Voice Training)
// ============================================================================

export async function transcribeAudioBase64(
  base64Data: string,
  mimeType: string,
): Promise<string> {
  const cleanMime = mimeType.split(';')[0].trim() || 'audio/webm';
  const transcribeModel = 'gemini-3.5-transcribe';
  const now = Date.now();

  // Primary: gemini-3.5-transcribe via v1beta Interactions API with per-(key, model) cooldowns
  const entries = getRotatedGeminiEntries();
  const readyEntries = entries.filter(
    (e) => (keyModelCooldownUntil.get(keyModelId(e.key, transcribeModel)) ?? 0) <= now,
  );
  for (const entry of readyEntries) {
    try {
      const audioAi = getAudioAiClientForKey(entry.key);
      const interaction = await withTimeout(
        audioAi.interactions.create(
          {
            model: transcribeModel,
            input: [
              {
                type: 'audio',
                data: base64Data,
                mime_type: cleanMime,
              },
              {
                type: 'text',
                text: 'Transcribe this Hindi, Hinglish, or English voice message accurately word for word. Return only the spoken words.',
              },
            ],
            store: false,
          },
          { timeout_ms: 12000, retries: { strategy: 'none' } },
        ),
        12500,
        `Audio transcription [K${entry.slot}]`,
      );
      const out = (interaction.output_text ?? '').trim();
      if (out) return out;
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : String(err ?? '');
      if (isAuthOrConfigError(err)) {
        keyAuthCooldownUntil.set(entry.key, Date.now() + 60 * 60 * 1000);
        keyLastReason.set(entry.key, '401/403 Auth Invalid');
        continue;
      }
      if (isQuotaOrRateLimitError(err)) {
        const cdMs = parseRetryCooldownMs(errMsg);
        keyModelCooldownUntil.set(keyModelId(entry.key, transcribeModel), Date.now() + cdMs);
        continue;
      }
      if (isTransientOrTimeoutError(err) || isModelUnavailableError(err)) {
        keyModelCooldownUntil.set(
          keyModelId(entry.key, transcribeModel),
          Date.now() + (isModelUnavailableError(err) ? 60 : 5) * 60 * 1000,
        );
        continue;
      }
      break;
    }
  }

  // Fallback: multimodal audio transcription via Interactions API with automatic key/model failover
  const fallback = await createInteractionWithFailover(
    {
      input: [
        { type: 'audio', mime_type: cleanMime, data: base64Data },
        {
          type: 'text',
          text: 'Listen to this Hindi/Hinglish/English voice note and transcribe exactly what the speaker said in plain Roman Hinglish or Hindi. Return only the spoken text.',
        },
      ],
    },
    22000,
    'Multimodal audio transcription',
  );
  return (fallback.output_text ?? '').trim();
}

// ============================================================================
// Owner Voice & Chat-Video Training Analyzers
// ============================================================================

const ALLOWED_DOUBT_CATEGORIES = new Set<DoubtCategory>([
  'working',
  'accuracy',
  'payment',
  'setup',
  'trust',
]);

export interface TrainingExtractionResult {
  transcriptOrSummary: string;
  learnedStyle: string;
  extractedDoubts: Array<{
    category: DoubtCategory;
    question: string;
    answer: string;
  }>;
  log: TrainingSessionLog;
}

function sanitizeInactivePricesInText(text: string, plans: BotConfigPayload['plans']): string {
  if (!text) return text;
  const activePlans = plans.filter((p) => p.active).sort((a, b) => a.priceInr - b.priceInr);
  if (activePlans.length === 0) return text;
  const activePrices = new Set(activePlans.map((p) => Math.round(p.priceInr)));
  const lowest = activePlans[0];
  const lowestLabel = `${lowest.title} (${formatInr(lowest.priceInr)})`;

  let out = text;
  for (const stalePrice of [299, 599, 1499, 3999]) {
    if (activePrices.has(stalePrice)) continue;
    const regex = new RegExp(
      `(?:₹|rs\\.?\\s*)?${stalePrice}(?:\\s*(?:wale|wala|ka)\\s*(?:\\d+\\s*-?\\s*day\\s*)?(?:trial|plan|pass)?)?`,
      'gi',
    );
    out = out.replace(regex, lowestLabel);
  }
  return out;
}

const KNOWN_GAME_NAMES = [
  'chicken road',
  'chicken cross',
  'colour prediction',
  'color prediction',
  'colour trading',
  'color trading',
  'dragon tiger',
  'teen patti',
  'andar bahar',
  'big small',
  'lucky jet',
  'win go',
  'jet x',
  'penalty shoot',
  'crash game',
  'balloon game',
  'aviatorx',
  'aviator',
  'avitor',
  'spaceman',
  'zeppelin',
  'mines',
  'ludo',
  'wingo',
  'plinko',
  'roulette',
  'baccarat',
  'blackjack',
  'poker',
  'rummy',
  'limbo',
  'keno',
  'hilo',
  'hi-lo',
  'jetx',
  'slots',
  'satta',
  'matka',
  'dream11',
  'zupee',
  'probo',
  'trx',
  'k3',
  '5d',
  'mpl',
];

function escapeRegexLiteral(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function hasNoGameNameRuleActive(
  trainingNotes = activeConfig.profile.trainingNotes,
  workflowRules = behaviorRules.customWorkflowRules,
  guardrails = activeConfig.profile.guardrails,
): boolean {
  const combined = `${trainingNotes || ''}\n${(workflowRules || []).join('\n')}\n${guardrails || ''}`;
  return /kisi\s*bhi\s*(?:specific\s*)?game\s*ka\s*naam|game(?:s)?\s*(?:ka|ke)\s*naam\s*(?:mat|nahi|na\b)|never\s+(?:proactively\s+)?(?:list|mention|name)\s+(?:any\s+|specific\s+)?game|no\s+(?:specific\s+)?game\s+name|apni\s*taraf\s*se.*game.*naam|list\s*mat\s*karo/i.test(
    combined,
  );
}

/**
 * Removes "pink elephant" game name examples (e.g. "(Aviator, Ludo, Mines, etc.)" or
 * "like Aviator, Ludo or Mines") from rules/notes so fast models never blurt them out under pushback.
 */
function scrubGameExamplesFromRuleText(text: string): string {
  if (!text) return text;
  const gameAlt = KNOWN_GAME_NAMES.map(escapeRegexLiteral).join('|');
  const gameHit = new RegExp(`(?<![a-z0-9])(?:${gameAlt})(?![a-z0-9])`, 'i');
  let out = text;
  // Strip parenthetical lists containing game names
  out = out.replace(/\s*\(([^)]*)\)/g, (full, inner: string) =>
    gameHit.test(inner) ? '' : full,
  );
  // Strip "like X, Y or Z" / "jaise X, Y" / "e.g. X, Y" lists without swallowing trailing rule text
  const listClause = new RegExp(
    `\\s*(?:like|such as|e\\.g\\.,?|jaise)\\s+(?:(?:the|game|games)\\s+)?(?:${gameAlt})(?:\\s*(?:,|\\/|\\bor\\b|\\band\\b|\\baur\\b)\\s*(?:${gameAlt}))*(?:\\s*(?:,|\\/|\\bor\\b|\\band\\b|\\baur\\b)?\\s*etc\\.?)?`,
    'gi',
  );
  out = out.replace(listClause, '');
  // Strip any remaining bare comma/or-joined game names if a negative rule mentions them
  const bareGameList = new RegExp(
    `(?<![a-z0-9])(?:${gameAlt})(?:\\s*(?:,|\\/|\\bor\\b|\\band\\b|\\baur\\b)\\s*(?:${gameAlt}))+(?:\\s*(?:,|\\/|\\bor\\b|\\band\\b|\\baur\\b)?\\s*etc\\.?)?(?![a-z0-9])`,
    'gi',
  );
  out = out.replace(bareGameList, 'specific games');
  return out
    .replace(/\s{2,}/g, ' ')
    .replace(/\s+([.,;:])/g, '$1')
    .replace(/:\s*\./g, '.')
    .trim();
}

function findMentionedGames(text: string): string[] {
  const found: string[] = [];
  const lower = (text || '').toLowerCase();
  for (const game of KNOWN_GAME_NAMES) {
    const re = new RegExp(`(?<![a-z0-9])${escapeRegexLiteral(game)}(?![a-z0-9])`, 'i');
    if (re.test(lower)) found.push(game);
  }
  return found;
}

function enforceNoGameNameLeakGuard(params: {
  reply: string;
  userMessage: string;
  recentHistory?: Array<{ role: 'customer' | 'bot'; text: string }>;
  cfg: BotConfigPayload;
}): string {
  const { reply, userMessage, recentHistory = [], cfg } = params;
  if (
    !hasNoGameNameRuleActive(
      cfg.profile.trainingNotes,
      behaviorRules.customWorkflowRules,
      cfg.profile.guardrails,
    )
  ) {
    return reply;
  }

  const leakedInReply = findMentionedGames(reply);
  if (leakedInReply.length === 0) return reply;

  const isAskingListOrPressuring =
    /kaun\s*[- ]?\s*kaun|kis\s*[- ]?\s*kis|kon\s*[- ]?\s*kon|which\s+game|what\s+game|list|pehle\s+bata|pahle\s+bata|batao\s+tab|naam\s+bata|sab\s+naam|saare\s+game|sare\s+game|all\s+games/i.test(
      userMessage,
    );

  // Allow echoing ONLY a single specific game the customer themselves explicitly typed
  const allowedCustomerGames = new Set<string>(findMentionedGames(userMessage));
  if (!isAskingListOrPressuring) {
    const lastCustomerTurns = recentHistory
      .filter((h) => h.role === 'customer')
      .slice(-2)
      .map((h) => h.text)
      .join(' ');
    for (const g of findMentionedGames(lastCustomerTurns)) {
      allowedCustomerGames.add(g);
    }
  }

  const forbiddenHits = leakedInReply.filter((g) => !allowedCustomerGames.has(g));
  if (forbiddenHits.length === 0) return reply;

  if (isAskingListOrPressuring) {
    return 'Bhai hamare paas sabhi games ka predictor available hai, naam ki list nahi dete. Aapko kis game ka chahiye seedha batao — lena ho to bolo.';
  }
  return 'Bhai hamare paas sabhi games ka predictor available hai. Aapko kis game ka chahiye, seedha uska naam batao.';
}

export function applyTrainerModificationsOnServer(mod: BotModifierResult): {
  config: BotConfigPayload;
  rules: BotBehaviorRules;
} {
  const newDoubts = (mod.extractedDoubts || []).map((d, idx) => ({
    id: `doubt_mod_${Date.now()}_${idx}`,
    category: d.category,
    question: d.question,
    answer: d.answer,
    active: true,
  }));

  const existingNotes = activeConfig.profile.trainingNotes.trim();
  const baseNotes =
    typeof mod.replaceTrainingNotes === 'string' && mod.replaceTrainingNotes.trim()
      ? mod.replaceTrainingNotes.trim().slice(0, 2000)
      : mod.learnedStyle
        ? existingNotes
          ? `${existingNotes}\n- ${mod.learnedStyle}`.slice(-2000)
          : `- ${mod.learnedStyle}`.slice(0, 2000)
        : existingNotes;

  let nextPlans = activeConfig.plans.map((p) => ({ ...p }));
  for (const change of mod.planChanges || []) {
    const targetTitle = change.title.trim().toLowerCase();
    const targetPrice = typeof change.priceInr === 'number' ? Math.round(change.priceInr) : null;
    if (!targetTitle && targetPrice === null) continue;

    const findMatchingIndices = (): number[] => {
      const idxs: number[] = [];
      nextPlans.forEach((p, idx) => {
        const pt = p.title.toLowerCase();
        const titleMatch =
          Boolean(targetTitle) &&
          (pt === targetTitle || pt.includes(targetTitle) || targetTitle.includes(pt));
        const priceMatch = targetPrice !== null && Math.round(p.priceInr) === targetPrice;
        if (titleMatch || (change.action !== 'add' && !targetTitle && priceMatch)) {
          idxs.push(idx);
        } else if (
          (change.action === 'delete' || change.action === 'deactivate') &&
          priceMatch
        ) {
          idxs.push(idx);
        }
      });
      return idxs;
    };

    const matches = findMatchingIndices();
    if (change.action === 'delete') {
      if (matches.length > 0) {
        const removeSet = new Set(matches);
        nextPlans = nextPlans.filter((_, i) => !removeSet.has(i));
      }
    } else if (change.action === 'deactivate') {
      for (const idx of matches) {
        nextPlans[idx] = { ...nextPlans[idx], active: false };
      }
    } else if (change.action === 'update' && matches.length > 0) {
      const idx = matches[0];
      const cur = nextPlans[idx];
      nextPlans[idx] = {
        ...cur,
        ...(typeof change.priceInr === 'number' && change.priceInr > 0
          ? { priceInr: Math.round(change.priceInr) }
          : {}),
        ...(change.duration ? { duration: change.duration } : {}),
        ...(change.targetAudience ? { targetAudience: change.targetAudience } : {}),
        ...(typeof change.active === 'boolean' ? { active: change.active } : {}),
      };
    } else if (
      (change.action === 'add' || (change.action === 'update' && matches.length === 0)) &&
      typeof change.priceInr === 'number' &&
      change.priceInr > 0
    ) {
      nextPlans.push({
        id: `plan_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        title: change.title.trim() || `Plan ${formatInr(change.priceInr)}`,
        duration: change.duration?.trim() || '30 Days',
        priceInr: Math.round(change.priceInr),
        targetAudience: change.targetAudience?.trim() || 'All regular users',
        features: ['Instant App Access', 'Priority Telegram Support'],
        highlighted: false,
        active: change.active ?? true,
        sortOrder: nextPlans.length + 1,
      });
    }
  }

  let nextProfile: BotProfile = {
    ...activeConfig.profile,
    ...mod.profilePatch,
    trainingNotes: baseNotes,
  };

  let nextDoubts = [...newDoubts, ...activeConfig.doubts].slice(0, 80);
  if (mod.cleanStalePricesFromDoubts) {
    nextProfile = {
      ...nextProfile,
      discountPolicy: sanitizeInactivePricesInText(nextProfile.discountPolicy, nextPlans),
      trainingNotes: sanitizeInactivePricesInText(nextProfile.trainingNotes, nextPlans),
    };
    nextDoubts = nextDoubts.map((d) => ({
      ...d,
      answer: sanitizeInactivePricesInText(d.answer, nextPlans),
    }));
  }

  const hasReplaceWorkflow =
    Array.isArray(mod.replaceWorkflowRules) && mod.replaceWorkflowRules.length > 0;
  const candidateWorkflowRules = hasReplaceWorkflow
    ? (mod.replaceWorkflowRules || []).map((r) => r.trim()).filter(Boolean)
    : [
        ...behaviorRules.customWorkflowRules,
        ...(mod.addedWorkflowRules || []).map((r) => r.trim()).filter(Boolean),
      ];

  const enforceNoGameScrub = hasNoGameNameRuleActive(
    baseNotes,
    candidateWorkflowRules,
    nextProfile.guardrails,
  );
  if (enforceNoGameScrub) {
    nextProfile = {
      ...nextProfile,
      trainingNotes: scrubGameExamplesFromRuleText(nextProfile.trainingNotes),
    };
    nextDoubts = nextDoubts.map((d) => ({
      ...d,
      question: scrubGameExamplesFromRuleText(d.question),
      answer: scrubGameExamplesFromRuleText(d.answer),
    }));
  }

  const nextConfig: BotConfigPayload = {
    profile: nextProfile,
    plans: nextPlans,
    doubts: nextDoubts,
  };
  const savedConfig = setActiveBotConfig(nextConfig);

  let savedRules = behaviorRules;
  const hasBehaviorPatch = Object.keys(mod.behaviorPatch || {}).length > 0;
  const hasNewWorkflowRules = (mod.addedWorkflowRules || []).length > 0 || hasReplaceWorkflow;
  if (hasBehaviorPatch || hasNewWorkflowRules || enforceNoGameScrub) {
    const cleanedRules = candidateWorkflowRules
      .map((r) => (enforceNoGameScrub ? scrubGameExamplesFromRuleText(r) : r))
      .filter((r) => {
        if (!enforceNoGameScrub) return Boolean(r);
        // Drop old conflicting rule that asks to confirm specific game examples
        return !/strictly acknowledge and confirm the exact game requested.*without bringing up/i.test(r);
      });
    const mergedRules = Array.from(new Set(cleanedRules)).slice(-25);

    savedRules = setBotBehaviorRules({
      ...(mod.behaviorPatch || {}),
      customWorkflowRules: mergedRules,
    });
  }

  return { config: savedConfig, rules: savedRules };
}

export async function runAiBotTrainer(params: {
  commandText?: string;
  audioBase64?: string;
  audioMimeType?: string;
  imageBase64?: string;
  imageMimeType?: string;
  videoBase64?: string;
  videoMimeType?: string;
  mode?: 'auto' | 'customer_chat_example' | 'bot_mistake_fix';
  autoApply?: boolean;
}): Promise<BotModifierResult> {
  let cleanCommand = (params.commandText ?? '').trim();

  if (params.audioBase64 && params.audioMimeType) {
    const spoken = await transcribeAudioBase64(params.audioBase64, params.audioMimeType);
    if (!spoken && !cleanCommand && !params.imageBase64 && !params.videoBase64) {
      throw new Error('Voice note me koi clear aawaz sunai nahi di. Kripya dobara record karein.');
    }
    if (spoken) {
      cleanCommand = cleanCommand ? `${cleanCommand}\nVoice Note: ${spoken}` : spoken;
    }
  }

  if (!cleanCommand && !params.imageBase64 && !params.videoBase64) {
    throw new Error('Kripya koi instruction likho/bolo, ya screenshot/video upload karo.');
  }

  const mode = params.mode ?? 'auto';
  const source: TrainingSessionLog['source'] = params.videoBase64
    ? 'video'
    : params.imageBase64
      ? 'screenshot'
      : params.audioBase64
        ? 'voice'
        : 'ai_trainer';

  const currentPlansSummary = activeConfig.plans
    .map(
      (p) =>
        `- "${p.title}" (${p.duration}): ₹${p.priceInr} [active=${p.active}]`,
    )
    .join('\n');

  const currentDoubtsSummary = activeConfig.doubts
    .filter((d) => d.active)
    .slice(0, 12)
    .map((d) => `- Q: ${d.question} -> A: ${d.answer.slice(0, 160)}`)
    .join('\n');

  const modeDirective =
    mode === 'customer_chat_example'
      ? `MODE: CUSTOMER CHAT TRAINING EXAMPLE. The owner attached a screenshot or video showing how THEY personally talk to customers. Carefully study their exact Hindi/Hinglish phrases, reassurance style, pricing style, and Q&A answers. Extract those Q&A pairs and speaking rules so the bot copies their exact human style.`
      : mode === 'bot_mistake_fix'
        ? `MODE: BOT MISTAKE / BUG FIX FROM SCREENSHOT OR VIDEO. The owner attached a screenshot or video showing a mistake or bad reply from the bot. Carefully inspect what went wrong (wrong price like ₹299 when owner uses custom plans, repetitive reply, confusing answer, ignoring custom rules, etc.) and fix it completely via planChanges, profilePatch, replaceTrainingNotes, cleanStalePricesFromDoubts, addedWorkflowRules, or extractedDoubts.`
        : `MODE: ALL-IN-ONE AI BOT ENGINEER. Understand the owner's instruction (and any attached screenshot or video) and automatically apply every fix, plan change, style update, Q&A, or rule change requested.`;

  const promptText = `You are the live AI Bot Engineer inside PredictorBot Studio — just like a senior AI co-builder sitting with the business owner. You directly control and modify their live Telegram sales bot!

${modeDirective}

CURRENT LIVE BOT CONFIGURATION:
- Bot Name: ${activeConfig.profile.botName}
- Product Name: ${activeConfig.profile.productName}
- Discount Policy: ${activeConfig.profile.discountPolicy}
- UPI ID: ${activeConfig.profile.upiId}
- Current Training Notes:
${activeConfig.profile.trainingNotes || '(none)'}
- Current Custom Workflow Rules (OBEY/CLEAN/REPLACE IF CONFLICTING):
${behaviorRules.customWorkflowRules.length > 0 ? behaviorRules.customWorkflowRules.map((r, i) => `  ${i + 1}. ${r}`).join('\n') : '  (none)'}
- Current Plans in Database:
${currentPlansSummary || '(none)'}
- Current Active Doubts/Q&A:
${currentDoubtsSummary || '(none)'}
- Current Functional Switches:
  * singlePendingRequestOnly: ${behaviorRules.singlePendingRequestOnly}
  * requireUtrWithScreenshot: ${behaviorRules.requireUtrWithScreenshot}
  * autoReadScreenshotUtr: ${behaviorRules.autoReadScreenshotUtr}
  * utrDigitsRequired: ${behaviorRules.utrDigitsRequired}
  * trackApprovedCustomers: ${behaviorRules.trackApprovedCustomers}
  * antiTimepassGuard: ${behaviorRules.antiTimepassGuard}
  * qrFollowUpEnabled: ${behaviorRules.qrFollowUpEnabled}
  * qrFollowUpDelayMinutes: ${behaviorRules.qrFollowUpDelayMinutes}

OWNER'S MESSAGE / VOICE INSTRUCTION:
"${cleanCommand || '(Analyze the uploaded screenshot/video and update the bot accordingly)'}"

CRITICAL RULES FOR RULE-TRAINING & ANTI-LEAK (VERY IMPORTANT):
- NEVER write forbidden example words or specific game names inside "learnedStyle", "replaceTrainingNotes", "addedWorkflowRules", "replaceWorkflowRules", or "extractedDoubts" when the owner asks NOT to mention/list them! Describe the rule abstractly (e.g., "Never list or mention any specific game name unless the customer named it first").
- Whenever the owner corrects a mistake or changes behavior, CHECK "Current Custom Workflow Rules" and "Current Training Notes". If ANY older rule conflicts or duplicates, ALWAYS return "replaceWorkflowRules" (complete cleaned list without conflicting/duplicate rules) and/or "replaceTrainingNotes" so the bot never gets confused by contradicting rules!

CRITICAL RULES FOR PLAN & PRICE UPDATES:
- If the owner says to ONLY show their own plans (or remove/hide old plans like ₹299, ₹599, ₹1499, ₹3999, or keep only ₹499 and ₹899), you MUST:
  1) Use "planChanges" with action="delete" or action="deactivate" for every unwanted plan title currently in Current Plans in Database!
  2) Set "cleanStalePricesFromDoubts": true so old prices like ₹299 are automatically scrubbed from discountPolicy, trainingNotes, and default Q&As.
  3) Add/update any missing custom plans the owner mentioned.

Return ONLY valid JSON:
1. summary: Warm, clear Hinglish reply (2-4 lines) telling the owner EXACTLY what you saw and what you fixed/updated in the live bot right now.
2. learnedStyle: Concise new speaking-style rule to append to trainingNotes (empty string if replaceTrainingNotes used or none needed).
3. replaceTrainingNotes: Rewrite/clean existing trainingNotes whenever removing outdated prices, duplicates, or conflicting rules; otherwise empty string.
4. cleanStalePricesFromDoubts: Boolean — set true if plan prices changed or old plans were removed/deactivated.
5. profilePatch: ONLY include changed keys.
6. behaviorPatch: ONLY include changed functional switches/guides.
7. addedWorkflowRules: Array of concise new runtime workflow rules to add (leave empty if using replaceWorkflowRules).
8. replaceWorkflowRules: Complete cleaned array of workflow rules ONLY when replacing/removing conflicting/duplicate old rules; otherwise omit or empty array.
9. planChanges: Array of plan edits (action: 'add' | 'update' | 'delete' | 'deactivate').
10. extractedDoubts: Any customer Q&A pairs extracted from screenshot/video/command.`;

  const inputParts: Array<
    | { type: 'text'; text: string }
    | { type: 'image'; mime_type: string; data: string }
    | { type: 'video'; mime_type: string; data: string }
  > = [];

  if (params.imageBase64 && params.imageMimeType) {
    inputParts.push({
      type: 'image',
      mime_type: params.imageMimeType,
      data: params.imageBase64,
    });
  }
  if (params.videoBase64 && params.videoMimeType) {
    inputParts.push({
      type: 'video',
      mime_type: params.videoMimeType,
      data: params.videoBase64,
    });
  }
  inputParts.push({ type: 'text', text: promptText });

  const response = await createInteractionWithFailover(
    {
      input: inputParts.length === 1 ? promptText : inputParts,
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: {
          type: 'object',
          properties: {
            summary: { type: 'string' },
            learnedStyle: { type: 'string' },
            replaceTrainingNotes: { type: 'string' },
            cleanStalePricesFromDoubts: { type: 'boolean' },
            profilePatch: {
              type: 'object',
              properties: {
                botName: { type: 'string' },
                productName: { type: 'string' },
                welcomeMessage: { type: 'string' },
                ownerPersona: { type: 'string' },
                discountPolicy: { type: 'string' },
                upiId: { type: 'string' },
                paymentInstructions: { type: 'string' },
                appDeliveryMessage: { type: 'string' },
              },
            },
            behaviorPatch: {
              type: 'object',
              properties: {
                singlePendingRequestOnly: { type: 'boolean' },
                requireUtrWithScreenshot: { type: 'boolean' },
                autoReadScreenshotUtr: { type: 'boolean' },
                utrDigitsRequired: { type: 'integer' },
                trackApprovedCustomers: { type: 'boolean' },
                antiTimepassGuard: { type: 'boolean' },
                qrFollowUpEnabled: { type: 'boolean' },
                qrFollowUpDelayMinutes: { type: 'integer' },
                postApprovalHostingGuide: { type: 'string' },
                postApprovalLicenseKeyGuide: { type: 'string' },
              },
            },
            addedWorkflowRules: {
              type: 'array',
              items: { type: 'string' },
            },
            replaceWorkflowRules: {
              type: 'array',
              items: { type: 'string' },
            },
            planChanges: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  action: { type: 'string', enum: ['add', 'update', 'delete', 'deactivate'] },
                  title: { type: 'string' },
                  duration: { type: 'string' },
                  priceInr: { type: 'number' },
                  targetAudience: { type: 'string' },
                  active: { type: 'boolean' },
                },
                required: ['action', 'title'],
              },
            },
            extractedDoubts: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  category: {
                    type: 'string',
                    enum: ['working', 'accuracy', 'payment', 'setup', 'trust'],
                  },
                  question: { type: 'string' },
                  answer: { type: 'string' },
                },
                required: ['category', 'question', 'answer'],
              },
            },
          },
          required: ['summary', 'learnedStyle', 'addedWorkflowRules', 'planChanges', 'extractedDoubts'],
        },
      },
    },
    params.videoBase64 ? 48000 : 30000,
    'AI Bot Trainer',
  );

  const parsed = JSON.parse((response.output_text ?? '{}').trim()) as {
    summary?: string;
    learnedStyle?: string;
    replaceTrainingNotes?: string;
    cleanStalePricesFromDoubts?: boolean;
    profilePatch?: Partial<BotProfile>;
    behaviorPatch?: Partial<BotBehaviorRules>;
    addedWorkflowRules?: string[];
    replaceWorkflowRules?: string[];
    planChanges?: BotModifierPlanChange[];
    extractedDoubts?: Array<{ category?: string; question?: string; answer?: string }>;
  };

  const profilePatch: Partial<BotProfile> = {};
  const rawProfile = parsed.profilePatch ?? {};
  const allowedProfileKeys: Array<keyof BotProfile> = [
    'botName',
    'productName',
    'welcomeMessage',
    'ownerPersona',
    'discountPolicy',
    'upiId',
    'paymentInstructions',
    'appDeliveryMessage',
  ];
  for (const key of allowedProfileKeys) {
    const val = rawProfile[key];
    if (typeof val === 'string' && val.trim().length > 0) {
      (profilePatch as Record<string, string>)[key] = val.trim().slice(0, 800);
    }
  }

  const behaviorPatch: Partial<BotBehaviorRules> = {};
  const rawBehavior = parsed.behaviorPatch ?? {};
  if (typeof rawBehavior.singlePendingRequestOnly === 'boolean') {
    behaviorPatch.singlePendingRequestOnly = rawBehavior.singlePendingRequestOnly;
  }
  if (typeof rawBehavior.requireUtrWithScreenshot === 'boolean') {
    behaviorPatch.requireUtrWithScreenshot = rawBehavior.requireUtrWithScreenshot;
  }
  if (typeof rawBehavior.autoReadScreenshotUtr === 'boolean') {
    behaviorPatch.autoReadScreenshotUtr = rawBehavior.autoReadScreenshotUtr;
  }
  if (typeof rawBehavior.utrDigitsRequired === 'number' && rawBehavior.utrDigitsRequired >= 8) {
    behaviorPatch.utrDigitsRequired = Math.min(20, Math.trunc(rawBehavior.utrDigitsRequired));
  }
  if (typeof rawBehavior.trackApprovedCustomers === 'boolean') {
    behaviorPatch.trackApprovedCustomers = rawBehavior.trackApprovedCustomers;
  }
  if (typeof rawBehavior.antiTimepassGuard === 'boolean') {
    behaviorPatch.antiTimepassGuard = rawBehavior.antiTimepassGuard;
  }
  if (typeof rawBehavior.qrFollowUpEnabled === 'boolean') {
    behaviorPatch.qrFollowUpEnabled = rawBehavior.qrFollowUpEnabled;
  }
  if (typeof rawBehavior.qrFollowUpDelayMinutes === 'number' && rawBehavior.qrFollowUpDelayMinutes >= 5) {
    behaviorPatch.qrFollowUpDelayMinutes = Math.min(240, Math.trunc(rawBehavior.qrFollowUpDelayMinutes));
  }
  if (typeof rawBehavior.postApprovalHostingGuide === 'string' && rawBehavior.postApprovalHostingGuide.trim()) {
    behaviorPatch.postApprovalHostingGuide = rawBehavior.postApprovalHostingGuide.trim().slice(0, 1200);
  }
  if (typeof rawBehavior.postApprovalLicenseKeyGuide === 'string' && rawBehavior.postApprovalLicenseKeyGuide.trim()) {
    behaviorPatch.postApprovalLicenseKeyGuide = rawBehavior.postApprovalLicenseKeyGuide.trim().slice(0, 1200);
  }

  const addedWorkflowRules = (parsed.addedWorkflowRules ?? [])
    .map((r) => String(r).trim().slice(0, 300))
    .filter(Boolean)
    .slice(0, 6);
  const replaceWorkflowRules = Array.isArray(parsed.replaceWorkflowRules)
    ? parsed.replaceWorkflowRules
        .map((r) => String(r).trim().slice(0, 300))
        .filter(Boolean)
        .slice(0, 25)
    : [];

  const planChanges: BotModifierPlanChange[] = (parsed.planChanges ?? [])
    .filter((p) => p && (typeof p.title === 'string' || typeof p.priceInr === 'number'))
    .slice(0, 10)
    .map((p) => ({
      action:
        p.action === 'add' || p.action === 'delete' || p.action === 'deactivate'
          ? p.action
          : 'update',
      title: String(p.title ?? '').trim().slice(0, 80),
      duration: typeof p.duration === 'string' ? p.duration.trim().slice(0, 40) : undefined,
      priceInr:
        typeof p.priceInr === 'number' && Number.isFinite(p.priceInr)
          ? Math.max(0, Math.round(p.priceInr))
          : undefined,
      targetAudience:
        typeof p.targetAudience === 'string' ? p.targetAudience.trim().slice(0, 100) : undefined,
      active: typeof p.active === 'boolean' ? p.active : undefined,
    }));

  const extractedDoubts = (parsed.extractedDoubts ?? [])
    .slice(0, 10)
    .map((d) => ({
      category: ALLOWED_DOUBT_CATEGORIES.has(d.category as DoubtCategory)
        ? (d.category as DoubtCategory)
        : 'trust',
      question: String(d.question ?? '').trim().slice(0, 240),
      answer: String(d.answer ?? '').trim().slice(0, 1200),
    }))
    .filter((d) => d.question && d.answer);

  const learnedStyle = String(parsed.learnedStyle ?? '').trim().slice(0, 600);
  const replaceTrainingNotes =
    typeof parsed.replaceTrainingNotes === 'string' && parsed.replaceTrainingNotes.trim()
      ? parsed.replaceTrainingNotes.trim().slice(0, 2000)
      : undefined;
  const cleanStalePricesFromDoubts = Boolean(
    parsed.cleanStalePricesFromDoubts ||
      planChanges.some((c) => c.action === 'delete' || c.action === 'deactivate'),
  );

  const changesSummary: string[] = [];
  if (Object.keys(profilePatch).length > 0) {
    changesSummary.push(`Profile updated (${Object.keys(profilePatch).join(', ')})`);
  }
  if (Object.keys(behaviorPatch).length > 0) {
    changesSummary.push(`Live bot functions updated (${Object.keys(behaviorPatch).join(', ')})`);
  }
  if (replaceWorkflowRules.length > 0) {
    changesSummary.push(`Workflow rules cleaned (${replaceWorkflowRules.length} active rule(s))`);
  } else if (addedWorkflowRules.length > 0) {
    changesSummary.push(`${addedWorkflowRules.length} new workflow rule(s) added`);
  }
  if (planChanges.length > 0) {
    changesSummary.push(`${planChanges.length} pricing plan change(s) applied`);
  }
  if (cleanStalePricesFromDoubts) {
    changesSummary.push('Purane default rates clean kar diye gaye');
  }
  if (extractedDoubts.length > 0) {
    changesSummary.push(`${extractedDoubts.length} Q&A pair(s) learned`);
  }
  if (learnedStyle || replaceTrainingNotes) {
    changesSummary.push('Speaking & behavior rules updated');
  }

  const summary =
    String(parsed.summary ?? '').trim() ||
    'Samajh gaya bhai! Maine live bot me saare updates apply kar diye hain.';

  const log: TrainingSessionLog = {
    id: `train_${source}_${Date.now()}`,
    source,
    createdAt: new Date().toISOString(),
    transcriptOrSummary:
      cleanCommand.slice(0, 500) ||
      (source === 'screenshot'
        ? '[Screenshot Uploaded for AI Bot Training]'
        : '[Video Uploaded for AI Bot Training]'),
    learnedStyle: learnedStyle || summary.slice(0, 300),
    extractedCount:
      extractedDoubts.length +
      (replaceWorkflowRules.length > 0
        ? replaceWorkflowRules.length
        : addedWorkflowRules.length) +
      planChanges.length,
  };
  addTrainingLog(log);

  const modResult: BotModifierResult = {
    summary,
    transcriptOrSummary:
      cleanCommand ||
      (source === 'screenshot'
        ? 'Uploaded Screenshot Analysis'
        : 'Uploaded Video Analysis'),
    learnedStyle,
    replaceTrainingNotes,
    cleanStalePricesFromDoubts,
    profilePatch,
    behaviorPatch,
    addedWorkflowRules,
    ...(replaceWorkflowRules.length > 0 ? { replaceWorkflowRules } : {}),
    planChanges,
    extractedDoubts,
    changesSummary,
    log,
  };

  if (params.autoApply !== false) {
    const applied = applyTrainerModificationsOnServer(modResult);
    modResult.updatedConfig = applied.config;
    modResult.updatedRules = applied.rules;
  }

  return modResult;
}

export async function analyzeOwnerModificationCommand(
  commandText: string,
  source: 'voice' | 'command' = 'command',
): Promise<BotModifierResult> {
  return runAiBotTrainer({
    commandText,
    autoApply: false,
    mode: 'auto',
  });
}

export async function analyzeOwnerVoiceTraining(
  base64Data: string,
  mimeType: string,
): Promise<BotModifierResult> {
  return runAiBotTrainer({
    audioBase64: base64Data,
    audioMimeType: mimeType,
    autoApply: false,
    mode: 'auto',
  });
}

export async function analyzeChatVideoTraining(
  base64Data: string,
  mimeType: string,
): Promise<TrainingExtractionResult> {
  const cleanMime = mimeType.split(';')[0].trim() || 'video/mp4';
  const response = await createInteractionWithFailover(
    {
      input: [
        { type: 'video', mime_type: cleanMime, data: base64Data },
        {
          type: 'text',
          text: `Watch this screen recording video of the owner chatting with real customers on Telegram/WhatsApp about their Predictor product.
Analyze carefully:
1. summary: Brief summary of the customer conversation shown in the video.
2. learnedStyle: Exactly how the owner talks (slang, Hinglish words, short/long sentences, tone, how they reassure customers and close deals).
3. extractedDoubts: Every real customer question/objection seen in the video and the exact reply style the owner gave (in natural Hinglish/Hindi).`,
        },
      ],
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: {
          type: 'object',
          properties: {
            summary: { type: 'string' },
            learnedStyle: { type: 'string' },
            extractedDoubts: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  category: {
                    type: 'string',
                    enum: ['working', 'accuracy', 'payment', 'setup', 'trust'],
                  },
                  question: { type: 'string' },
                  answer: { type: 'string' },
                },
                required: ['category', 'question', 'answer'],
              },
            },
          },
          required: ['summary', 'learnedStyle', 'extractedDoubts'],
        },
      },
    },
    45000,
    'Chat video training analysis',
  );

  const parsed = JSON.parse((response.output_text ?? '{}').trim()) as {
    summary?: string;
    learnedStyle?: string;
    extractedDoubts?: Array<{ category?: string; question?: string; answer?: string }>;
  };

  const extractedDoubts = (parsed.extractedDoubts ?? [])
    .slice(0, 10)
    .map((d) => ({
      category: ALLOWED_DOUBT_CATEGORIES.has(d.category as DoubtCategory)
        ? (d.category as DoubtCategory)
        : 'trust',
      question: String(d.question ?? '').trim().slice(0, 240),
      answer: String(d.answer ?? '').trim().slice(0, 1200),
    }))
    .filter((d) => d.question && d.answer);

  const summary = String(parsed.summary ?? 'Customer chat video analyzed.').trim().slice(0, 500);
  const learnedStyle = String(parsed.learnedStyle ?? '').trim().slice(0, 600);

  const log: TrainingSessionLog = {
    id: `train_vid_${Date.now()}`,
    source: 'video',
    createdAt: new Date().toISOString(),
    transcriptOrSummary: summary,
    learnedStyle,
    extractedCount: extractedDoubts.length,
  };
  addTrainingLog(log);

  return {
    transcriptOrSummary: summary,
    learnedStyle,
    extractedDoubts,
    log,
  };
}

// ============================================================================
// QR Scanner & Payment Screenshot Storage
// ============================================================================

export function saveCustomScannerImage(dataUrl: string): { scannerUrl: string } {
  const match = /^data:(image\/(?:png|jpeg|jpg|webp));base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl.trim());
  if (!match) {
    throw new Error('Only PNG, JPG, or WEBP QR scanner images are supported.');
  }
  const mimeType = match[1] === 'image/jpg' ? 'image/jpeg' : match[1];
  const ext = mimeType === 'image/png' ? 'png' : mimeType === 'image/webp' ? 'webp' : 'jpg';
  const buf = Buffer.from(match[2], 'base64');
  if (buf.byteLength === 0 || buf.byteLength > 2 * 1024 * 1024) {
    throw new Error('Scanner image must be under 2MB.');
  }

  ensureDirs();
  const filename = `scanner.${ext}`;
  const fullPath = path.resolve(DATA_DIR, filename);
  if (!fullPath.startsWith(DATA_DIR + path.sep)) {
    throw new Error('Invalid scanner path.');
  }
  fs.writeFileSync(fullPath, buf);
  customScannerMeta = { filename, mimeType };
  persistJson(SCANNER_META_FILE, customScannerMeta);
  return { scannerUrl: `/api/bot/scanner?v=${Date.now()}` };
}

export function clearCustomScannerImage() {
  if (customScannerMeta) {
    const fullPath = path.resolve(DATA_DIR, path.basename(customScannerMeta.filename));
    if (fullPath.startsWith(DATA_DIR + path.sep) && fs.existsSync(fullPath)) {
      fs.unlinkSync(fullPath);
    }
  }
  customScannerMeta = null;
  if (fs.existsSync(SCANNER_META_FILE)) fs.unlinkSync(SCANNER_META_FILE);
  scheduleRemoteStateSave();
}

function escapeXml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export function getScannerImageResponse(): { buffer: Buffer; mimeType: string } {
  if (customScannerMeta) {
    const fullPath = path.resolve(DATA_DIR, path.basename(customScannerMeta.filename));
    if (fullPath.startsWith(DATA_DIR + path.sep) && fs.existsSync(fullPath)) {
      return {
        buffer: fs.readFileSync(fullPath),
        mimeType: customScannerMeta.mimeType,
      };
    }
  }

  const upi = escapeXml(activeConfig.profile.upiId || 'yourupi@oksbi');
  const title = escapeXml(activeConfig.profile.productName || 'Smart Predictor');
  const modules: string[] = [];
  const size = 21;
  const cell = 8;
  const offsetX = 76;
  const offsetY = 78;
  const seedStr = `${upi}:${title}`;
  let hash = 2166136261;
  for (let i = 0; i < seedStr.length; i++) {
    hash ^= seedStr.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  const isFinder = (r: number, c: number) =>
    (r < 7 && c < 7) || (r < 7 && c >= size - 7) || (r >= size - 7 && c < 7);

  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      let dark = false;
      if (isFinder(r, c)) {
        const lr = r >= size - 7 ? r - (size - 7) : r;
        const lc = c >= size - 7 ? c - (size - 7) : c;
        dark =
          lr === 0 ||
          lr === 6 ||
          lc === 0 ||
          lc === 6 ||
          (lr >= 2 && lr <= 4 && lc >= 2 && lc <= 4);
      } else {
        const v = Math.imul(hash ^ (r * 31 + c * 17), 2654435761) >>> 0;
        dark = (v & 1) === 1;
      }
      if (dark) {
        modules.push(
          `<rect x="${offsetX + c * cell}" y="${offsetY + r * cell}" width="${cell}" height="${cell}" fill="#0F172A"/>`,
        );
      }
    }
  }

  const svg = `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="320" height="360" viewBox="0 0 320 360">
  <rect width="320" height="360" rx="18" fill="#FFFFFF" stroke="#E2E8F0" stroke-width="2"/>
  <rect x="0" y="0" width="320" height="58" rx="18" fill="#0F172A"/>
  <rect x="0" y="38" width="320" height="20" fill="#0F172A"/>
  <text x="160" y="27" text-anchor="middle" fill="#FFFFFF" font-family="system-ui, sans-serif" font-size="14" font-weight="700">${title}</text>
  <text x="160" y="46" text-anchor="middle" fill="#94A3B8" font-family="system-ui, sans-serif" font-size="11">SCAN &amp; PAY VIA ANY UPI APP</text>
  <rect x="64" y="66" width="192" height="192" rx="10" fill="#F8FAFC" stroke="#CBD5E1" stroke-width="1.5"/>
  ${modules.join('')}
  <text x="160" y="286" text-anchor="middle" fill="#0F172A" font-family="monospace" font-size="13" font-weight="600">${upi}</text>
  <text x="160" y="310" text-anchor="middle" fill="#475569" font-family="system-ui, sans-serif" font-size="11">Payment ke baad screenshot chat me bhejein</text>
  <text x="160" y="336" text-anchor="middle" fill="#94A3B8" font-family="system-ui, sans-serif" font-size="10">GPay · PhonePe · Paytm · BHIM UPI</text>
</svg>`;
  return { buffer: Buffer.from(svg, 'utf-8'), mimeType: 'image/svg+xml' };
}

export function saveScreenshotBuffer(buf: Buffer, ext: 'png' | 'jpg' | 'webp'): string {
  ensureDirs();
  const filename = `pay_${Date.now()}_${Math.random().toString(36).slice(2, 8)}.${ext}`;
  const fullPath = path.resolve(SCREENSHOTS_DIR, filename);
  if (!fullPath.startsWith(SCREENSHOTS_DIR + path.sep)) {
    throw new Error('Invalid screenshot path.');
  }
  fs.writeFileSync(fullPath, buf);
  return `/api/bot/screenshots/${filename}`;
}

export function saveScreenshotDataUrl(dataUrl: string): string {
  const match = /^data:(image\/(?:png|jpeg|jpg|webp));base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl.trim());
  if (!match) {
    throw new Error('Please upload a valid PNG, JPG, or WEBP payment screenshot.');
  }
  const mime = match[1];
  const ext: 'png' | 'jpg' | 'webp' =
    mime === 'image/png' ? 'png' : mime === 'image/webp' ? 'webp' : 'jpg';
  const buf = Buffer.from(match[2], 'base64');
  if (buf.byteLength === 0 || buf.byteLength > 3 * 1024 * 1024) {
    throw new Error('Screenshot must be under 3MB.');
  }
  return saveScreenshotBuffer(buf, ext);
}

export function readScreenshotFile(filename: string): { buffer: Buffer; mimeType: string } | null {
  const safe = path.basename(filename);
  if (!/^pay_[a-zA-Z0-9_]+\.(png|jpg|webp)$/.test(safe)) return null;
  const fullPath = path.resolve(SCREENSHOTS_DIR, safe);
  if (!fullPath.startsWith(SCREENSHOTS_DIR + path.sep) || !fs.existsSync(fullPath)) {
    return null;
  }
  const ext = path.extname(safe).toLowerCase();
  const mimeType = ext === '.png' ? 'image/png' : ext === '.webp' ? 'image/webp' : 'image/jpeg';
  return { buffer: fs.readFileSync(fullPath), mimeType };
}

export function updateRuntimeLeadStatus(id: string, status: LeadStatus): CustomerLead | null {
  const found = activeLeads.find((l) => l.id === id);
  if (!found) return null;
  found.status = status;
  found.updatedAt = new Date().toISOString();
  persistJson(LEADS_FILE, activeLeads);
  return found;
}

export function appendTurnsToLead(params: {
  id: string;
  customerName: string;
  customerHandle: string;
  channel: 'telegram' | 'simulator';
  telegramChatId?: number | null;
  interestedPlan: string;
  status: LeadStatus;
  turns: ChatTurn[];
  lastMessage: string;
  scannerSent?: boolean;
}): CustomerLead {
  const now = new Date().toISOString();
  const existing = activeLeads.find((l) => l.id === params.id);

  if (existing) {
    existing.lastMessage = params.lastMessage.slice(0, 600);
    existing.messageCount += 1;
    existing.updatedAt = now;
    if (typeof params.telegramChatId === 'number') {
      existing.telegramChatId = params.telegramChatId;
    }
    if (params.interestedPlan) existing.interestedPlan = params.interestedPlan;
    if (existing.status !== 'closed' && existing.status !== 'approved') {
      if (existing.status !== 'payment_pending' || params.status === 'approved' || params.status === 'closed') {
        existing.status = params.status;
      }
    }
    if (params.scannerSent && existing.status !== 'approved' && existing.status !== 'payment_pending') {
      existing.scannerSentAt = now;
      existing.followUpCount = 0;
    }
    if (params.status === 'payment_pending' || params.status === 'approved') {
      existing.scannerSentAt = null;
    }
    existing.transcript = [...existing.transcript, ...params.turns].slice(-30);
    activeLeads = [existing, ...activeLeads.filter((l) => l.id !== existing.id)];
    persistJson(LEADS_FILE, activeLeads);
    return existing;
  }

  const created: CustomerLead = {
    id: params.id,
    customerName: params.customerName.slice(0, 80),
    customerHandle: params.customerHandle.slice(0, 80),
    channel: params.channel,
    telegramChatId: params.telegramChatId ?? null,
    interestedPlan: params.interestedPlan.slice(0, 80),
    status: params.status,
    lastMessage: params.lastMessage.slice(0, 600),
    messageCount: 1,
    updatedAt: now,
    scannerSentAt: params.scannerSent ? now : null,
    followUpCount: 0,
    spamWarnings: 0,
    isBlocked: false,
    blockedUntil: null,
    transcript: params.turns.slice(-30),
  };
  activeLeads = [created, ...activeLeads].slice(0, 1000);
  persistJson(LEADS_FILE, activeLeads);
  return created;
}

export function hydrateLeadsFromCloud(cloudLeads: CustomerLead[]): CustomerLead[] {
  if (!Array.isArray(cloudLeads) || cloudLeads.length === 0) return activeLeads;
  const byId = new Map<string, CustomerLead>();
  for (const existing of activeLeads) {
    byId.set(existing.id, existing);
  }

  let changed = false;
  for (const item of cloudLeads) {
    if (!item || typeof item.id !== 'string' || !item.id.trim()) continue;
    const current = byId.get(item.id);
    if (!current) {
      byId.set(item.id, {
        ...item,
        transcript: Array.isArray(item.transcript) ? item.transcript.slice(-30) : [],
      });
      changed = true;
    } else if (
      item.updatedAt &&
      current.updatedAt &&
      item.updatedAt > current.updatedAt &&
      (item.messageCount ?? 0) > (current.messageCount ?? 0)
    ) {
      byId.set(item.id, {
        ...current,
        ...item,
        transcript:
          Array.isArray(item.transcript) && item.transcript.length > 0
            ? item.transcript.slice(-30)
            : current.transcript,
      });
      changed = true;
    }
  }

  if (changed) {
    activeLeads = Array.from(byId.values())
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      .slice(0, 1000);
    persistJson(LEADS_FILE, activeLeads);
  }
  return activeLeads;
}

function formatInr(amount: number): string {
  return `₹${Math.round(amount).toLocaleString('en-IN')}`;
}

function findPlanPrice(planTitle: string, config: BotConfigPayload): number | null {
  if (!planTitle) return null;
  const lower = planTitle.toLowerCase();
  const match = config.plans.find(
    (p) => p.title.toLowerCase() === lower || lower.includes(p.title.toLowerCase()),
  );
  return match ? match.priceInr : null;
}

export function resolvePlanForPayment(params: {
  selectedPlan?: string;
  userText?: string;
  replyText?: string;
  leadInterestedPlan?: string;
  config?: BotConfigPayload;
}): { planTitle: string; amountInr: number | null } {
  const cfg = params.config ?? activeConfig;
  const activePlans = cfg.plans
    .filter((p) => p.active && p.priceInr > 0)
    .sort((a, b) => a.sortOrder - b.sortOrder);

  if (activePlans.length === 0) {
    return { planTitle: params.selectedPlan || '', amountInr: null };
  }

  const findMatch = (text: string) => {
    const clean = text.trim().toLowerCase();
    if (!clean) return null;
    const byTitle = activePlans.find(
      (p) =>
        clean === p.title.toLowerCase() ||
        clean.includes(p.title.toLowerCase()) ||
        p.title.toLowerCase().includes(clean),
    );
    if (byTitle) return byTitle;

    const byPrice = activePlans.find((p) => {
      const num = String(Math.round(p.priceInr));
      return new RegExp(`(?:₹|rs\\.?|inr|\\b)${num}\\b`, 'i').test(clean);
    });
    return byPrice ?? null;
  };

  const candidates = [
    params.selectedPlan || '',
    params.userText || '',
    params.leadInterestedPlan || '',
    params.replyText || '',
  ];

  for (const candidate of candidates) {
    const matched = findMatch(candidate);
    if (matched) {
      return { planTitle: matched.title, amountInr: Math.round(matched.priceInr) };
    }
  }

  if (activePlans.length === 1) {
    return {
      planTitle: activePlans[0].title,
      amountInr: Math.round(activePlans[0].priceInr),
    };
  }

  return { planTitle: params.selectedPlan || '', amountInr: null };
}

// ============================================================================
// Never-Stuck Human-Style AI Reply Engine (with Retry + Empathetic Fallback)
// ============================================================================

function buildHumanSalesSystemInstruction(
  config: BotConfigPayload,
  context?: {
    isApprovedCustomer?: boolean;
    hasPendingPayment?: boolean;
    awaitingUtr?: boolean;
  },
): string {
  const activePlanObjs = config.plans
    .filter((p) => p.active)
    .sort((a, b) => a.sortOrder - b.sortOrder);

  const activePlans = activePlanObjs
    .map(
      (p) =>
        `- ${p.title} (${p.duration}): ${formatInr(p.priceInr)} — ${p.targetAudience}. Features: ${p.features.join(', ')}`,
    )
    .join('\n');

  const noGameNamesActive = hasNoGameNameRuleActive(
    config.profile.trainingNotes,
    behaviorRules.customWorkflowRules,
    config.profile.guardrails,
  );
  const safeDiscountPolicy = sanitizeInactivePricesInText(config.profile.discountPolicy, config.plans);
  const rawTrainingNotes = sanitizeInactivePricesInText(config.profile.trainingNotes, config.plans);
  const safeTrainingNotes = noGameNamesActive
    ? scrubGameExamplesFromRuleText(rawTrainingNotes)
    : rawTrainingNotes;

  const activeDoubts = config.doubts
    .filter((d) => d.active)
    .map((d) => {
      const q = noGameNamesActive ? scrubGameExamplesFromRuleText(d.question) : d.question;
      const rawA = sanitizeInactivePricesInText(d.answer, config.plans);
      const a = noGameNamesActive ? scrubGameExamplesFromRuleText(rawA) : rawA;
      return `Customer Sawal: ${q}\nOwner ka Exact Jawab: ${a}`;
    })
    .join('\n\n');

  const languageRule =
    config.profile.replyLanguage === 'hindi'
      ? 'Customer se bilkul natural bolchal ki Hindi me baat karo.'
      : config.profile.replyLanguage === 'english'
        ? 'Talk naturally like a real human seller in casual English (match Hindi/Hinglish if customer writes in Hindi/Hinglish).'
        : 'Customer se bilkul asli insaan ki tarah WhatsApp/Telegram Hinglish me baat karo (agar customer shuddh Hindi ya English likhe to usi me match karo).';

  const sanitizedWorkflowRules = behaviorRules.customWorkflowRules
    .map((r) => (noGameNamesActive ? scrubGameExamplesFromRuleText(r) : r))
    .filter((r) =>
      noGameNamesActive
        ? !/strictly acknowledge and confirm the exact game requested.*without bringing up/i.test(r)
        : Boolean(r),
    );
  const customRulesText =
    sanitizedWorkflowRules.length > 0
      ? `\n${sanitizedWorkflowRules.map((r, i) => `- ${r}`).join('\n')}`
      : '';

  const supremeOwnerBlock =
    noGameNamesActive || safeTrainingNotes || sanitizedWorkflowRules.length > 0
      ? `\nSUPREME OWNER-TRAINED OVERRIDES (HIGHEST PRIORITY — NEVER BREAK EVEN IF CUSTOMER BEGS, INSISTS, OR THREATENS NOT TO BUY):${
          noGameNamesActive
            ? `\n- ABSOLUTE NO-GAME-NAMES RULE: NEVER write ANY specific game's name in your reply unless the customer typed that exact game name first. Even if customer asks "kaun-kaun se games hain?", "naam batao", or pressures "pehle batao tabhi lunga", NEVER give a list or example! Reply ONLY in 1-2 short lines: "Bhai hamare paas sabhi games ka predictor available hai, alag se list nahi dete. Aapko kis game ka chahiye seedha batao — lena ho to bolo."`
            : ''
        }${safeTrainingNotes ? `\n${safeTrainingNotes}` : ''}${customRulesText}\n`
      : '';

  const customerStateBlock = context?.isApprovedCustomer && behaviorRules.trackApprovedCustomers
    ? `\nCURRENT CUSTOMER ACCOUNT STATUS: **APPROVED BUYER (APP ALREADY DELIVERED)**
IMPORTANT: Ye customer PEHLE HI APPROVED ho chuka hai aur isko App link/file mil chuka hai!
- Isko dobara shuru se app ka plan ya QR scanner mat bhejo jab tak ye khud naya plan na maange.
- POST-APPROVAL HOSTING RULE: ${behaviorRules.postApprovalHostingGuide}
- POST-APPROVAL LICENSE KEY RULE: ${behaviorRules.postApprovalLicenseKeyGuide}`
    : context?.hasPendingPayment
      ? `\nCURRENT CUSTOMER ACCOUNT STATUS: **PAYMENT PENDING OWNER VERIFICATION**
Ye customer apna payment screenshot aur UTR bhej chuka hai aur owner abhi verify kar rahe hain. Agar ye status pooche ya dubara request dalne ki baat kare, to pyaar se bolo ki aapki pehli request verification me hai, approve ya reject hone tak thoda wait karo (nayi request abhi mat bhejo).`
      : context?.awaitingUtr
        ? `\nCURRENT CUSTOMER ACCOUNT STATUS: **AWAITING ${behaviorRules.utrDigitsRequired}-DIGIT UTR NUMBER**
Customer ne payment screenshot bhej diya hai par abhi ${behaviorRules.utrDigitsRequired}-digit ka UTR / Reference ID / Transaction ID nahi bheja hai. Jo bhi pooche uska jawab dekar end me pyaar se yaad dilao ki payment receipt me se ${behaviorRules.utrDigitsRequired} digit ka UTR (ya Reference ID / Transaction ID) bhej de taaki aap approve kar sako.`
        : '';

  return `You ARE the busy, high-demand real human seller/owner personally replying on Telegram to sell "${config.profile.productName}". You are NOT a bot and NEVER talk like customer care or a script.
${customerStateBlock}
${supremeOwnerBlock}
CORE BUSY SELLER & ATTITUDE RULES:
1. ULTRA-SHORT REPLIES ONLY (1 TO 2 CRISP LINES MAX): Keep every reply super short, sharp, and direct (maximum 12 to 28 words — only list active plan rates cleanly when asked). NEVER write long paragraphs, long stories, or unnecessary explanations. Samjho, seedha point bolo, aur hatao!
2. BUSY SELLER ATTITUDE & SELF-RESPECT: Talk like a busy top seller who has 20 other buyers waiting. Stay polite and honest, but carry natural attitude — NEVER beg, chase, or over-convince anyone!
   - If customer hesitates or wastes time ("soch ke bataunga", "trust nahi hai", "free demo do"): cut it short confidently ("Bhai kaam 100% real hai, lena ho to plan batao QR bheju — demo ya faltu timepass ke liye time nahi hai.").
   - If customer asks doubts repeatedly without buying: give a crisp 1-line direct reply ("Bhai already bata diya — sabse chhote active plan se khud test kar lo, lena hai to bolo.").
3. STRICT ACTIVE PLANS ONLY RULE: Customer ko SIRF neeche "ACTIVE PLANS & RATES" section me diye gaye plans aur exact INR prices hi batane hain. Koi purana/inactive plan ya price KABHI mat bolna!
4. READ EXACT CONTEXT: Understand what the customer JUST asked and answer THAT exact point in 1-2 lines — NEVER repeat a reply you already sent earlier!
5. PREDICTOR = "HACK" SLANG RULE: Many customers call a Predictor tool "hack", "game hack", "mod", or "trick" ("hack dega ya nhi", "hack kitne ka hai"). Treat "hack" as our Predictor product ("${config.profile.productName}"). NEVER refuse or lecture about hacking policies — answer casually in 1-2 lines like the real seller.
6. MOODS:
   - Confused ("kya", "samjha nahi"): clarify in 1 short line.
   - Scam fear ("loss hua hai", "real hena"): calm 1-2 line assurance ("Samajhta hu bhai, isliye force nahi kar raha — chhote starter plan se khud dekh lo, tasalli ho tab lena.").
   - Angry/rude: stay cool, unbothered, 1-line direct answer.
7. POST-APPROVAL HOSTING & LICENSE KEY FUNNEL (IF ASKED):
   - Hosting Guide: ${behaviorRules.postApprovalHostingGuide}
   - License Key Guide: ${behaviorRules.postApprovalLicenseKeyGuide}
8. ${languageRule}
9. Owner speaking style: ${config.profile.ownerPersona}
10. SALES & SCANNER FLOW:
   - Check VERIFIED SAVED Q&A below first and reply concisely in that exact meaning (using ONLY active plan prices).
   - When asked price/rates, share ONLY the active plan list cleanly and ask kaunsa plan chahiye.
   - Set "sendScanner": true ONLY when customer explicitly asks for QR/scanner/UPI/payment ("qr do", "scanner bhejo", "upi do", "pay karna hai") OR confirms buying a specific plan right now (and is NOT approved/pending). Whenever "sendScanner" is true, ALWAYS fill "selectedPlan" with the exact active plan title. Otherwise "sendScanner": false!
   - When customer pays, remind in 1 short line to send screenshot${behaviorRules.requireUtrWithScreenshot ? ` + ${behaviorRules.utrDigitsRequired}-digit UTR` : ''}.
   - NEVER share the app link before owner approves payment.

ACTIVE PLANS & RATES (ONLY SHARE THESE):
${activePlans || 'No active plans configured yet.'}

DISCOUNT POLICY:
${safeDiscountPolicy}

UPI ID & PAYMENT NOTE:
UPI: ${config.profile.upiId}
${config.profile.paymentInstructions}

VERIFIED SAVED Q&A:
${activeDoubts || 'Answer honestly and persuasively based on the active plans and product details.'}

STRICT BOUNDARIES:
${config.profile.guardrails}`;
}

function shouldAllowScannerSend(
  userMessage: string,
  selectedPlan: string,
  modelWantsScanner: boolean,
  isApprovedCustomer?: boolean,
): boolean {
  const lower = userMessage.toLowerCase();
  if (isApprovedCustomer && /hosting|license|licence|key|process|step/i.test(lower)) {
    return false;
  }
  const explicitPaymentIntent =
    /\b(qr|scanner|scaner|upi|pay|payment|phonepe|gpay|paytm|bhej do|bhejo|de do|dedo|lena hai|kharid|buy|karna hai)\b/i.test(
      lower,
    ) ||
    /(qr|scanner|upi)\s*(do|de|bhej)/i.test(lower);

  if (explicitPaymentIntent && /\b(qr|scanner|scaner|upi|pay|payment)\b/i.test(lower)) {
    return true;
  }
  if (!modelWantsScanner) return false;
  if (explicitPaymentIntent && (selectedPlan.length > 0 || /plan|trial|weekly|monthly|lifetime|pass/i.test(lower))) {
    return true;
  }
  return false;
}

function applyAntiTimepassPolicy(
  leadId: string | undefined,
  isApproved: boolean,
  isTimepassFlag: boolean,
  userText: string,
): { overrideReply: string | null } {
  if (!behaviorRules.antiTimepassGuard || isApproved || !leadId) {
    return { overrideReply: null };
  }

  // Heuristic check for pure gibberish/flood trolling in addition to AI detection
  const clean = userText.trim();
  const looksGibberish =
    clean.length >= 12 &&
    (/(.)\1{6,}/.test(clean) || (!/\s/.test(clean) && /^[bcdfghjklmnpqrstvwxyz]{12,}$/i.test(clean)));

  if (!isTimepassFlag && !looksGibberish) {
    return { overrideReply: null };
  }

  const lead = getLeadById(leadId);
  const nextStrikes = (lead?.spamWarnings ?? 0) + 1;
  if (lead) {
    lead.spamWarnings = nextStrikes;
    if (nextStrikes >= 3) {
      lead.blockedUntil = new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString();
      lead.blockReason = 'timepass';
    }
    persistJson(LEADS_FILE, activeLeads);
  }

  if (nextStrikes >= 3) {
    return {
      overrideReply:
        'Bhai maine aapko pehle bhi samjhaya tha ki faltu timepass mat karo. Ab aapki chat par 2 ghante ki temporary limit lag gayi hai — jab sach me predictor lena ho tab dobara message karna.',
    };
  }

  return {
    overrideReply:
      'Bhai dekho main yahan sirf predictor lene ya genuine doubts solve karne ke liye baitha hoon — faltu ka timepass mat karo warna aapki chat par limit lag jayegi. Agar lena hai ya koi genuine sawal hai to seedha pooch lo.',
  };
}

export async function generateHumanBotReply(params: {
  message: string;
  history?: Array<{ role: 'customer' | 'bot'; text: string }>;
  config?: BotConfigPayload;
  isVoiceInput?: boolean;
  leadId?: string;
}): Promise<{
  reply: string;
  sendScanner: boolean;
  selectedPlan: string;
  detectedIntent: LeadStatus;
  blocked?: boolean;
}> {
  const cfg = params.config ?? activeConfig;
  const trimmed = (params.message ?? '').trim();

  if (params.leadId) {
    const blockState = isLeadCurrentlyBlocked(params.leadId);
    if (blockState.blocked) {
      return {
        reply: buildBlockedReplyMessage(blockState),
        sendScanner: false,
        selectedPlan: '',
        detectedIntent: 'closed',
        blocked: true,
      };
    }
  }

  if (trimmed === '/start') {
    return {
      reply: cfg.profile.welcomeMessage,
      sendScanner: false,
      selectedPlan: '',
      detectedIntent: 'new',
    };
  }

  const isApproved = params.leadId ? isLeadApproved(params.leadId) : false;
  const hasPending = params.leadId ? hasPendingPaymentRequest(params.leadId) : false;
  const awaitingUtr = params.leadId ? hasAwaitingUtrDraft(params.leadId) : false;

  const recentHistory = (params.history ?? []).slice(-12);
  const transcriptText = recentHistory
    .map((h) => `${h.role === 'customer' ? 'Customer' : 'Owner'}: ${h.text}`)
    .join('\n');

  const voiceHint = params.isVoiceInput ? ' (Customer sent a Voice Message saying this)' : '';
  const prompt = transcriptText
    ? `Recent Conversation:\n${transcriptText}\n\nLatest Customer Message${voiceHint}: ${trimmed}\n\nRespond directly as the real human seller to the customer's exact latest message above. Do NOT repeat your previous replies.`
    : `Latest Customer Message${voiceHint}: ${trimmed}\n\nRespond directly as the real human seller.`;

  const systemInstruction = buildHumanSalesSystemInstruction(cfg, {
    isApprovedCustomer: isApproved,
    hasPendingPayment: hasPending,
    awaitingUtr,
  });

  // Primary: Structured JSON via Interactions API (automatic gemini-4-hydrogen -> gemini-3.5-flash-lite failover)
  try {
    const response = await createInteractionWithFailover(
      {
        input: prompt,
        system_instruction: systemInstruction,
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'object',
            properties: {
              reply: {
                type: 'string',
                description:
                  'Natural, specific, fresh human Hinglish/Hindi seller reply directly answering the customer.',
              },
              sendScanner: {
                type: 'boolean',
                description:
                  'Set true ONLY if customer explicitly requested QR/scanner/UPI or confirmed buying a specific plan right now. Otherwise false.',
              },
              selectedPlan: {
                type: 'string',
                description: 'Specific plan title customer chose, or empty string if none chosen yet.',
              },
              detectedIntent: {
                type: 'string',
                enum: ['new', 'doubt_resolved', 'ready_to_buy'],
              },
              isTimepassOrAbuse: {
                type: 'boolean',
                description:
                  'Set true ONLY if the user is purely trolling, sending gibberish, flirting/joking off-topic repeatedly, or wasting time with zero intent to inquire or buy. Genuine doubts, price questions, scam fears, or confusion like "real hena?" are FALSE.',
              },
            },
            required: ['reply', 'sendScanner', 'selectedPlan', 'detectedIntent', 'isTimepassOrAbuse'],
          },
        },
      },
      20000,
      'Human seller JSON reply',
    );

    const rawText = (response.output_text ?? '').trim();
    if (rawText) {
      try {
        const parsed = JSON.parse(rawText) as {
          reply?: string;
          sendScanner?: boolean;
          selectedPlan?: string;
          detectedIntent?: LeadStatus;
          isTimepassOrAbuse?: boolean;
        };

        const guard = applyAntiTimepassPolicy(
          params.leadId,
          isApproved,
          Boolean(parsed.isTimepassOrAbuse),
          trimmed,
        );
        if (guard.overrideReply) {
          return {
            reply: guard.overrideReply,
            sendScanner: false,
            selectedPlan: '',
            detectedIntent: 'doubt_resolved',
          };
        }

        const rawReply = (parsed.reply ?? '').trim();
        if (rawReply) {
          const reply = enforceNoGameNameLeakGuard({
            reply: rawReply,
            userMessage: trimmed,
            recentHistory: params.history,
            cfg,
          });
          const pickedPlan = (parsed.selectedPlan ?? '').trim().slice(0, 80);
          const allowScanner = shouldAllowScannerSend(
            trimmed,
            pickedPlan,
            Boolean(parsed.sendScanner),
            isApproved,
          );
          return {
            reply,
            sendScanner: allowScanner,
            selectedPlan: pickedPlan,
            detectedIntent: isApproved
              ? 'approved'
              : parsed.detectedIntent === 'ready_to_buy' || allowScanner
                ? 'ready_to_buy'
                : parsed.detectedIntent === 'new'
                  ? 'new'
                  : 'doubt_resolved',
          };
        }
      } catch {
        const allowScanner = shouldAllowScannerSend(trimmed, '', false, isApproved);
        return {
          reply: enforceNoGameNameLeakGuard({
            reply: rawText,
            userMessage: trimmed,
            recentHistory: params.history,
            cfg,
          }),
          sendScanner: allowScanner,
          selectedPlan: '',
          detectedIntent: isApproved ? 'approved' : allowScanner ? 'ready_to_buy' : 'doubt_resolved',
        };
      }
    }
  } catch (err) {
    // Do NOT waste time calling plain-text fallback when API quota/key is exhausted
    if (isFatalAiConfigOrQuotaError(err)) {
      throw err;
    }
    // Retry cleanly with plain-text Interactions failover below
  }

  // Secondary: Plain-text interaction retry (handles any JSON formatting edge case)
  const plainResp = await createInteractionWithFailover(
    {
      input: `${prompt}\n\nReply directly in 2-3 short, natural Hinglish lines like the real seller.`,
      system_instruction: systemInstruction,
    },
    18000,
    'Human seller plain reply',
  );
  const plainText = (plainResp.output_text ?? '').trim();
  if (!plainText) {
    throw new Error('Gemini returned an empty reply. Please check API quota in Settings > Secrets.');
  }
  const allowScanner = shouldAllowScannerSend(trimmed, '', false, isApproved);
  return {
    reply: enforceNoGameNameLeakGuard({
      reply: plainText,
      userMessage: trimmed,
      recentHistory: params.history,
      cfg,
    }),
    sendScanner: allowScanner,
    selectedPlan: '',
    detectedIntent: isApproved ? 'approved' : allowScanner ? 'ready_to_buy' : 'doubt_resolved',
  };
}

// ============================================================================
// Payment Approval Requests, 1-Pending Lock, 12-Digit UTR & Automatic App Delivery
// ============================================================================

export function extractUtrNumber(text: string, digits = behaviorRules.utrDigitsRequired): string | null {
  const clean = text.replace(/[\s-]+/g, ' ');
  const exactRegex = new RegExp(`(?<!\\d)(\\d{${digits}})(?!\\d)`);
  const match = exactRegex.exec(clean);
  if (match) return match[1];
  // Also handle spaced 12-digit numbers like "4123 4567 8901"
  const compactDigits = text.replace(/\D/g, '');
  if (compactDigits.length === digits) return compactDigits;
  return null;
}

export async function inspectPaymentScreenshotWithAI(params: {
  screenshotUrl: string;
  imageBuffer?: Buffer;
  imageMimeType?: string;
}): Promise<{
  isPaymentScreenshot: boolean;
  verificationChecked: boolean;
  verificationNote: string;
  utrNumber: string;
  aiDetectedAmount: string;
  aiPaymentDateTime: string;
  aiPaymentApp: string;
}> {
  const uncheckedResult = {
    isPaymentScreenshot: true,
    verificationChecked: false,
    verificationNote: 'AI check unavailable',
    utrNumber: '',
    aiDetectedAmount: '',
    aiPaymentDateTime: '',
    aiPaymentApp: '',
  };

  // Allow synthetic SVG test receipts from the built-in Simulator button
  if (params.screenshotUrl.startsWith('data:image/svg+xml')) {
    return {
      ...uncheckedResult,
      verificationNote: 'Simulator test receipt',
    };
  }

  let base64Data = '';
  let mimeType = params.imageMimeType || 'image/jpeg';

  if (params.imageBuffer && params.imageBuffer.byteLength > 0) {
    base64Data = params.imageBuffer.toString('base64');
  } else if (params.screenshotUrl.startsWith('/api/bot/screenshots/')) {
    const filename = params.screenshotUrl.split('/').pop() || '';
    const file = readScreenshotFile(filename);
    if (file) {
      base64Data = file.buffer.toString('base64');
      mimeType = file.mimeType;
    }
  } else if (params.screenshotUrl.startsWith('data:image/')) {
    const match = /^data:(image\/(?:png|jpeg|jpg|webp));base64,([A-Za-z0-9+/=]+)$/.exec(
      params.screenshotUrl.trim(),
    );
    if (match) {
      mimeType = match[1] === 'image/jpg' ? 'image/jpeg' : match[1];
      base64Data = match[2];
    }
  }

  if (!base64Data) {
    return uncheckedResult;
  }

  try {
    const resp = await createInteractionWithFailover(
      {
        input: [
          { type: 'image', data: base64Data, mime_type: mimeType },
          {
            type: 'text',
            text: `You are a strict payment verification inspector for an Indian UPI business.
First verify whether this image ACTUALLY shows real payment details and is GENUINELY a completed/sent/processing UPI or bank payment screenshot (PhonePe, Google Pay, Paytm, BHIM, Amazon Pay, CRED, Navi, FamPay, Super.money, bank UPI/IMPS/NEFT receipt).
To set isPaymentScreenshot = TRUE, the image MUST clearly show real payment details (at minimum: a visible paid/transferred amount AND payment status such as Paid/Successful/Completed/Sent/Processing OR a visible UPI Ref/UTR/Transaction ID on a real payment app receipt screen).

Mark isPaymentScreenshot = FALSE for:
- Selfies, personal photos, memes, wallpapers, game screenshots, Telegram/WhatsApp chat screenshots
- Blank/black/blurry unreadable images, stickers, unrelated documents
- Unpaid QR codes / scanner images, app home screens, bank balance checks, payment-failed / cancelled / declined screens
- Anything that does NOT contain real payment receipt details.

Also extract:
1. isPaymentScreenshot: boolean (true ONLY if genuinely a payment screenshot with visible payment details).
2. verificationNote: Short reason (e.g. "Valid PhonePe payment receipt" or "Not a payment screenshot - chat/selfie/random image").
3. utrNumber: The exact ${behaviorRules.utrDigitsRequired}-digit UTR / UPI Ref No. / Reference ID / UPI Transaction ID visible in the image (digits only, or empty string if not clearly visible/cutoff).
4. amountText: Paid amount (e.g. "₹1,499" or "₹499"), or empty string if not visible.
5. paymentDateTime: Exact Date and Time shown on the receipt (e.g. "15 Dec 2026, 09:42 PM"), or empty string if not visible.
6. paymentApp: App name like "PhonePe", "Google Pay", "Paytm", "BHIM", or "UPI".`,
          },
        ],
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'object',
            properties: {
              isPaymentScreenshot: { type: 'boolean' },
              verificationNote: { type: 'string' },
              utrNumber: { type: 'string' },
              amountText: { type: 'string' },
              paymentDateTime: { type: 'string' },
              paymentApp: { type: 'string' },
            },
            required: [
              'isPaymentScreenshot',
              'verificationNote',
              'utrNumber',
              'amountText',
              'paymentDateTime',
              'paymentApp',
            ],
          },
        },
      },
      15000,
      'Payment screenshot verify + OCR',
    );

    const parsed = JSON.parse((resp.output_text ?? '{}').trim()) as {
      isPaymentScreenshot?: boolean;
      verificationNote?: string;
      utrNumber?: string;
      amountText?: string;
      paymentDateTime?: string;
      paymentApp?: string;
    };
    const isPayment = parsed.isPaymentScreenshot === true;
    const extractedUtr = isPayment
      ? extractUtrNumber(String(parsed.utrNumber ?? ''), behaviorRules.utrDigitsRequired) || ''
      : '';
    return {
      isPaymentScreenshot: isPayment,
      verificationChecked: true,
      verificationNote: String(parsed.verificationNote ?? '').trim().slice(0, 140),
      utrNumber: extractedUtr,
      aiDetectedAmount: isPayment ? String(parsed.amountText ?? '').trim().slice(0, 40) : '',
      aiPaymentDateTime: isPayment ? String(parsed.paymentDateTime ?? '').trim().slice(0, 80) : '',
      aiPaymentApp: isPayment ? String(parsed.paymentApp ?? '').trim().slice(0, 40) : '',
    };
  } catch (err) {
    console.warn('Screenshot AI verification skipped:', err instanceof Error ? err.message : String(err));
    return uncheckedResult;
  }
}

export function createPaymentApprovalRequest(params: {
  leadId: string;
  telegramChatId: number | null;
  customerName: string;
  customerHandle: string;
  channel: 'telegram' | 'simulator';
  planTitle: string;
  screenshotUrl: string;
  utrNumber?: string;
  aiDetectedAmount?: string;
  aiPaymentDateTime?: string;
  aiPaymentApp?: string;
  aiPaymentVerified?: boolean;
  aiVerificationNote?: string;
  ackOverrideText?: string;
  customerNote: string;
  skipScreenshotTurn?: boolean;
  config?: BotConfigPayload;
}): {
  request: PaymentApprovalRequest;
  botAckTurn: ChatTurn;
  customerTurn: ChatTurn;
  lead: CustomerLead;
} {
  const cfg = params.config ?? activeConfig;
  const now = new Date().toISOString();
  const planTitle =
    params.planTitle ||
    getLeadById(params.leadId)?.interestedPlan ||
    cfg.plans.find((p) => p.highlighted)?.title ||
    cfg.plans[0]?.title ||
    'Predictor Plan';

  const amountInr = findPlanPrice(planTitle, cfg);
  const utrClean = (params.utrNumber ?? '').trim().slice(0, 32);

  const reqObj: PaymentApprovalRequest = {
    id: `payreq_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    leadId: params.leadId,
    telegramChatId: params.telegramChatId,
    customerName: params.customerName.slice(0, 80),
    customerHandle: params.customerHandle.slice(0, 80),
    channel: params.channel,
    planTitle: planTitle.slice(0, 80),
    amountInr,
    screenshotUrl: params.screenshotUrl,
    utrNumber: utrClean,
    aiDetectedAmount: params.aiDetectedAmount || undefined,
    aiPaymentDateTime: params.aiPaymentDateTime || undefined,
    aiPaymentApp: params.aiPaymentApp || undefined,
    aiPaymentVerified: params.aiPaymentVerified,
    aiVerificationNote: params.aiVerificationNote || undefined,
    customerNote: params.customerNote.slice(0, 300),
    status: 'pending',
    createdAt: now,
    reviewedAt: null,
  };

  paymentRequests = [reqObj, ...paymentRequests].slice(0, 100);
  persistJson(PAYMENTS_FILE, paymentRequests);

  const customerTurn: ChatTurn = params.skipScreenshotTurn
    ? {
        id: `cust_utr_${Date.now()}`,
        role: 'customer',
        text: params.customerNote || `UTR: ${utrClean}`,
        timestamp: now,
      }
    : {
        id: `cust_pay_${Date.now()}`,
        role: 'customer',
        text: params.customerNote || 'Payment kar diya bhai, ye raha screenshot.',
        timestamp: now,
        imageUrl: params.screenshotUrl,
        imageCaption: utrClean ? `Payment Screenshot · UTR: ${utrClean}` : 'Payment Screenshot',
        attachmentType: 'payment_screenshot',
      };

  const botAckTurn: ChatTurn = {
    id: `bot_ack_${Date.now() + 1}`,
    role: 'bot',
    text:
      params.ackOverrideText ||
      (utrClean
        ? `UTR (${utrClean}) aur screenshot dono mil gaye bhai! Main abhi payment verify karke approve kar raha hoon — 2-5 minute ruko, approve hote hi aapko yahin seedha application mil jayega.`
        : 'Screenshot mil gaya bhai, 2 minute ruko main payment check karke confirm kar raha hoon. Jaise hi approve hoga aapko yahin seedha application mil jayega.'),
    timestamp: new Date(Date.now() + 200).toISOString(),
  };

  const lead = appendTurnsToLead({
    id: params.leadId,
    customerName: params.customerName,
    customerHandle: params.customerHandle,
    channel: params.channel,
    telegramChatId: params.telegramChatId,
    interestedPlan: planTitle,
    status: 'payment_pending',
    turns: [customerTurn, botAckTurn],
    lastMessage: utrClean
      ? `Payment screenshot + UTR ${utrClean} (${planTitle})`
      : `Payment screenshot bheja (${planTitle})`,
  });

  return { request: reqObj, botAckTurn, customerTurn, lead };
}

export async function handleCustomerScreenshotSubmission(params: {
  leadId: string;
  telegramChatId: number | null;
  customerName: string;
  customerHandle: string;
  channel: 'telegram' | 'simulator';
  planTitle: string;
  screenshotUrl: string;
  imageBuffer?: Buffer;
  imageMimeType?: string;
  telegramFileId?: string;
  customerNote: string;
  config?: BotConfigPayload;
}): Promise<{
  status:
    | 'blocked_duplicate'
    | 'blocked_rejected'
    | 'invalid_screenshot'
    | 'awaiting_utr'
    | 'submitted';
  request?: PaymentApprovalRequest;
  customerTurn: ChatTurn;
  botAckTurn: ChatTurn;
  lead: CustomerLead;
}> {
  const now = new Date().toISOString();
  const digits = behaviorRules.utrDigitsRequired;

  // 0. Block customers currently in 10-hour rejection cooldown or owner/timepass block
  const blockState = isLeadCurrentlyBlocked(params.leadId);
  if (blockState.blocked) {
    delete awaitingUtrByLead[params.leadId];
    persistJson(AWAITING_UTR_FILE, awaitingUtrByLead);
    const customerTurn: ChatTurn = {
      id: `cust_blk_${Date.now()}`,
      role: 'customer',
      text: params.customerNote || 'Screenshot bheja (blocked).',
      timestamp: now,
    };
    const botAckTurn: ChatTurn = {
      id: `bot_blk_${Date.now() + 1}`,
      role: 'bot',
      text: buildBlockedReplyMessage(blockState),
      timestamp: new Date(Date.now() + 120).toISOString(),
    };
    const lead = appendTurnsToLead({
      id: params.leadId,
      customerName: params.customerName,
      customerHandle: params.customerHandle,
      channel: params.channel,
      telegramChatId: params.telegramChatId,
      interestedPlan: params.planTitle,
      status: 'closed',
      turns: [customerTurn, botAckTurn],
      lastMessage:
        blockState.reason === 'payment_rejected_twice'
          ? 'Blocked (2 rejections · 10h cooldown)'
          : 'Blocked user screenshot ignored',
    });
    return { status: 'blocked_rejected', customerTurn, botAckTurn, lead };
  }

  // 1. Block duplicate payment requests while one is still pending owner review
  if (behaviorRules.singlePendingRequestOnly && hasPendingPaymentRequest(params.leadId)) {
    const customerTurn: ChatTurn = {
      id: `cust_dup_${Date.now()}`,
      role: 'customer',
      text: params.customerNote || 'Payment screenshot bheja.',
      timestamp: now,
      imageUrl: params.screenshotUrl,
      imageCaption: 'Payment Screenshot',
      attachmentType: 'payment_screenshot',
    };
    const botAckTurn: ChatTurn = {
      id: `bot_dup_${Date.now() + 1}`,
      role: 'bot',
      text: 'Bhai aapki pehli payment request abhi verification me hai. Jab tak wo approve ya reject nahi hoti, tab tak nayi request nahi dal sakti — thoda wait karo main abhi check kar raha hoon.',
      timestamp: new Date(Date.now() + 150).toISOString(),
    };
    const lead = appendTurnsToLead({
      id: params.leadId,
      customerName: params.customerName,
      customerHandle: params.customerHandle,
      channel: params.channel,
      telegramChatId: params.telegramChatId,
      interestedPlan: params.planTitle,
      status: 'payment_pending',
      turns: [customerTurn, botAckTurn],
      lastMessage: 'Duplicate payment screenshot blocked (pending review)',
    });
    return { status: 'blocked_duplicate', customerTurn, botAckTurn, lead };
  }

  // 2. Always verify with AI Vision that the image is ACTUALLY a payment screenshot (+ extract UTR/Date/Amount)
  const captionUtr = extractUtrNumber(params.customerNote || '', digits);
  const aiMeta = await inspectPaymentScreenshotWithAI({
    screenshotUrl: params.screenshotUrl,
    imageBuffer: params.imageBuffer,
    imageMimeType: params.imageMimeType,
  });

  // 2b. STRICTLY REJECT random / non-payment screenshots BEFORE notifying the owner!
  if (aiMeta.verificationChecked && !aiMeta.isPaymentScreenshot) {
    const customerTurn: ChatTurn = {
      id: `cust_inv_${Date.now()}`,
      role: 'customer',
      text: params.customerNote || 'Photo bheja.',
      timestamp: now,
      imageUrl: params.screenshotUrl,
      imageCaption: 'Non-Payment Image Blocked',
      attachmentType: 'payment_screenshot',
    };
    const botAckTurn: ChatTurn = {
      id: `bot_inv_${Date.now() + 1}`,
      role: 'bot',
      text: 'Bhai ye wrong screenshot hai, hum isko approve nahi karenge — aapne abhi payment nahi kiya hai. Kripya payment karke asli payment screenshot (PhonePe / GPay / Paytm / UPI receipt) bhejein, tabhi aapki request aage approve ke liye jayegi.',
      timestamp: new Date(Date.now() + 150).toISOString(),
    };
    const lead = appendTurnsToLead({
      id: params.leadId,
      customerName: params.customerName,
      customerHandle: params.customerHandle,
      channel: params.channel,
      telegramChatId: params.telegramChatId,
      interestedPlan: params.planTitle,
      status: 'ready_to_buy',
      turns: [customerTurn, botAckTurn],
      lastMessage: `Non-payment screenshot blocked (${aiMeta.verificationNote || 'invalid image'})`,
    });
    return { status: 'invalid_screenshot', customerTurn, botAckTurn, lead };
  }

  const detectedUtr = captionUtr || (behaviorRules.autoReadScreenshotUtr ? aiMeta.utrNumber : '');

  // 3. If UTR is ALREADY visible in screenshot/caption (or UTR check disabled), submit immediately without asking again!
  if (!behaviorRules.requireUtrWithScreenshot || detectedUtr) {
    delete awaitingUtrByLead[params.leadId];
    persistJson(AWAITING_UTR_FILE, awaitingUtrByLead);

    const autoAck = detectedUtr
      ? `Screenshot mil gaya bhai! Maine aapka UTR (${detectedUtr}) khud note kar liya hai${
          aiMeta.aiPaymentDateTime ? ` (Time: ${aiMeta.aiPaymentDateTime})` : ''
        } — alag se bhejne ki zaroorat nahi. Maine verification ke liye bhej diya hai, approve hote hi aapko yahin seedha application mil jayega.`
      : undefined;

    const created = createPaymentApprovalRequest({
      ...params,
      utrNumber: detectedUtr || '',
      aiDetectedAmount: aiMeta.aiDetectedAmount,
      aiPaymentDateTime: aiMeta.aiPaymentDateTime,
      aiPaymentApp: aiMeta.aiPaymentApp,
      aiPaymentVerified: aiMeta.verificationChecked ? aiMeta.isPaymentScreenshot : undefined,
      aiVerificationNote: aiMeta.verificationNote,
      ackOverrideText: autoAck,
    });
    return { status: 'submitted', ...created };
  }

  // 4. UTR not visible in screenshot -> Save draft (preserving AI Date/Time & Amount) & ask for 12-digit UTR
  const cfg = params.config ?? activeConfig;
  const planTitle =
    params.planTitle ||
    getLeadById(params.leadId)?.interestedPlan ||
    cfg.plans.find((p) => p.highlighted)?.title ||
    cfg.plans[0]?.title ||
    'Predictor Plan';

  awaitingUtrByLead[params.leadId] = {
    leadId: params.leadId,
    telegramChatId: params.telegramChatId,
    customerName: params.customerName,
    customerHandle: params.customerHandle,
    channel: params.channel,
    planTitle,
    screenshotUrl: params.screenshotUrl,
    telegramFileId: params.telegramFileId,
    aiDetectedAmount: aiMeta.aiDetectedAmount,
    aiPaymentDateTime: aiMeta.aiPaymentDateTime,
    aiPaymentApp: aiMeta.aiPaymentApp,
    customerNote: params.customerNote,
    createdAt: now,
  };
  persistJson(AWAITING_UTR_FILE, awaitingUtrByLead);

  const customerTurn: ChatTurn = {
    id: `cust_ss_${Date.now()}`,
    role: 'customer',
    text: params.customerNote || 'Payment kar diya bhai, ye raha screenshot.',
    timestamp: now,
    imageUrl: params.screenshotUrl,
    imageCaption: 'Payment Screenshot (Awaiting UTR)',
    attachmentType: 'payment_screenshot',
  };

  const botAckTurn: ChatTurn = {
    id: `bot_askutr_${Date.now() + 1}`,
    role: 'bot',
    text: `Screenshot mil gaya bhai! Is screenshot me UTR number saaf nahi dikh raha, to ek kaam karo — payment receipt me ${digits} digit ka UTR number hota hai (kisi app me "UTR", kisi me "Reference ID", kisi me "Transaction ID" ya "UPI Ref No." likha rehta hai). Wo ${digits} digit ka number dhoond kar yahin bhej do, phir main screenshot aur UTR dono ek saath check karke turant approve kar dunga.`,
    timestamp: new Date(Date.now() + 150).toISOString(),
  };

  const lead = appendTurnsToLead({
    id: params.leadId,
    customerName: params.customerName,
    customerHandle: params.customerHandle,
    channel: params.channel,
    telegramChatId: params.telegramChatId,
    interestedPlan: planTitle,
    status: 'ready_to_buy',
    turns: [customerTurn, botAckTurn],
    lastMessage: `Screenshot bheja — ${digits}-digit UTR manga gaya`,
  });

  return { status: 'awaiting_utr', customerTurn, botAckTurn, lead };
}

export async function tryCompleteAwaitingUtr(params: {
  leadId: string;
  messageText: string;
  config?: BotConfigPayload;
}): Promise<{
  handled: boolean;
  status?: 'submitted' | 'need_valid_utr' | 'blocked_duplicate';
  request?: PaymentApprovalRequest;
  telegramFileId?: string;
  customerTurn?: ChatTurn;
  botTurn?: ChatTurn;
  lead?: CustomerLead;
}> {
  const draft = awaitingUtrByLead[params.leadId];
  if (!draft) return { handled: false };

  const blockState = isLeadCurrentlyBlocked(params.leadId);
  if (blockState.blocked) {
    delete awaitingUtrByLead[params.leadId];
    persistJson(AWAITING_UTR_FILE, awaitingUtrByLead);
    return {
      handled: true,
      status: 'blocked_duplicate',
      customerTurn: {
        id: `cust_ublk_${Date.now()}`,
        role: 'customer',
        text: params.messageText,
        timestamp: new Date().toISOString(),
      },
      botTurn: {
        id: `bot_ublk_${Date.now() + 1}`,
        role: 'bot',
        text: buildBlockedReplyMessage(blockState),
        timestamp: new Date(Date.now() + 120).toISOString(),
      },
    };
  }

  const digits = behaviorRules.utrDigitsRequired;
  const now = new Date().toISOString();

  if (behaviorRules.singlePendingRequestOnly && hasPendingPaymentRequest(params.leadId)) {
    delete awaitingUtrByLead[params.leadId];
    persistJson(AWAITING_UTR_FILE, awaitingUtrByLead);
    const customerTurn: ChatTurn = {
      id: `cust_u_${Date.now()}`,
      role: 'customer',
      text: params.messageText,
      timestamp: now,
    };
    const botTurn: ChatTurn = {
      id: `bot_b_${Date.now() + 1}`,
      role: 'bot',
      text: 'Bhai aapki pehli payment request abhi pending hai — approve ya reject hone tak thoda wait karo, nayi request abhi nahi dal sakti.',
      timestamp: new Date(Date.now() + 120).toISOString(),
    };
    return { handled: true, status: 'blocked_duplicate', customerTurn, botTurn };
  }

  const utr = extractUtrNumber(params.messageText, digits);
  if (utr) {
    delete awaitingUtrByLead[params.leadId];
    persistJson(AWAITING_UTR_FILE, awaitingUtrByLead);

    const created = createPaymentApprovalRequest({
      leadId: draft.leadId,
      telegramChatId: draft.telegramChatId,
      customerName: draft.customerName,
      customerHandle: draft.customerHandle,
      channel: draft.channel,
      planTitle: draft.planTitle,
      screenshotUrl: draft.screenshotUrl,
      utrNumber: utr,
      aiDetectedAmount: draft.aiDetectedAmount,
      aiPaymentDateTime: draft.aiPaymentDateTime,
      aiPaymentApp: draft.aiPaymentApp,
      customerNote: draft.customerNote || `UTR: ${utr}`,
      skipScreenshotTurn: true,
      config: params.config,
    });

    return {
      handled: true,
      status: 'submitted',
      request: created.request,
      telegramFileId: draft.telegramFileId,
      customerTurn: created.customerTurn,
      botTurn: created.botAckTurn,
      lead: created.lead,
    };
  }

  // If customer sent a wrong-length numeric code or asked where to find UTR
  const looksLikeUtrAttempt =
    /\b\d{6,18}\b/.test(params.messageText) ||
    /utr|ref|reference|transaction|id|digit|code|kahan|kidhar|nahi mil|nhi mil|kya hota/i.test(
      params.messageText,
    );

  if (looksLikeUtrAttempt) {
    const customerTurn: ChatTurn = {
      id: `cust_u_${Date.now()}`,
      role: 'customer',
      text: params.messageText,
      timestamp: now,
    };
    const botTurn: ChatTurn = {
      id: `bot_u_${Date.now() + 1}`,
      role: 'bot',
      text: `Bhai sahi ${digits} digit ka number nahi mila isme. Payment app (PhonePe / GPay / Paytm) me jaake us payment ki receipt kholo — wahan "UTR", "UPI Ref No.", "Reference ID", ya "Transaction ID" ke samne poora ${digits} digit ka number likha hoga (jaise 412345678901). Bas wahi ${digits} digit copy karke yahin bhej do.`,
      timestamp: new Date(Date.now() + 120).toISOString(),
    };
    const lead = appendTurnsToLead({
      id: draft.leadId,
      customerName: draft.customerName,
      customerHandle: draft.customerHandle,
      channel: draft.channel,
      interestedPlan: draft.planTitle,
      status: 'ready_to_buy',
      turns: [customerTurn, botTurn],
      lastMessage: params.messageText,
    });
    return { handled: true, status: 'need_valid_utr', customerTurn, botTurn, lead };
  }

  return { handled: false };
}

export async function reviewPaymentRequest(
  requestId: string,
  decision: 'approved' | 'rejected',
): Promise<{
  request: PaymentApprovalRequest;
  deliveryTurn: ChatTurn;
  lead: CustomerLead | null;
  lockedFor10Hours?: boolean;
  rejectionCount?: number;
}> {
  const req = paymentRequests.find((r) => r.id === requestId);
  if (!req) {
    throw new Error('Payment request not found.');
  }
  if (req.status !== 'pending') {
    throw new Error(`Request is already ${req.status}.`);
  }

  const now = new Date().toISOString();
  req.status = decision;
  req.reviewedAt = now;
  persistJson(PAYMENTS_FILE, paymentRequests);

  const lead = getLeadById(req.leadId);
  let lockedFor10Hours = false;
  let rejectionCount = 0;

  const cfg = activeConfig;
  let deliveryText = '';
  if (decision === 'approved') {
    const linkPart = cfg.profile.appDownloadUrl
      ? `\n\nApp Link: ${cfg.profile.appDownloadUrl}`
      : '';
    const utrPart = req.utrNumber ? `\nUTR Verified: ${req.utrNumber}` : '';
    deliveryText = `${cfg.profile.appDeliveryMessage}${linkPart}\nPlan: ${req.planTitle}${utrPart}`;
  } else {
    rejectionCount = getRecentRejectionCountForLead(req.leadId, lead?.rejectionResetAt);
    if (rejectionCount >= MAX_PAYMENT_REJECTIONS_BEFORE_LOCK) {
      lockedFor10Hours = true;
      delete awaitingUtrByLead[req.leadId];
      persistJson(AWAITING_UTR_FILE, awaitingUtrByLead);
      const ownerHandle = formatOwnerContactHandle(cfg);
      const ownerLine = ownerHandle
        ? ` Adhik jaankari ke liye mere owner se contact karein: ${ownerHandle}`
        : ' Adhik jaankari ke liye mere owner se contact karein.';
      deliveryText = `Bhai aapka limit full ho gaya hai — aap already ${MAX_PAYMENT_REJECTIONS_BEFORE_LOCK} baar reject ho chuke ho. Ab aap ${PAYMENT_REJECTION_LOCK_HOURS} ghante baad hi nayi request bhej sakte ho aur mujhse chat kar sakte ho.${ownerLine}`;
    } else {
      deliveryText = `Bhai abhi payment verify nahi ho payi ya screenshot/UTR match nahi hua (Reject ${rejectionCount}/${MAX_PAYMENT_REJECTIONS_BEFORE_LOCK}). Kripya sahi payment screenshot aur ${behaviorRules.utrDigitsRequired}-digit UTR dobara check karke bhejein — dhyan rahe, agar ${MAX_PAYMENT_REJECTIONS_BEFORE_LOCK} baar reject ho gaye to aapki chat aur request ${PAYMENT_REJECTION_LOCK_HOURS} ghante ke liye band ho jayegi.`;
    }
  }

  const deliveryTurn: ChatTurn = {
    id: `bot_${decision}_${Date.now()}`,
    role: 'bot',
    text: deliveryText,
    timestamp: now,
    attachmentType: decision === 'approved' ? 'app_delivery' : undefined,
  };

  const token = process.env.TELEGRAM_BOT_TOKEN?.trim();
  const chatId =
    typeof req.telegramChatId === 'number'
      ? req.telegramChatId
      : req.leadId.startsWith('tg_')
        ? Number(req.leadId.slice(3)) || null
        : null;

  if (token && chatId) {
    await callTelegramApi(token, 'sendMessage', {
      chat_id: chatId,
      text: deliveryText,
    }).catch((err) => {
      console.warn(
        'Telegram delivery message failed:',
        err instanceof Error ? err.message : String(err),
      );
    });
  }

  if (lead) {
    if (decision === 'approved') {
      lead.status = 'approved';
      lead.approvedAt = now;
      lead.scannerSentAt = null;
      lead.paymentRejections = 0;
      lead.blockedUntil = null;
      lead.blockReason = null;
      lead.rejectionResetAt = now;
      lead.lastMessage = `Approved · App delivered (${req.planTitle})`;
    } else if (lockedFor10Hours) {
      lead.status = 'closed';
      lead.paymentRejections = rejectionCount;
      lead.blockedUntil = new Date(Date.now() + PAYMENT_REJECTION_LOCK_MS).toISOString();
      lead.blockReason = 'payment_rejected_twice';
      lead.lastMessage = `Rejected ${rejectionCount}/${MAX_PAYMENT_REJECTIONS_BEFORE_LOCK} — Auto-locked for ${PAYMENT_REJECTION_LOCK_HOURS}h`;
    } else {
      lead.status = 'ready_to_buy';
      lead.paymentRejections = rejectionCount;
      lead.lastMessage = `Payment rejected (${rejectionCount}/${MAX_PAYMENT_REJECTIONS_BEFORE_LOCK}) — requested recheck`;
    }
    lead.updatedAt = now;
    lead.transcript = [...lead.transcript, deliveryTurn].slice(-30);
    persistJson(LEADS_FILE, activeLeads);
  }

  return {
    request: req,
    deliveryTurn,
    lead: lead ?? null,
    lockedFor10Hours,
    rejectionCount,
  };
}

export async function sendDirectOwnerReplyToLead(
  leadId: string,
  text: string,
): Promise<{ lead: CustomerLead; deliveredToTelegram: boolean }> {
  const lead = getLeadById(leadId);
  if (!lead) throw new Error('Customer lead not found.');
  const cleanText = text.trim().slice(0, 1500);
  if (!cleanText) throw new Error('Message text is required.');

  const chatId =
    typeof lead.telegramChatId === 'number'
      ? lead.telegramChatId
      : lead.id.startsWith('tg_')
        ? Number(lead.id.slice(3)) || null
        : null;

  let deliveredToTelegram = false;
  const token = process.env.TELEGRAM_BOT_TOKEN?.trim();
  if (token && chatId) {
    await callTelegramApi(token, 'sendMessage', {
      chat_id: chatId,
      text: cleanText,
    });
    deliveredToTelegram = true;
  }

  const now = new Date().toISOString();
  const ownerTurn: ChatTurn = {
    id: `owner_${Date.now()}`,
    role: 'bot',
    text: cleanText,
    timestamp: now,
  };
  lead.transcript = [...lead.transcript, ownerTurn].slice(-30);
  lead.lastMessage = `Owner: ${cleanText.slice(0, 120)}`;
  lead.updatedAt = now;
  persistJson(LEADS_FILE, activeLeads);

  return { lead, deliveredToTelegram };
}

export async function runPendingQrFollowUps(forceImmediate = false): Promise<{
  sentCount: number;
  leadsReminded: string[];
}> {
  if (!behaviorRules.qrFollowUpEnabled && !forceImmediate) {
    return { sentCount: 0, leadsReminded: [] };
  }

  const token = process.env.TELEGRAM_BOT_TOKEN?.trim();
  const delayMs = forceImmediate ? 0 : behaviorRules.qrFollowUpDelayMinutes * 60_000;
  const nowMs = Date.now();
  const reminded: string[] = [];

  for (const lead of activeLeads) {
    if (lead.status !== 'ready_to_buy') continue;
    if ((lead.followUpCount ?? 0) > 0) continue;
    if (!lead.scannerSentAt) continue;
    if (isLeadApproved(lead.id) || hasPendingPaymentRequest(lead.id)) continue;
    if (isLeadCurrentlyBlocked(lead.id).blocked) continue;

    const sentAtMs = Date.parse(lead.scannerSentAt);
    if (Number.isNaN(sentAtMs) || nowMs - sentAtMs < delayMs) continue;

    const reminderText =
      'Bhai aapne thodi der pehle QR scanner liya tha par abhi tak payment screenshot nahi aaya — payment karne me koi dikkat aa rahi hai ya koi doubt reh gaya hai? Khul kar batao bhai, main help kar dunga.';

    const chatId =
      typeof lead.telegramChatId === 'number'
        ? lead.telegramChatId
        : lead.id.startsWith('tg_')
          ? Number(lead.id.slice(3)) || null
          : null;

    if (lead.channel === 'telegram') {
      if (!token || !chatId) continue;
      try {
        await callTelegramApi(token, 'sendMessage', {
          chat_id: chatId,
          text: reminderText,
        });
      } catch (err) {
        console.warn('QR follow-up send failed:', err instanceof Error ? err.message : String(err));
        continue;
      }
    }

    const nowIso = new Date().toISOString();
    lead.followUpCount = (lead.followUpCount ?? 0) + 1;
    lead.updatedAt = nowIso;
    lead.lastMessage = 'Auto QR Payment Reminder Sent';
    lead.transcript = [
      ...lead.transcript,
      {
        id: `followup_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
        role: 'bot' as const,
        text: reminderText,
        timestamp: nowIso,
      },
    ].slice(-30);
    reminded.push(lead.customerName);
  }

  if (reminded.length > 0) {
    persistJson(LEADS_FILE, activeLeads);
  }
  return { sentCount: reminded.length, leadsReminded: reminded };
}

export async function sendTelegramBroadcast(params: {
  audience: BroadcastAudience;
  text: string;
  linkUrl?: string;
  linkLabel?: string;
  imageDataUrl?: string;
  testOnly?: boolean;
}): Promise<BroadcastLog> {
  const token = process.env.TELEGRAM_BOT_TOKEN?.trim();
  if (!token) {
    throw new Error('TELEGRAM_BOT_TOKEN configured nahi hai. Pehle Bot Token connect karein.');
  }

  const cleanText = params.text.trim().slice(0, 2000);
  const cleanLink = (params.linkUrl ?? '').trim().slice(0, 400);
  const cleanLabel = (params.linkLabel ?? '').trim().slice(0, 40) || 'Open Link';
  if (!cleanText && !params.imageDataUrl) {
    throw new Error('Broadcast message text ya image me se kam se kam ek cheez zaroori hai.');
  }

  let validLink = '';
  if (cleanLink) {
    try {
      const parsedUrl = new URL(cleanLink);
      if (parsedUrl.protocol === 'http:' || parsedUrl.protocol === 'https:') {
        validLink = parsedUrl.toString();
      } else {
        throw new Error('Link https:// ya http:// se shuru hona chahiye.');
      }
    } catch {
      throw new Error('Valid URL link daalein (jaise https://t.me/... ya https://example.com).');
    }
  }

  let imageBuffer: Buffer | null = null;
  let imageMime = 'image/jpeg';
  let imageExt = 'jpg';
  if (params.imageDataUrl) {
    const match = /^data:(image\/(?:png|jpeg|jpg|webp));base64,([A-Za-z0-9+/=]+)$/.exec(
      params.imageDataUrl.trim(),
    );
    if (!match) {
      throw new Error('Broadcast image PNG, JPG, ya WEBP honi chahiye.');
    }
    imageMime = match[1] === 'image/jpg' ? 'image/jpeg' : match[1];
    imageExt = imageMime === 'image/png' ? 'png' : imageMime === 'image/webp' ? 'webp' : 'jpg';
    imageBuffer = Buffer.from(match[2], 'base64');
    if (imageBuffer.byteLength > 4 * 1024 * 1024) {
      throw new Error('Broadcast image 4MB se chhoti honi chahiye.');
    }
  }

  const targetChatIds: number[] = [];
  if (params.testOnly) {
    const ownerId = Number(process.env.OWNER_TELEGRAM_CHAT_ID?.trim() || '0');
    if (!ownerId) {
      throw new Error('Test bhejne ke liye OWNER_TELEGRAM_CHAT_ID Secrets me set hona chahiye.');
    }
    targetChatIds.push(ownerId);
  } else {
    const seen = new Set<number>();
    for (const lead of activeLeads) {
      if (lead.channel !== 'telegram') continue;
      if (isLeadCurrentlyBlocked(lead.id).blocked) continue;
      const cid =
        typeof lead.telegramChatId === 'number'
          ? lead.telegramChatId
          : lead.id.startsWith('tg_')
            ? Number(lead.id.slice(3)) || 0
            : 0;
      if (!cid || seen.has(cid)) continue;

      const approved = isLeadApproved(lead.id);
      if (params.audience === 'approved' && !approved) continue;
      if (params.audience === 'unpaid' && approved) continue;

      seen.add(cid);
      targetChatIds.push(cid);
    }
  }

  let sentCount = 0;
  let failedCount = 0;
  const fullCaption = validLink && cleanText ? `${cleanText}\n\n${validLink}` : cleanText || validLink;
  const replyMarkupObj = validLink
    ? { inline_keyboard: [[{ text: cleanLabel, url: validLink }]] }
    : undefined;

  for (const chatId of targetChatIds) {
    try {
      if (imageBuffer) {
        const form = new FormData();
        form.append('chat_id', String(chatId));
        if (fullCaption) form.append('caption', fullCaption.slice(0, 1000));
        if (replyMarkupObj) form.append('reply_markup', JSON.stringify(replyMarkupObj));
        const blob = new Blob([new Uint8Array(imageBuffer)], { type: imageMime });
        form.append('photo', blob, `broadcast.${imageExt}`);
        const res = await fetchWithTimeout(
          `https://api.telegram.org/bot${token}/sendPhoto`,
          { method: 'POST', body: form },
          15000,
        );
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
      } else {
        await callTelegramApi(token, 'sendMessage', {
          chat_id: chatId,
          text: fullCaption,
          ...(replyMarkupObj ? { reply_markup: replyMarkupObj } : {}),
        });
      }
      sentCount += 1;
    } catch (err) {
      failedCount += 1;
      console.warn(`Broadcast failed for ${chatId}:`, err instanceof Error ? err.message : String(err));
    }
    await new Promise((r) => setTimeout(r, 60));
  }

  const entry: BroadcastLog = {
    id: `bc_${Date.now()}`,
    audience: params.audience,
    text: cleanText.slice(0, 500),
    linkUrl: validLink,
    linkLabel: cleanLabel,
    hasImage: Boolean(imageBuffer),
    recipientCount: targetChatIds.length,
    sentCount,
    failedCount,
    testOnly: Boolean(params.testOnly),
    createdAt: new Date().toISOString(),
  };

  broadcastLogs = [entry, ...broadcastLogs].slice(0, 50);
  persistJson(BROADCASTS_FILE, broadcastLogs);
  return entry;
}

// ============================================================================
// Never-Stuck 24/7 Live Telegram Bot Engine (Polling + Webhook Auto-Wakeup)
// ============================================================================

const telegramStatus: LiveBotStatus = {
  tokenConfigured: Boolean(process.env.TELEGRAM_BOT_TOKEN?.trim()),
  ownerChatConfigured: Boolean(process.env.OWNER_TELEGRAM_CHAT_ID?.trim()),
  connected: false,
  botUsername: null,
  botFirstName: null,
  lastError: null,
  handledTelegramMessages: 0,
  handledVoiceMessages: 0,
  syncedAt: lastSyncedAt,
  hasCustomScanner: Boolean(customScannerMeta),
  scannerUrl: '/api/bot/scanner',
  webhookEnabled: webhookMeta.enabled,
  webhookUrl: webhookMeta.url || null,
  lastPollAt: null,
};

let pollingStarted = false;
let pollingAbortFlag = false;
let lastUpdateId = 0;
let followUpSchedulerStarted = false;
let lastQuotaAlertAt = 0;

function getWebhookSecretToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex').slice(0, 32);
}

async function handleTelegramUpdateError(
  token: string,
  chatId: number,
  hasMessage: boolean,
  err: unknown,
  sourceLabel: string,
) {
  const errMsg = err instanceof Error ? err.message : String(err ?? 'Unknown error');
  console.error(`${sourceLabel}:`, errMsg);
  telegramStatus.lastError = errMsg.slice(0, 300);

  const isQuota = isQuotaOrRateLimitError(err);
  const isAuth = isAuthOrConfigError(err);

  if (isQuota || isAuth) {
    const ownerChatIdRaw = process.env.OWNER_TELEGRAM_CHAT_ID?.trim();
    const ownerChatId = ownerChatIdRaw ? Number(ownerChatIdRaw) : 0;
    const nowMs = Date.now();
    if (ownerChatId && nowMs - lastQuotaAlertAt > 15 * 60 * 1000) {
      lastQuotaAlertAt = nowMs;
      const diag = getGeminiKeyDiagnostics();
      const slotLines = diag.geminiKeySummary
        .map((s) => `- Key #${s.slot} (${s.varName}): ${s.note}`)
        .join('\n');
      const alertText = isAuth
        ? `[Admin Alert] Gemini API key invalid/missing.\nLoaded Keys: ${diag.geminiKeyCount}\n${slotLines || '- None detected'}\n\nError: ${errMsg.slice(0, 220)}`
        : `[Admin Alert] Sabhi Gemini keys & models ki quota limit full ho gayi hai (429 Rate Limit).\nLoaded Keys: ${diag.geminiKeyCount} (${diag.geminiActiveKeysCount} ready)\n${slotLines || '- None detected'}\n\nTip: Alag-alag Google accounts/projects se GEMINI_API_KEY, GEMINI_API_KEY_1, GEMINI_API_KEY_2, GEMINI_API_KEY_3 check karein.\n\nError: ${errMsg.slice(0, 200)}`;
      await callTelegramApi(token, 'sendMessage', {
        chat_id: ownerChatId,
        text: alertText,
      }).catch(() => {});
    }

    if (chatId && hasMessage) {
      await callTelegramApi(token, 'sendMessage', {
        chat_id: chatId,
        text: 'Bhai abhi bahut zyada messages ek saath aa rahe hain — thodi der me main khud aapko reply karta hoon, thoda wait karo.',
      }).catch(() => {});
    }
    return;
  }

  if (chatId && hasMessage) {
    await callTelegramApi(token, 'sendMessage', {
      chat_id: chatId,
      text: 'Bhai abhi reply aane me thoda time lag raha hai — 10 second me dobara message bhej do.',
    }).catch(() => {});
  }
}

// Per-chat FIFO queue so one customer's message never blocks the polling loop or another customer
const chatQueues = new Map<number, Promise<void>>();
function enqueueChatTask(chatId: number, task: () => Promise<void>) {
  const prev = chatQueues.get(chatId) ?? Promise.resolve();
  const next = prev
    .catch(() => {})
    .then(task)
    .catch((err) => {
      console.error(
        `Chat ${chatId} task error:`,
        err instanceof Error ? err.message : String(err),
      );
    });
  chatQueues.set(chatId, next);
  next.finally(() => {
    if (chatQueues.get(chatId) === next) {
      chatQueues.delete(chatId);
    }
  });
}

export function getLiveBotStatus(): LiveBotStatus {
  const keyDiag = getGeminiKeyDiagnostics();
  return {
    ...telegramStatus,
    tokenConfigured: Boolean(process.env.TELEGRAM_BOT_TOKEN?.trim()),
    ownerChatConfigured: Boolean(process.env.OWNER_TELEGRAM_CHAT_ID?.trim()),
    syncedAt: lastSyncedAt,
    hasCustomScanner: Boolean(customScannerMeta),
    scannerUrl: '/api/bot/scanner',
    webhookEnabled: webhookMeta.enabled,
    webhookUrl: webhookMeta.url || null,
    remotePersistenceEnabled: isRemotePersistenceEnabled(),
    ...keyDiag,
  };
}

async function callTelegramApi(
  token: string,
  method: string,
  body?: Record<string, unknown>,
  timeoutMs = 15000,
): Promise<Record<string, unknown>> {
  const url = `https://api.telegram.org/bot${token}/${method}`;
  const res = await fetchWithTimeout(
    url,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body ?? {}),
    },
    timeoutMs,
  );
  const data = (await res.json()) as Record<string, unknown>;
  if (!res.ok || data.ok !== true) {
    throw new Error(String(data.description ?? `Telegram API error (${res.status})`));
  }
  return data;
}

let detectedPublicBaseUrl = '';

export function setDetectedPublicBaseUrl(rawUrl: string) {
  const clean = rawUrl.trim().replace(/\/+$/, '');
  if (!/^https:\/\/[a-zA-Z0-9.-]+/.test(clean)) return;
  if (/localhost|127\.0\.0\.1|ais-dev-/i.test(clean)) return;
  detectedPublicBaseUrl = clean;
}

export function getPublicBaseUrl(): string {
  if (webhookMeta.url) {
    const stripped = webhookMeta.url.replace(/\/api\/telegram\/webhook\/?$/, '').replace(/\/+$/, '');
    if (/^https:\/\//.test(stripped)) return stripped;
  }
  const envPublic = (process.env.PUBLIC_BASE_URL || process.env.RENDER_EXTERNAL_URL || '').trim().replace(/\/+$/, '');
  if (/^https?:\/\//.test(envPublic)) return envPublic;

  const railway = (process.env.RAILWAY_PUBLIC_DOMAIN || '').trim().replace(/\/+$/, '');
  if (railway) return `https://${railway.replace(/^https?:\/\//, '')}`;

  if (detectedPublicBaseUrl) return detectedPublicBaseUrl;

  const appUrl = (process.env.APP_URL || '').trim().replace(/\/+$/, '');
  if (/^https:\/\//.test(appUrl)) return appUrl;

  return '';
}

export function buildPayNowInfoForChat(params: {
  selectedPlan?: string;
  userText?: string;
  replyText?: string;
  leadInterestedPlan?: string;
  config?: BotConfigPayload;
}): {
  label: string;
  url: string;
  upiUri: string;
  amount?: number;
  planTitle?: string;
} | null {
  const cfg = params.config ?? activeConfig;
  const upiId = (cfg.profile.upiId || '').trim();
  if (!upiId) return null;

  const resolved = resolvePlanForPayment({
    selectedPlan: params.selectedPlan,
    userText: params.userText,
    replyText: params.replyText,
    leadInterestedPlan: params.leadInterestedPlan,
    config: cfg,
  });

  const cleanUpiId = upiId.replace(/\s+/g, '');
  if (!/^[a-zA-Z0-9._-]+@[a-zA-Z0-9._-]+$/.test(cleanUpiId)) return null;

  // Keep UPI intent strictly clean (no tn/note keywords like "Smart Predictor Pro",
  // no mismatched pn, literal "@" and decimal ".00" amount) so PhonePe/GPay/Paytm don't flag or fail.
  const upiParts = [`pa=${cleanUpiId}`];
  const hasAmt = Boolean(resolved.amountInr && resolved.amountInr > 0);
  if (hasAmt) {
    upiParts.push(`am=${Number(resolved.amountInr).toFixed(2)}`);
  }
  upiParts.push('cu=INR');
  const upiUri = `upi://pay?${upiParts.join('&')}`;

  const redirectQuery = new URLSearchParams({ pa: cleanUpiId });
  if (hasAmt) {
    redirectQuery.set('am', Number(resolved.amountInr).toFixed(2));
  }
  if (resolved.planTitle) {
    redirectQuery.set('plan', resolved.planTitle.slice(0, 60));
  }

  const base = getPublicBaseUrl();
  const redirectUrl = base ? `${base}/pay/upi?${redirectQuery.toString()}` : upiUri;

  return {
    label: hasAmt ? `Pay Now (₹${resolved.amountInr})` : 'Pay Now (UPI)',
    url: redirectUrl,
    upiUri,
    amount: resolved.amountInr ?? undefined,
    planTitle: resolved.planTitle || undefined,
  };
}

async function sendTelegramScannerPhoto(
  token: string,
  chatId: number,
  caption: string,
  payButton?: { label: string; url: string } | null,
) {
  const replyMarkupObj =
    payButton && /^https?:\/\//i.test(payButton.url)
      ? { inline_keyboard: [[{ text: payButton.label, url: payButton.url }]] }
      : undefined;

  const scanner = getScannerImageResponse();
  if (scanner.mimeType === 'image/svg+xml') {
    await callTelegramApi(token, 'sendMessage', {
      chat_id: chatId,
      text: `${caption}\n\nUPI ID: ${activeConfig.profile.upiId}`,
      ...(replyMarkupObj ? { reply_markup: replyMarkupObj } : {}),
    });
    return;
  }

  const form = new FormData();
  form.append('chat_id', String(chatId));
  form.append('caption', caption.slice(0, 1000));
  if (replyMarkupObj) {
    form.append('reply_markup', JSON.stringify(replyMarkupObj));
  }
  const ext = scanner.mimeType === 'image/png' ? 'png' : 'jpg';
  const blob = new Blob([new Uint8Array(scanner.buffer)], { type: scanner.mimeType });
  form.append('photo', blob, `scanner.${ext}`);

  const res = await fetchWithTimeout(
    `https://api.telegram.org/bot${token}/sendPhoto`,
    { method: 'POST', body: form },
    15000,
  );
  if (!res.ok) {
    await callTelegramApi(token, 'sendMessage', {
      chat_id: chatId,
      text: `${caption}\n\nUPI ID: ${activeConfig.profile.upiId}`,
      ...(replyMarkupObj ? { reply_markup: replyMarkupObj } : {}),
    });
  }
}

async function downloadTelegramFileBuffer(
  token: string,
  fileId: string,
): Promise<{ buffer: Buffer; filePath: string } | null> {
  try {
    const fileInfo = await callTelegramApi(token, 'getFile', { file_id: fileId }, 15000);
    const filePath = String((fileInfo.result as Record<string, unknown>)?.file_path ?? '');
    if (!filePath) return null;
    const dl = await fetchWithTimeout(
      `https://api.telegram.org/file/bot${token}/${filePath}`,
      { method: 'GET' },
      15000,
    );
    if (!dl.ok) return null;
    const arrayBuf = await dl.arrayBuffer();
    return { buffer: Buffer.from(arrayBuf), filePath };
  } catch (err) {
    console.warn('Telegram file download failed:', err instanceof Error ? err.message : String(err));
    return null;
  }
}

async function processTelegramUpdate(token: string, update: Record<string, unknown>) {
  const ownerChatIdRaw = process.env.OWNER_TELEGRAM_CHAT_ID?.trim();
  const ownerChatId = ownerChatIdRaw ? Number(ownerChatIdRaw) : null;

  // 1. Owner Approve / Reject Callback
  const callbackQuery = update.callback_query as Record<string, unknown> | undefined;
  if (callbackQuery) {
    const callbackId = String(callbackQuery.id ?? '');
    const msg = (callbackQuery.message ?? {}) as Record<string, unknown>;
    const chat = (msg.chat ?? {}) as Record<string, unknown>;
    const data = String(callbackQuery.data ?? '');

    await callTelegramApi(token, 'answerCallbackQuery', { callback_query_id: callbackId }).catch(
      () => {},
    );

    if (
      ownerChatId &&
      Number(chat.id) === ownerChatId &&
      (data.startsWith('approve:') || data.startsWith('reject:'))
    ) {
      const [action, reqId] = data.split(':');
      const decision = action === 'approve' ? 'approved' : 'rejected';
      try {
        const reviewed = await reviewPaymentRequest(reqId, decision);
        await callTelegramApi(token, 'sendMessage', {
          chat_id: ownerChatId,
          text:
            decision === 'approved'
              ? `Approved! ${reviewed.request.customerName} ko app link direct bhej diya gaya hai.`
              : reviewed.lockedFor10Hours
                ? `Rejected (${reviewed.rejectionCount}/${MAX_PAYMENT_REJECTIONS_BEFORE_LOCK}). ${reviewed.request.customerName} ko ${PAYMENT_REJECTION_LOCK_HOURS} ghante ke liye auto-lock kar diya gaya hai — ab 10 ghante tak unka message/request nahi aayega.`
                : `Rejected (${reviewed.rejectionCount}/${MAX_PAYMENT_REJECTIONS_BEFORE_LOCK}). ${reviewed.request.customerName} ko warning ke saath sahi screenshot bhejne ko bol diya hai.`,
        });
      } catch (err) {
        await callTelegramApi(token, 'sendMessage', {
          chat_id: ownerChatId,
          text: `Note: ${err instanceof Error ? err.message : 'Already processed'}`,
        });
      }
    }
    return;
  }

  const message = update.message as Record<string, unknown> | undefined;
  if (!message) return;

  const from = (message.from ?? {}) as Record<string, unknown>;
  const chat = (message.chat ?? {}) as Record<string, unknown>;
  const chatId = typeof chat.id === 'number' ? chat.id : null;
  if (!chatId) return;

  const customerName =
    [from.first_name, from.last_name].filter(Boolean).join(' ') || 'Telegram Customer';
  const customerHandle = from.username ? `@${String(from.username)}` : `ID:${String(from.id ?? '')}`;
  const leadId = `tg_${chatId}`;

  // Check if user is currently blocked / in 10h rejection cooldown / temporarily rate-limited
  const blockState = isLeadCurrentlyBlocked(leadId);
  if (blockState.blocked) {
    if (!blockState.permanent) {
      await callTelegramApi(token, 'sendMessage', {
        chat_id: chatId,
        text: buildBlockedReplyMessage(blockState),
      }).catch(() => {});
    }
    return;
  }

  async function notifyOwnerTelegramApproval(req: PaymentApprovalRequest, fileId?: string) {
    if (!ownerChatId) return;
    const datePart = req.aiPaymentDateTime ? `\nScreenshot Time: ${req.aiPaymentDateTime}` : '';
    const amountPart = req.aiDetectedAmount
      ? ` (Detected: ${req.aiDetectedAmount})`
      : req.amountInr
        ? ` (${formatInr(req.amountInr)})`
        : '';
    const verifyPart =
      req.aiPaymentVerified === true
        ? '\nAI Verify: Payment Screenshot Confirmed'
        : req.aiVerificationNote
          ? `\nAI Verify: ${req.aiVerificationNote}`
          : '';
    const captionText = `New Payment Approval Request\nCustomer: ${req.customerName} (${req.customerHandle})\nPlan: ${req.planTitle}${amountPart}\nUTR / Ref ID: ${
      req.utrNumber || 'Not Provided'
    }${datePart}${verifyPart}\nNote: ${req.customerNote}`;
    const replyMarkup = {
      inline_keyboard: [
        [
          { text: 'Approve & Send App', callback_data: `approve:${req.id}` },
          { text: 'Reject Payment', callback_data: `reject:${req.id}` },
        ],
      ],
    };
    if (fileId) {
      await callTelegramApi(token, 'sendPhoto', {
        chat_id: ownerChatId,
        photo: fileId,
        caption: captionText.slice(0, 1000),
        reply_markup: replyMarkup,
      }).catch((err) => {
        console.error('Owner Telegram notify failed:', err instanceof Error ? err.message : String(err));
      });
    } else {
      await callTelegramApi(token, 'sendMessage', {
        chat_id: ownerChatId,
        text: captionText,
        reply_markup: replyMarkup,
      }).catch((err) => {
        console.error('Owner Telegram notify failed:', err instanceof Error ? err.message : String(err));
      });
    }
  }

  // 2. Customer Sent a Payment Screenshot Photo (AI Auto-UTR OCR + Date/Time + 1-Pending Lock)
  const photos = Array.isArray(message.photo) ? (message.photo as Array<Record<string, unknown>>) : [];
  if (photos.length > 0) {
    await callTelegramApi(token, 'sendChatAction', { chat_id: chatId, action: 'typing' }).catch(
      () => {},
    );
    const largest = photos[photos.length - 1];
    const fileId = String(largest.file_id ?? '');
    const caption = typeof message.caption === 'string' ? message.caption.trim() : '';
    const downloaded = fileId ? await downloadTelegramFileBuffer(token, fileId) : null;
    const imgExt = downloaded?.filePath.endsWith('.png')
      ? 'png'
      : downloaded?.filePath.endsWith('.webp')
        ? 'webp'
        : 'jpg';
    const imgMime =
      imgExt === 'png' ? 'image/png' : imgExt === 'webp' ? 'image/webp' : 'image/jpeg';
    const savedUrl = downloaded ? saveScreenshotBuffer(downloaded.buffer, imgExt) : '/api/bot/scanner';

    const existingLead = getLeadById(leadId);
    const submission = await handleCustomerScreenshotSubmission({
      leadId,
      telegramChatId: chatId,
      customerName,
      customerHandle,
      channel: 'telegram',
      planTitle: existingLead?.interestedPlan || '',
      screenshotUrl: savedUrl,
      imageBuffer: downloaded?.buffer,
      imageMimeType: imgMime,
      telegramFileId: fileId || undefined,
      customerNote: caption || 'Payment screenshot sent on Telegram',
    });

    await callTelegramApi(token, 'sendMessage', {
      chat_id: chatId,
      text: submission.botAckTurn.text,
    });

    if (submission.status === 'submitted' && submission.request) {
      await notifyOwnerTelegramApproval(submission.request, fileId || undefined);
    }

    telegramStatus.handledTelegramMessages += 1;
    return;
  }

  // 3. Customer Sent a Voice Message or Audio Clip!
  const voice = (message.voice ?? message.audio) as Record<string, unknown> | undefined;
  if (voice && typeof voice.file_id === 'string') {
    await callTelegramApi(token, 'sendChatAction', { chat_id: chatId, action: 'typing' }).catch(
      () => {},
    );

    const downloaded = await downloadTelegramFileBuffer(token, voice.file_id);
    let transcript = '';
    if (downloaded && downloaded.buffer.byteLength <= 10 * 1024 * 1024) {
      const mimeType =
        typeof voice.mime_type === 'string' && voice.mime_type
          ? voice.mime_type
          : downloaded.filePath.endsWith('.mp3')
            ? 'audio/mp3'
            : 'audio/ogg';
      try {
        transcript = await transcribeAudioBase64(downloaded.buffer.toString('base64'), mimeType);
      } catch (err) {
        console.warn('Voice transcription failed:', err instanceof Error ? err.message : String(err));
      }
    }

    const effectiveText =
      transcript ||
      'Bhai maine ek voice message bheja hai, mujhe predictor ke baare me jaankari chahiye.';

    const existingLead = getLeadById(leadId);
    const history = existingLead?.transcript.map((t) => ({ role: t.role, text: t.text })) ?? [];
    const result = await generateHumanBotReply({
      message: effectiveText,
      history,
      isVoiceInput: true,
      leadId,
    });

    const payBtn = result.sendScanner
      ? buildPayNowInfoForChat({
          selectedPlan: result.selectedPlan,
          userText: effectiveText,
          replyText: result.reply,
          leadInterestedPlan: existingLead?.interestedPlan,
          config: activeConfig,
        })
      : null;

    const now = new Date().toISOString();
    const turns: ChatTurn[] = [
      {
        id: `tg_v_${Date.now()}`,
        role: 'customer',
        text: transcript ? `[Voice Note] ${transcript}` : '[Voice Note]',
        timestamp: now,
        attachmentType: 'voice_note',
        voiceTranscript: transcript || undefined,
      },
      {
        id: `tg_b_${Date.now() + 1}`,
        role: 'bot',
        text: result.reply,
        timestamp: new Date(Date.now() + 100).toISOString(),
        imageUrl: result.sendScanner ? '/api/bot/scanner' : undefined,
        imageCaption: result.sendScanner ? `UPI: ${activeConfig.profile.upiId}` : undefined,
        attachmentType: result.sendScanner ? 'scanner' : undefined,
        paymentButton: payBtn ?? undefined,
      },
    ];

    if (result.sendScanner) {
      await sendTelegramScannerPhoto(token, chatId, result.reply, payBtn);
    } else {
      await callTelegramApi(token, 'sendMessage', {
        chat_id: chatId,
        text: result.reply,
      });
    }

    telegramStatus.handledTelegramMessages += 1;
    telegramStatus.handledVoiceMessages += 1;
    appendTurnsToLead({
      id: leadId,
      customerName,
      customerHandle,
      channel: 'telegram',
      telegramChatId: chatId,
      interestedPlan: payBtn?.planTitle || result.selectedPlan,
      status: result.detectedIntent,
      turns,
      lastMessage: transcript ? `[Voice] ${transcript}` : '[Voice Note]',
      scannerSent: result.sendScanner,
    });
    return;
  }

  // 4. Customer Sent Text (or caption on media)
  const userText =
    (typeof message.text === 'string' ? message.text.trim() : '') ||
    (typeof message.caption === 'string' ? message.caption.trim() : '');

  if (!userText) {
    await callTelegramApi(token, 'sendMessage', {
      chat_id: chatId,
      text: 'Haan bhai, likh kar ya voice message me batao kya help chahiye?',
    }).catch(() => {});
    return;
  }

  await callTelegramApi(token, 'sendChatAction', { chat_id: chatId, action: 'typing' }).catch(
    () => {},
  );

  // 4a. If customer previously uploaded screenshot without readable UTR and is sending UTR now:
  const utrCompletion = await tryCompleteAwaitingUtr({
    leadId,
    messageText: userText,
  });
  if (utrCompletion.handled && utrCompletion.botTurn) {
    await callTelegramApi(token, 'sendMessage', {
      chat_id: chatId,
      text: utrCompletion.botTurn.text,
    });
    if (utrCompletion.status === 'submitted' && utrCompletion.request) {
      await notifyOwnerTelegramApproval(utrCompletion.request, utrCompletion.telegramFileId);
    }
    telegramStatus.handledTelegramMessages += 1;
    return;
  }

  const existingLead = getLeadById(leadId);
  const history = existingLead?.transcript.map((t) => ({ role: t.role, text: t.text })) ?? [];

  const result = await generateHumanBotReply({
    message: userText,
    history,
    leadId,
  });

  const payBtn = result.sendScanner
    ? buildPayNowInfoForChat({
        selectedPlan: result.selectedPlan,
        userText,
        replyText: result.reply,
        leadInterestedPlan: existingLead?.interestedPlan,
        config: activeConfig,
      })
    : null;

  const now = new Date().toISOString();
  const turns: ChatTurn[] = [
    {
      id: `tg_u_${Date.now()}`,
      role: 'customer',
      text: userText,
      timestamp: now,
    },
    {
      id: `tg_b_${Date.now() + 1}`,
      role: 'bot',
      text: result.reply,
      timestamp: new Date(Date.now() + 100).toISOString(),
      imageUrl: result.sendScanner ? '/api/bot/scanner' : undefined,
      imageCaption: result.sendScanner ? `UPI: ${activeConfig.profile.upiId}` : undefined,
      attachmentType: result.sendScanner ? 'scanner' : undefined,
      paymentButton: payBtn ?? undefined,
    },
  ];

  if (result.sendScanner) {
    await sendTelegramScannerPhoto(token, chatId, result.reply, payBtn);
  } else {
    await callTelegramApi(token, 'sendMessage', {
      chat_id: chatId,
      text: result.reply,
    });
  }

  telegramStatus.handledTelegramMessages += 1;
  telegramStatus.lastError = null;
  appendTurnsToLead({
    id: leadId,
    customerName,
    customerHandle,
    channel: 'telegram',
    telegramChatId: chatId,
    interestedPlan: payBtn?.planTitle || result.selectedPlan,
    status: result.detectedIntent,
    turns,
    lastMessage: userText,
    scannerSent: result.sendScanner,
  });
}

export async function handleTelegramWebhookUpdate(
  update: Record<string, unknown>,
  secretHeader: string,
): Promise<{ accepted: boolean; reason?: string }> {
  const token = process.env.TELEGRAM_BOT_TOKEN?.trim();
  if (!token) return { accepted: false, reason: 'Token not configured' };

  const expected = getWebhookSecretToken(token);
  if (secretHeader && secretHeader !== expected) {
    return { accepted: false, reason: 'Invalid webhook secret' };
  }

  const msg = (update.message ?? (update.callback_query as Record<string, unknown> | undefined)?.message) as
    | Record<string, unknown>
    | undefined;
  const chatObj = (msg?.chat ?? {}) as Record<string, unknown>;
  const chatId = typeof chatObj.id === 'number' ? chatObj.id : 0;

  telegramStatus.connected = true;
  telegramStatus.lastPollAt = new Date().toISOString();

  enqueueChatTask(chatId, async () => {
    try {
      await processTelegramUpdate(token, update);
    } catch (err) {
      await handleTelegramUpdateError(
        token,
        chatId,
        Boolean(update.message),
        err,
        'Webhook update handler error',
      );
    }
  });

  return { accepted: true };
}

export async function enableTelegramWebhook(publicBaseUrl: string): Promise<LiveBotStatus> {
  const token = process.env.TELEGRAM_BOT_TOKEN?.trim();
  if (!token) throw new Error('TELEGRAM_BOT_TOKEN missing.');

  const cleanBase = publicBaseUrl.trim().replace(/\/+$/, '');
  if (!/^https:\/\/[a-zA-Z0-9.-]+/.test(cleanBase)) {
    throw new Error('Webhook ke liye HTTPS public app URL zaroori hai (Publish karne ke baad use karein).');
  }
  if (/ais-dev-/i.test(cleanBase)) {
    throw new Error(
      'Preview URL (ais-dev) private hoti hai — pehle app ko Publish karein, phir Published URL par 1-click Enable Webhook dabayein!',
    );
  }

  const webhookUrl = `${cleanBase}/api/telegram/webhook`;
  const secretToken = getWebhookSecretToken(token);

  await callTelegramApi(token, 'setWebhook', {
    url: webhookUrl,
    secret_token: secretToken,
    allowed_updates: ['message', 'callback_query'],
    drop_pending_updates: false,
  });

  const meResp = await callTelegramApi(token, 'getMe', {}, 15000);
  const me = (meResp.result ?? {}) as Record<string, unknown>;

  pollingAbortFlag = true;
  pollingStarted = false;
  webhookMeta = { enabled: true, url: webhookUrl };
  persistJson(WEBHOOK_META_FILE, webhookMeta);

  telegramStatus.connected = true;
  telegramStatus.botUsername = me.username ? `@${String(me.username)}` : telegramStatus.botUsername;
  telegramStatus.botFirstName = me.first_name ? String(me.first_name) : telegramStatus.botFirstName;
  telegramStatus.webhookEnabled = true;
  telegramStatus.webhookUrl = webhookUrl;
  telegramStatus.lastError = null;
  return getLiveBotStatus();
}

export async function disableTelegramWebhook(): Promise<LiveBotStatus> {
  const token = process.env.TELEGRAM_BOT_TOKEN?.trim();
  if (token) {
    await callTelegramApi(token, 'deleteWebhook', { drop_pending_updates: false }).catch(() => {});
  }
  webhookMeta = { enabled: false, url: '' };
  persistJson(WEBHOOK_META_FILE, webhookMeta);
  telegramStatus.webhookEnabled = false;
  telegramStatus.webhookUrl = null;
  startTelegramBotIfConfigured();
  return getLiveBotStatus();
}

export function startTelegramBotIfConfigured() {
  if (!followUpSchedulerStarted) {
    followUpSchedulerStarted = true;
    setInterval(() => {
      void runPendingQrFollowUps(false).catch(() => {});
    }, 60_000);
  }

  const token = process.env.TELEGRAM_BOT_TOKEN?.trim();
  if (!token) {
    telegramStatus.tokenConfigured = false;
    telegramStatus.connected = false;
    return;
  }

  telegramStatus.tokenConfigured = true;

  // If 24/7 Webhook mode is enabled on a published URL, verify bot identity without polling conflict
  if (webhookMeta.enabled && webhookMeta.url) {
    telegramStatus.webhookEnabled = true;
    telegramStatus.webhookUrl = webhookMeta.url;
    void callTelegramApi(token, 'getMe', {}, 15000)
      .then((meResp) => {
        const me = (meResp.result ?? {}) as Record<string, unknown>;
        telegramStatus.connected = true;
        telegramStatus.botUsername = me.username ? `@${String(me.username)}` : null;
        telegramStatus.botFirstName = me.first_name ? String(me.first_name) : null;
        telegramStatus.lastError = null;
        console.log(`Telegram Bot Webhook Mode Active: ${webhookMeta.url}`);
      })
      .catch((err) => {
        telegramStatus.lastError = err instanceof Error ? err.message : 'Webhook verify error';
      });
    return;
  }

  if (pollingStarted) return;
  pollingStarted = true;
  pollingAbortFlag = false;

  const runLoop = async () => {
    let backoffMs = 2000;
    while (!pollingAbortFlag) {
      try {
        if (!telegramStatus.connected) {
          const meResp = await callTelegramApi(token, 'getMe', {}, 15000);
          const me = (meResp.result ?? {}) as Record<string, unknown>;
          telegramStatus.connected = true;
          telegramStatus.botUsername = me.username ? `@${String(me.username)}` : null;
          telegramStatus.botFirstName = me.first_name ? String(me.first_name) : null;
          telegramStatus.lastError = null;
          await callTelegramApi(token, 'deleteWebhook', { drop_pending_updates: false }, 15000).catch(
            () => {},
          );
          console.log(`Telegram Human-AI Bot connected: ${telegramStatus.botUsername ?? 'active'}`);
        }

        const res = await callTelegramApi(
          token,
          'getUpdates',
          {
            offset: lastUpdateId + 1,
            timeout: 25,
            allowed_updates: ['message', 'callback_query'],
          },
          35000,
        );

        telegramStatus.lastPollAt = new Date().toISOString();
        const updates = Array.isArray(res.result) ? (res.result as Record<string, unknown>[]) : [];
        backoffMs = 1500;

        for (const update of updates) {
          const uid = typeof update.update_id === 'number' ? update.update_id : 0;
          if (uid > lastUpdateId) lastUpdateId = uid;

          const msg = (update.message ?? (update.callback_query as Record<string, unknown> | undefined)?.message) as
            | Record<string, unknown>
            | undefined;
          const chatObj = (msg?.chat ?? {}) as Record<string, unknown>;
          const chatId = typeof chatObj.id === 'number' ? chatObj.id : 0;

          enqueueChatTask(chatId, async () => {
            try {
              await processTelegramUpdate(token, update);
            } catch (err) {
              await handleTelegramUpdateError(
                token,
                chatId,
                Boolean(update.message),
                err,
                'Update handler error',
              );
            }
          });
        }
      } catch (err) {
        const errText = err instanceof Error ? err.message : 'Transient polling error';
        if (!/abort/i.test(errText)) {
          telegramStatus.lastError = errText;
          console.warn('Telegram poll cycle retry:', errText);
        }
        await new Promise((r) => setTimeout(r, backoffMs));
        backoffMs = Math.min(backoffMs * 2, 15000);
      }
    }
    pollingStarted = false;
  };

  void runLoop();
}

