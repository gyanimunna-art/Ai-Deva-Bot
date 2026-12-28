import { GoogleGenAI } from '@google/genai';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  getAdminCredentialSnapshot,
  hydrateAdminCredentialFromRemote,
  isPersistentDiskConfigured,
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
  DailyAnalyticsBucket,
  DoubtCategory,
  FraudLockEntry,
  FraudLockRegistry,
  GameProofLink,
  LeadStatus,
  LiveBotStatus,
  OfferCode,
  PaymentApprovalRequest,
  PendingProofFollowUp,
  TrainingSessionLog,
} from '../src/types/bot.ts';

const CONFIGURED_DISK_DIR = (
  process.env.BOT_DATA_DIR ||
  process.env.RENDER_DISK_PATH ||
  ''
).trim();
const DATA_DIR = CONFIGURED_DISK_DIR
  ? path.resolve(CONFIGURED_DISK_DIR, 'bot-runtime')
  : path.resolve(process.cwd(), '.bot-runtime');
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
const SUPPORT_ADMIN_FILE = path.join(DATA_DIR, 'support-admin.json');
const PROOF_LINKS_FILE = path.join(DATA_DIR, 'proof-links.json');
const AWAITING_PROOF_FILE = path.join(DATA_DIR, 'awaiting-proof-game.json');
const FRAUD_REGISTRY_FILE = path.join(DATA_DIR, 'fraud-registry.json');
const ANALYTICS_FILE = path.join(DATA_DIR, 'daily-analytics.json');
const OFFERS_FILE = path.join(DATA_DIR, 'offer-codes.json');
const PROOF_FOLLOWUPS_FILE = path.join(DATA_DIR, 'proof-followups.json');

interface SupportAdminMeta {
  username: string;
  chatId: number | null;
  updatedAt: string;
}

const PAYMENT_PROBLEM_ALERT_COOLDOWN_MS = 2 * 60 * 1000;
const paymentProblemAlertCooldown = new Map<string, number>();
const AWAITING_PROOF_TTL_MS = 30 * 60 * 1000;

export const DEFAULT_BEHAVIOR_RULES: BotBehaviorRules = {
  singlePendingRequestOnly: true,
  requireUtrWithScreenshot: true,
  autoReadScreenshotUtr: true,
  utrDigitsRequired: 12,
  trackApprovedCustomers: true,
  antiTimepassGuard: true,
  qrFollowUpEnabled: true,
  qrFollowUpDelayMinutes: 30,
  maintenanceMode: false,
  maintenanceMessage:
    'Bhai abhi booking aur server thode time ke liye maintenance / pause par hai. Jaldi wapas open hoga — thoda wait karo, jaise hi open hoga turant message kar dena.',
  dailyReportEnabled: true,
  dailyReportHourIst: 22,
  proofFollowUpEnabled: true,
  proofFollowUpDelayMinutes: 1.5,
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
  aiPaymentVerified?: boolean;
  aiVerificationNote?: string;
  imageHash?: string;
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
let supportAdminMeta: SupportAdminMeta = { username: '', chatId: null, updatedAt: '' };
let gameProofLinks: GameProofLink[] = [];
let awaitingGameForProofByLead: Record<string, string> = {};
let fraudRegistry: FraudLockRegistry = { utrs: {}, imageHashes: {} };
let dailyAnalyticsByDate: Record<string, DailyAnalyticsBucket> = {};
let lastDailyReportSentDate = '';
let offerCodes: OfferCode[] = [];
let pendingProofFollowUps: Record<string, PendingProofFollowUp> = {};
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
      if (Array.isArray(parsed)) activeLeads = parsed.slice(0, 1000);
    }
    if (fs.existsSync(PAYMENTS_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(PAYMENTS_FILE, 'utf-8')) as PaymentApprovalRequest[];
      if (Array.isArray(parsed)) {
        paymentRequests = parsed.slice(0, 1000).map((r) => ({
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
    if (fs.existsSync(SUPPORT_ADMIN_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(SUPPORT_ADMIN_FILE, 'utf-8')) as Partial<SupportAdminMeta>;
      if (parsed && typeof parsed === 'object') {
        supportAdminMeta = {
          username: typeof parsed.username === 'string' ? parsed.username : '',
          chatId: typeof parsed.chatId === 'number' && Number.isFinite(parsed.chatId) ? parsed.chatId : null,
          updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : '',
        };
      }
    }
    if (fs.existsSync(PROOF_LINKS_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(PROOF_LINKS_FILE, 'utf-8')) as unknown;
      if (Array.isArray(parsed)) {
        gameProofLinks = sanitizeGameProofLinks(parsed);
      }
    }
    if (fs.existsSync(AWAITING_PROOF_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(AWAITING_PROOF_FILE, 'utf-8')) as Record<string, string>;
      if (parsed && typeof parsed === 'object') {
        awaitingGameForProofByLead = parsed;
      }
    }
    if (fs.existsSync(AWAITING_UTR_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(AWAITING_UTR_FILE, 'utf-8')) as Record<
        string,
        AwaitingUtrDraft
      >;
      if (parsed && typeof parsed === 'object') awaitingUtrByLead = parsed;
    }
    if (fs.existsSync(FRAUD_REGISTRY_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(FRAUD_REGISTRY_FILE, 'utf-8')) as Partial<FraudLockRegistry>;
      if (parsed && typeof parsed === 'object') {
        fraudRegistry = {
          utrs: parsed.utrs && typeof parsed.utrs === 'object' ? parsed.utrs : {},
          imageHashes: parsed.imageHashes && typeof parsed.imageHashes === 'object' ? parsed.imageHashes : {},
        };
      }
    }
    if (fs.existsSync(ANALYTICS_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(ANALYTICS_FILE, 'utf-8')) as {
        buckets?: Record<string, DailyAnalyticsBucket>;
        lastDailyReportSentDate?: string;
      };
      if (parsed && typeof parsed === 'object') {
        if (parsed.buckets && typeof parsed.buckets === 'object') {
          dailyAnalyticsByDate = parsed.buckets;
        }
        if (typeof parsed.lastDailyReportSentDate === 'string') {
          lastDailyReportSentDate = parsed.lastDailyReportSentDate;
        }
      }
    }
    if (fs.existsSync(OFFERS_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(OFFERS_FILE, 'utf-8')) as unknown;
      if (Array.isArray(parsed)) offerCodes = sanitizeOfferCodes(parsed);
    }
    if (fs.existsSync(PROOF_FOLLOWUPS_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(PROOF_FOLLOWUPS_FILE, 'utf-8')) as Record<
        string,
        PendingProofFollowUp
      >;
      if (parsed && typeof parsed === 'object') pendingProofFollowUps = parsed;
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
const REMOTE_KEYS = {
  auth: 'predictorbot:v1:auth',
  config: 'predictorbot:v1:config',
  leads: 'predictorbot:v1:leads',
  payments: 'predictorbot:v1:payments',
  ops: 'predictorbot:v1:ops',
  scanner: 'predictorbot:v1:scanner',
} as const;

let remoteSaveTimer: ReturnType<typeof setTimeout> | null = null;
let hydratingFromRemote = false;
let lastCloudSaveAt: string | null = null;
let lastCloudSaveError: string | null = null;

export function isRemotePersistenceEnabled(): boolean {
  return Boolean(
    process.env.UPSTASH_REDIS_REST_URL?.trim() && process.env.UPSTASH_REDIS_REST_TOKEN?.trim(),
  );
}

function getUpstashCreds(): { baseUrl: string; token: string } | null {
  const baseUrl = process.env.UPSTASH_REDIS_REST_URL?.trim().replace(/\/+$/, '');
  const token = process.env.UPSTASH_REDIS_REST_TOKEN?.trim();
  if (!baseUrl || !token) return null;
  return { baseUrl, token };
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

function compactLeadsForCloud(list: CustomerLead[]): CustomerLead[] {
  return list.slice(0, 1000).map((l) => ({
    ...l,
    transcript: Array.isArray(l.transcript) ? l.transcript.slice(-16) : [],
  }));
}

function buildRemoteConfigPayload() {
  return {
    version: 2,
    savedAt: new Date().toISOString(),
    lastSyncedAt,
    config: activeConfig,
    behaviorRules,
    gameProofLinks,
    offerCodes,
    webhookMeta,
    supportAdminMeta,
  };
}

function buildRemoteOpsPayload() {
  return {
    trainingLogs: trainingLogs.slice(0, 50),
    broadcasts: broadcastLogs.slice(0, 50),
    awaitingGameForProofByLead,
    awaitingUtrByLead,
    fraudRegistry,
    dailyAnalytics: {
      buckets: dailyAnalyticsByDate,
      lastDailyReportSentDate,
    },
    pendingProofFollowUps,
  };
}

async function upstashSetJson(
  creds: { baseUrl: string; token: string },
  key: string,
  value: unknown,
): Promise<void> {
  const payload = JSON.stringify(value);
  const res = await fetchWithTimeout(
    `${creds.baseUrl}/set/${encodeURIComponent(key)}`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${creds.token}`,
        'Content-Type': 'text/plain; charset=utf-8',
      },
      body: payload,
    },
    12000,
  );
  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`Upstash SET ${key} failed (${res.status}): ${errText.slice(0, 120)}`);
  }
}

async function upstashGetJson<T>(
  creds: { baseUrl: string; token: string },
  key: string,
): Promise<T | null> {
  const res = await fetchWithTimeout(
    `${creds.baseUrl}/get/${encodeURIComponent(key)}`,
    {
      method: 'GET',
      headers: { Authorization: `Bearer ${creds.token}` },
    },
    10000,
  );
  if (!res.ok) return null;
  const json = (await res.json()) as { result?: string | null };
  if (!json.result || typeof json.result !== 'string') return null;
  return JSON.parse(json.result) as T;
}

async function pushRemoteStateToUpstash(): Promise<void> {
  const creds = getUpstashCreds();
  if (!creds) return;
  const authSnap = getAdminCredentialSnapshot();
  const scannerSnap = getCustomScannerBackupPayload();
  const tasks: Array<{ name: string; run: () => Promise<void> }> = [
    { name: 'config', run: () => upstashSetJson(creds, REMOTE_KEYS.config, buildRemoteConfigPayload()) },
    { name: 'leads', run: () => upstashSetJson(creds, REMOTE_KEYS.leads, compactLeadsForCloud(activeLeads)) },
    { name: 'payments', run: () => upstashSetJson(creds, REMOTE_KEYS.payments, paymentRequests.slice(0, 1000)) },
    { name: 'ops', run: () => upstashSetJson(creds, REMOTE_KEYS.ops, buildRemoteOpsPayload()) },
  ];
  if (authSnap) {
    tasks.push({ name: 'auth', run: () => upstashSetJson(creds, REMOTE_KEYS.auth, authSnap) });
  }
  if (scannerSnap?.dataUrl && scannerSnap.dataUrl.length <= 900_000) {
    tasks.push({ name: 'scanner', run: () => upstashSetJson(creds, REMOTE_KEYS.scanner, scannerSnap) });
  }

  const results = await Promise.allSettled(tasks.map((t) => t.run()));
  const errors: string[] = [];
  results.forEach((r, idx) => {
    if (r.status === 'rejected') {
      const msg = r.reason instanceof Error ? r.reason.message : String(r.reason);
      errors.push(`${tasks[idx].name}: ${msg}`);
    }
  });
  if (errors.length > 0) {
    lastCloudSaveError = errors[0].slice(0, 200);
    console.warn('Remote state sync partial failure:', errors.join(' | '));
  } else {
    lastCloudSaveAt = new Date().toISOString();
    lastCloudSaveError = null;
  }
}

export async function flushRemoteStateNow(): Promise<void> {
  if (remoteSaveTimer) {
    clearTimeout(remoteSaveTimer);
    remoteSaveTimer = null;
  }
  if (!isRemotePersistenceEnabled()) return;
  await pushRemoteStateToUpstash();
}

function scheduleRemoteStateSave() {
  if (hydratingFromRemote || !isRemotePersistenceEnabled()) return;
  if (remoteSaveTimer) clearTimeout(remoteSaveTimer);
  remoteSaveTimer = setTimeout(() => {
    remoteSaveTimer = null;
    void pushRemoteStateToUpstash();
  }, 350);
}

setAdminCredentialChangeHook(() => {
  void flushRemoteStateNow();
});

export async function hydrateServerStateFromRemote(): Promise<boolean> {
  const creds = getUpstashCreds();
  if (!creds) return false;
  try {
    const [authSnap, cfgSnap, leadsSnap, paysSnap, opsSnap, scannerSnap] = await Promise.all([
      upstashGetJson<unknown>(creds, REMOTE_KEYS.auth).catch(() => null),
      upstashGetJson<ReturnType<typeof buildRemoteConfigPayload>>(creds, REMOTE_KEYS.config).catch(() => null),
      upstashGetJson<CustomerLead[]>(creds, REMOTE_KEYS.leads).catch(() => null),
      upstashGetJson<PaymentApprovalRequest[]>(creds, REMOTE_KEYS.payments).catch(() => null),
      upstashGetJson<ReturnType<typeof buildRemoteOpsPayload>>(creds, REMOTE_KEYS.ops).catch(() => null),
      upstashGetJson<{ dataUrl: string; mimeType: string }>(creds, REMOTE_KEYS.scanner).catch(() => null),
    ]);

    const hasSplitData = Boolean(authSnap || cfgSnap || leadsSnap || paysSnap || opsSnap || scannerSnap);
    let legacySnap: Record<string, unknown> | null = null;
    if (!hasSplitData) {
      legacySnap = await upstashGetJson<Record<string, unknown>>(creds, REMOTE_STATE_KEY).catch(() => null);
      if (!legacySnap || typeof legacySnap !== 'object') return false;
    }

    hydratingFromRemote = true;
    try {
      const cfgSource = cfgSnap ?? (legacySnap as Partial<ReturnType<typeof buildRemoteConfigPayload>> | null);
      if (cfgSource?.config?.profile && Array.isArray(cfgSource.config.plans) && Array.isArray(cfgSource.config.doubts)) {
        activeConfig = cfgSource.config;
        lastSyncedAt = cfgSource.lastSyncedAt || cfgSource.savedAt || new Date().toISOString();
        persistJson(CONFIG_FILE, activeConfig);
      }
      if (cfgSource?.behaviorRules && typeof cfgSource.behaviorRules === 'object') {
        behaviorRules = { ...DEFAULT_BEHAVIOR_RULES, ...cfgSource.behaviorRules };
        persistJson(BEHAVIOR_RULES_FILE, behaviorRules);
      }
      if (cfgSource?.webhookMeta && typeof cfgSource.webhookMeta.url === 'string') {
        webhookMeta = { enabled: Boolean(cfgSource.webhookMeta.enabled), url: cfgSource.webhookMeta.url };
        persistJson(WEBHOOK_META_FILE, webhookMeta);
      }
      if (cfgSource?.supportAdminMeta && typeof cfgSource.supportAdminMeta === 'object') {
        const sm = cfgSource.supportAdminMeta as Partial<SupportAdminMeta>;
        supportAdminMeta = {
          username: typeof sm.username === 'string' ? sm.username : '',
          chatId: typeof sm.chatId === 'number' && Number.isFinite(sm.chatId) ? sm.chatId : null,
          updatedAt: typeof sm.updatedAt === 'string' ? sm.updatedAt : '',
        };
        persistJson(SUPPORT_ADMIN_FILE, supportAdminMeta);
      }
      if (Array.isArray(cfgSource?.gameProofLinks)) {
        gameProofLinks = sanitizeGameProofLinks(cfgSource.gameProofLinks);
        persistJson(PROOF_LINKS_FILE, gameProofLinks);
      }
      if (Array.isArray(cfgSource?.offerCodes)) {
        offerCodes = sanitizeOfferCodes(cfgSource.offerCodes);
        persistJson(OFFERS_FILE, offerCodes);
      }

      const effScanner = scannerSnap ?? (legacySnap?.customScanner as { dataUrl?: string } | null);
      if (effScanner?.dataUrl) {
        saveCustomScannerImage(effScanner.dataUrl);
      }

      const effLeads = Array.isArray(leadsSnap)
        ? leadsSnap
        : Array.isArray(legacySnap?.leads)
          ? (legacySnap.leads as CustomerLead[])
          : null;
      if (effLeads) {
        activeLeads = effLeads.slice(0, 1000);
        persistJson(LEADS_FILE, activeLeads);
      }

      const effPayments = Array.isArray(paysSnap)
        ? paysSnap
        : Array.isArray(legacySnap?.payments)
          ? (legacySnap.payments as PaymentApprovalRequest[])
          : null;
      if (effPayments) {
        paymentRequests = effPayments.slice(0, 1000);
        persistJson(PAYMENTS_FILE, paymentRequests);
      }

      const effOps = opsSnap ?? (legacySnap as Partial<ReturnType<typeof buildRemoteOpsPayload>> | null);
      if (Array.isArray(effOps?.trainingLogs)) {
        trainingLogs = effOps.trainingLogs.slice(0, 50);
        persistJson(TRAINING_LOGS_FILE, trainingLogs);
      }
      if (Array.isArray(effOps?.broadcasts)) {
        broadcastLogs = effOps.broadcasts.slice(0, 50);
        persistJson(BROADCASTS_FILE, broadcastLogs);
      }
      if (effOps?.awaitingGameForProofByLead && typeof effOps.awaitingGameForProofByLead === 'object') {
        awaitingGameForProofByLead = effOps.awaitingGameForProofByLead;
        persistJson(AWAITING_PROOF_FILE, awaitingGameForProofByLead);
      }
      if (effOps?.awaitingUtrByLead && typeof effOps.awaitingUtrByLead === 'object') {
        awaitingUtrByLead = effOps.awaitingUtrByLead;
        persistJson(AWAITING_UTR_FILE, awaitingUtrByLead);
      }
      if (effOps?.fraudRegistry && typeof effOps.fraudRegistry === 'object') {
        const fr = effOps.fraudRegistry as Partial<FraudLockRegistry>;
        fraudRegistry = {
          utrs: fr.utrs && typeof fr.utrs === 'object' ? fr.utrs : {},
          imageHashes: fr.imageHashes && typeof fr.imageHashes === 'object' ? fr.imageHashes : {},
        };
        persistJson(FRAUD_REGISTRY_FILE, fraudRegistry);
      }
      if (effOps?.dailyAnalytics && typeof effOps.dailyAnalytics === 'object') {
        const da = effOps.dailyAnalytics as {
          buckets?: Record<string, DailyAnalyticsBucket>;
          lastDailyReportSentDate?: string;
        };
        if (da.buckets && typeof da.buckets === 'object') {
          dailyAnalyticsByDate = da.buckets;
        }
        if (typeof da.lastDailyReportSentDate === 'string') {
          lastDailyReportSentDate = da.lastDailyReportSentDate;
        }
        persistJson(ANALYTICS_FILE, {
          buckets: dailyAnalyticsByDate,
          lastDailyReportSentDate,
        });
      }
      if (effOps?.pendingProofFollowUps && typeof effOps.pendingProofFollowUps === 'object') {
        pendingProofFollowUps = effOps.pendingProofFollowUps as Record<string, PendingProofFollowUp>;
        persistJson(PROOF_FOLLOWUPS_FILE, pendingProofFollowUps);
      }

      const effAuth = authSnap ?? legacySnap?.adminCredential;
      if (effAuth) {
        hydrateAdminCredentialFromRemote(effAuth);
      }
      pruneOldCompletedPayments();
      lastCloudSaveAt = new Date().toISOString();
      lastCloudSaveError = null;
      console.log(`Restored bot state from Upstash cloud backup (${activeLeads.length} leads, ${paymentRequests.length} payments).`);
      return true;
    } finally {
      hydratingFromRemote = false;
    }
  } catch (err) {
    lastCloudSaveError = err instanceof Error ? err.message : String(err);
    console.warn('Remote state restore skipped:', lastCloudSaveError);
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
    gameProofLinks,
    offerCodes,
    customScannerDataUrl: getCustomScannerDataUrl(),
    webhookUrl: webhookMeta.url || '',
  };
}

export function restoreFullBotBackup(input: {
  config?: BotConfigPayload | null;
  behaviorRules?: Partial<BotBehaviorRules> | null;
  gameProofLinks?: unknown;
  offerCodes?: unknown;
  customScannerDataUrl?: string | null;
}) {
  if (input.config?.profile && Array.isArray(input.config.plans) && Array.isArray(input.config.doubts)) {
    setActiveBotConfig(input.config);
  }
  if (input.behaviorRules && typeof input.behaviorRules === 'object') {
    setBotBehaviorRules(input.behaviorRules);
  }
  if (Array.isArray(input.gameProofLinks)) {
    setGameProofLinks(input.gameProofLinks);
  }
  if (Array.isArray(input.offerCodes)) {
    setOfferCodes(input.offerCodes);
  }
  if (typeof input.customScannerDataUrl === 'string' && input.customScannerDataUrl.startsWith('data:image/')) {
    saveCustomScannerImage(input.customScannerDataUrl);
  }
  return {
    config: activeConfig,
    behaviorRules,
    gameProofLinks,
    offerCodes,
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
  // Never auto-delete approved/rejected/pending payment records — keep history permanently
  // (up to 1000 records) until the owner explicitly taps Clear History.
  let leadsTouched = false;
  for (const req of paymentRequests) {
    if (req.status === 'approved') {
      const lead = activeLeads.find((l) => l.id === req.leadId);
      if (lead && lead.status !== 'approved') {
        lead.status = 'approved';
        if (!lead.approvedAt) lead.approvedAt = req.reviewedAt || req.createdAt;
        leadsTouched = true;
      }
    }
  }
  if (leadsTouched) {
    persistJson(LEADS_FILE, activeLeads);
  }
  return 0;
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

const KNOWN_PLATFORM_APPS: Array<{ pattern: RegExp; label: string }> = [
  { pattern: /\b1\s*win\b/i, label: '1win' },
  { pattern: /\b1\s*x\s*bet\b/i, label: '1xBet' },
  { pattern: /\bstake\b/i, label: 'Stake' },
  { pattern: /\bbc\.?\s*game\b/i, label: 'BC.Game' },
  { pattern: /\bparimatch\b/i, label: 'Parimatch' },
  { pattern: /\bmostbet\b/i, label: 'Mostbet' },
  { pattern: /\bmelbet\b/i, label: 'Melbet' },
  { pattern: /\b4\s*ra\s*bet\b/i, label: '4rabet' },
  { pattern: /\bmegapari\b/i, label: 'Megapari' },
  { pattern: /\bpin[\s-]*up\b/i, label: 'Pin-Up' },
  { pattern: /\blinebet\b/i, label: 'Linebet' },
  { pattern: /\bbetway\b/i, label: 'Betway' },
  { pattern: /\bbluechip\b/i, label: 'Bluechip' },
  { pattern: /\bfairplay\b/i, label: 'Fairplay' },
  { pattern: /\blotus\s*365\b/i, label: 'Lotus365' },
  { pattern: /\bdaman(?:\s*games?)?\b/i, label: 'Daman' },
  { pattern: /\btiranga\b/i, label: 'Tiranga' },
  { pattern: /\b91\s*club\b/i, label: '91Club' },
  { pattern: /\bbdg(?:\s*win|\s*game)?\b/i, label: 'BDG' },
  { pattern: /\bok\s*win\b/i, label: 'OKWin' },
  { pattern: /\bjalwa(?:\s*games?)?\b/i, label: 'Jalwa' },
  { pattern: /\b55\s*club\b/i, label: '55Club' },
  { pattern: /\b82\s*lottery\b/i, label: '82Lottery' },
  { pattern: /\bdiu\s*win\b/i, label: 'Diuwin' },
  { pattern: /\btc\s*lottery\b/i, label: 'TC Lottery' },
  { pattern: /\bbig\s*mumbai\b/i, label: 'Big Mumbai' },
  { pattern: /\braja\s*games?\b/i, label: 'Raja Games' },
  { pattern: /\bgoa\s*games?\b/i, label: 'Goa Games' },
  { pattern: /\bsikkim(?:\s*game)?\b/i, label: 'Sikkim' },
  { pattern: /\bdream\s*99\b/i, label: 'Dream99' },
  { pattern: /\btashan\b/i, label: 'Tashan' },
  { pattern: /\bkhelo\s*24\b/i, label: 'Khelo24' },
  { pattern: /\bjungli\s*win\b/i, label: 'JungliWin' },
  { pattern: /\bwinzo\b/i, label: 'WinZO' },
  { pattern: /\brummy\s*circle\b/i, label: 'RummyCircle' },
  { pattern: /\bzupee\b/i, label: 'Zupee' },
  { pattern: /\bjeetwin\b/i, label: 'JeetWin' },
  { pattern: /\bcricbaba\b/i, label: 'Cricbaba' },
  { pattern: /\bbaji(?:\s*live)?\b/i, label: 'Baji' },
  { pattern: /\bdhani\s*win\b/i, label: 'Dhani Win' },
  { pattern: /\b51\s*game\b/i, label: '51 Game' },
  { pattern: /\braja\s*luck\b/i, label: 'Raja Luck' },
  { pattern: /\bkwg(?:\s*game)?\b/i, label: 'KWG Game' },
  { pattern: /\bbharat\s*club\b/i, label: 'Bharat Club' },
  { pattern: /\bin\s*999\b/i, label: 'IN999' },
  { pattern: /\bdm\s*win\b/i, label: 'DM Win' },
  { pattern: /\bpak\s*game\b/i, label: 'Pak Game' },
  { pattern: /\b6\s*club\b/i, label: '6 Club' },
  { pattern: /\byaari\s*win\b/i, label: 'Yaari Win' },
];

function sanitizeProofUrl(raw: unknown): string {
  const s = String(raw ?? '').trim().slice(0, 300);
  if (!s) return '';
  try {
    const parsed = new URL(s);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return '';
    return parsed.toString();
  } catch {
    return '';
  }
}

function normalizeGameKey(raw: string): string {
  return String(raw ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function sanitizeGameProofLinks(raw: unknown): GameProofLink[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: GameProofLink[] = [];
  for (let i = 0; i < raw.length && out.length < 500; i += 1) {
    const item = (raw[i] ?? {}) as Partial<GameProofLink>;
    const gameName = String(item.gameName ?? '').trim().slice(0, 60);
    const proofUrl = sanitizeProofUrl(item.proofUrl);
    const key = normalizeGameKey(gameName);
    if (!gameName || !key || !proofUrl || seen.has(key)) continue;
    seen.add(key);
    out.push({
      id:
        typeof item.id === 'string' && /^[a-zA-Z0-9_-]{3,64}$/.test(item.id)
          ? item.id
          : `proof_${Date.now()}_${i}`,
      gameName,
      proofUrl,
      active: item.active !== false,
    });
  }
  return out;
}

export function getGameProofLinks(): GameProofLink[] {
  return gameProofLinks;
}

export function setGameProofLinks(raw: unknown): GameProofLink[] {
  gameProofLinks = sanitizeGameProofLinks(raw);
  persistJson(PROOF_LINKS_FILE, gameProofLinks);
  return gameProofLinks;
}

export function findMentionedPlatforms(text: string): string[] {
  const clean = String(text ?? '');
  const hits: string[] = [];
  for (const app of KNOWN_PLATFORM_APPS) {
    if (app.pattern.test(clean) && !hits.includes(app.label)) {
      hits.push(app.label);
    }
  }
  return hits;
}

function levenshteinDistance(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;
  const prev = new Array<number>(n + 1);
  const curr = new Array<number>(n + 1);
  for (let j = 0; j <= n; j += 1) prev[j] = j;
  for (let i = 1; i <= m; i += 1) {
    curr[0] = i;
    for (let j = 1; j <= n; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
    }
    for (let j = 0; j <= n; j += 1) prev[j] = curr[j];
  }
  return prev[n];
}

function isFuzzyGameTokenMatch(candidate: string, target: string): boolean {
  if (!candidate || !target) return false;
  if (candidate === target) return true;
  // Require same first letter & reasonable length delta to avoid false matches
  if (candidate[0] !== target[0]) return false;
  const maxLen = Math.max(candidate.length, target.length);
  if (maxLen < 4) return false;
  const diff = Math.abs(candidate.length - target.length);
  const maxAllowedDist = maxLen <= 4 ? 1 : maxLen <= 8 ? 2 : 3;
  if (diff > maxAllowedDist) return false;
  return levenshteinDistance(candidate, target) <= maxAllowedDist;
}

function findMatchedProofLinksInText(
  text: string,
  links: GameProofLink[] = gameProofLinks,
): GameProofLink[] {
  const normalizedText = normalizeGameKey(text);
  if (!normalizedText) return [];
  const activeLinks = links
    .filter((l) => l.active && l.gameName.trim() && l.proofUrl.trim())
    .sort((a, b) => b.gameName.length - a.gameName.length);

  const matched: GameProofLink[] = [];
  const consumedSpans: Array<[number, number]> = [];
  for (const link of activeLinks) {
    const key = normalizeGameKey(link.gameName);
    if (!key) continue;
    const re = new RegExp(`(?<![a-z0-9])${escapeRegexLiteral(key)}(?![a-z0-9])`, 'i');
    const m = re.exec(normalizedText);
    if (!m || m.index === undefined) continue;
    const start = m.index;
    const end = start + m[0].length;
    const overlaps = consumedSpans.some(([s, e]) => !(end <= s || start >= e));
    if (overlaps) continue;
    consumedSpans.push([start, end]);
    matched.push(link);
  }
  if (matched.length > 0) return matched;

  // Fuzzy typo fallback (e.g., "avetor"/"avietor" -> "Aviator", "chiken road" -> "Chicken Road")
  const textTokens = normalizedText.split(' ').filter(Boolean);
  const fuzzyMatched: GameProofLink[] = [];
  const fuzzyIds = new Set<string>();
  for (const link of activeLinks) {
    const key = normalizeGameKey(link.gameName);
    const keyTokens = key.split(' ').filter(Boolean);
    if (keyTokens.length === 0 || keyTokens.length > textTokens.length) continue;
    for (let i = 0; i <= textTokens.length - keyTokens.length; i += 1) {
      const slice = textTokens.slice(i, i + keyTokens.length).join(' ');
      if (isFuzzyGameTokenMatch(slice, key)) {
        if (!fuzzyIds.has(link.id)) {
          fuzzyIds.add(link.id);
          fuzzyMatched.push(link);
        }
        break;
      }
    }
  }
  return fuzzyMatched;
}

function extractGuessedPlatformLabel(raw: string): string {
  const known = findMentionedPlatforms(raw);
  if (known.length > 0) return known[0];
  const winMatch = /\b([a-z0-9]{2,14}\s*(?:win|club|game|games|bet|lotto|lottery|play|casino))\b/i.exec(raw);
  if (winMatch?.[1]) {
    return winMatch[1].replace(/\s+/g, ' ').trim();
  }
  return '';
}

export function isProofRequestMessage(text: string): boolean {
  const clean = String(text ?? '').trim();
  if (!clean) return false;
  // Ignore customer saying they sent payment proof / screenshot
  if (
    /\b(payment|pay|upi|utr|transfer)\s*(ka|ki)?\s*(proof|screenshot|ss)\b/i.test(clean) &&
    /\b(bhej|sent|de\s*diya|kar\s*diya|ye\s*raha|le\s*lo|check)\b/i.test(clean)
  ) {
    return false;
  }
  return /\b(proof|proff|pruf|prooff|live\s*proof|win(?:ning)?\s*proof|result\s*(?:dikhao|bhejo|do|channel)|proof\s*(?:do|de\s*do|dikhao|bhejo|chahiye|link|channel|hai))\b/i.test(
    clean,
  );
}

function clearAwaitingProofState(leadId: string) {
  if (awaitingGameForProofByLead[leadId]) {
    delete awaitingGameForProofByLead[leadId];
    persistJson(AWAITING_PROOF_FILE, awaitingGameForProofByLead);
  }
}

function setAwaitingProofState(leadId: string) {
  awaitingGameForProofByLead[leadId] = new Date().toISOString();
  persistJson(AWAITING_PROOF_FILE, awaitingGameForProofByLead);
}

function isAwaitingProofActive(leadId: string): boolean {
  const ts = awaitingGameForProofByLead[leadId];
  if (!ts) return false;
  const age = Date.now() - new Date(ts).getTime();
  if (!Number.isFinite(age) || age > AWAITING_PROOF_TTL_MS) {
    clearAwaitingProofState(leadId);
    return false;
  }
  return true;
}

export function tryResolveGameProofLinkRequest(params: {
  leadId: string;
  message: string;
  history?: Array<{ role: 'customer' | 'bot'; text: string }>;
  cfg?: BotConfigPayload;
  links?: GameProofLink[];
}): {
  handled: boolean;
  action?:
    | 'ask_game_name'
    | 'clarify_app_vs_game'
    | 'clarify_multiple_games'
    | 'delivered_proof'
    | 'proof_not_available';
  reply?: string;
  matchedGame?: string;
  proofUrl?: string;
} {
  const { leadId, message, history = [], cfg = activeConfig, links = gameProofLinks } = params;
  const cleanMsg = String(message ?? '').trim();
  if (!cleanMsg) return { handled: false };

  const askingProofNow = isProofRequestMessage(cleanMsg);
  const awaitingGame = isAwaitingProofActive(leadId);
  if (!askingProofNow && !awaitingGame) {
    return { handled: false };
  }

  // Extract explicit matches from current message FIRST
  const msgMatchedLinks = findMatchedProofLinksInText(cleanMsg, links);
  const msgKnownGames = findMentionedGames(cleanMsg);
  const msgPlatforms = findMentionedPlatforms(cleanMsg);

  // If user was awaiting game selection but switched to an unrelated topic (price/qr/payment/greeting), release cleanly
  if (
    !askingProofNow &&
    awaitingGame &&
    msgMatchedLinks.length === 0 &&
    msgKnownGames.length === 0 &&
    msgPlatforms.length === 0 &&
    /\b(price|rate|plan|kitna|qr|scanner|upi|pay|payment|discount|kam|buy|lena|hi|hello|hey|bye|thanks|shukriya|chhod|chhodo|rehne\s*do)\b/i.test(
      cleanMsg,
    )
  ) {
    clearAwaitingProofState(leadId);
    return { handled: false };
  }

  // Ambiguous: customer named 2+ different saved games at once -> never guess!
  if (msgMatchedLinks.length > 1) {
    setAwaitingProofState(leadId);
    return {
      handled: true,
      action: 'clarify_multiple_games',
      reply:
        'Bhai ek time par ek hi exact game ka naam batao jiska proof aapko dekhna hai, taaki main aapko bilkul sahi proof link bhej sakoon.',
    };
  }

  // Exact single match in current message -> DELIVER ONLY THAT LINK!
  if (msgMatchedLinks.length === 1) {
    const matched = msgMatchedLinks[0];
    clearAwaitingProofState(leadId);
    return {
      handled: true,
      action: 'delivered_proof',
      matchedGame: matched.gameName,
      proofUrl: matched.proofUrl,
      reply: `Bhai ye raha ${matched.gameName} ka proof channel link:\n${matched.proofUrl}\n\nCheck kar lo — lena ho to batao.`,
    };
  }

  // Customer named a known game in current message that is NOT saved in admin proof links -> NEVER send another game's link!
  if (msgKnownGames.length > 0) {
    clearAwaitingProofState(leadId);
    const ownerHandle = formatOwnerContactHandle(cfg);
    return {
      handled: true,
      action: 'proof_not_available',
      reply: `Bhai abhi is game ka proof link yahan available nahi hai. Kripya exact game naam confirm karne ke liye ya proof ke liye mere owner se contact kar lo: ${ownerHandle}`,
    };
  }

  // Customer mentioned an APPLICATION / PLATFORM ONLY (e.g., "BDG Win", "Dhani Win", "1win") without exact game name!
  if (msgPlatforms.length > 0) {
    setAwaitingProofState(leadId);
    const appLabel = msgPlatforms[0];
    return {
      handled: true,
      action: 'clarify_app_vs_game',
      reply: `Haan bhai, ${appLabel} ek app/website hai aur isme bahut saare games hote hain. Aap iske andar kaun sa game khelte ho? Exact game ka naam batao, main proof link bhej dunga!`,
    };
  }

  // If customer explicitly asked for proof NOW ("proof do") without naming a game, check recent customer history
  if (askingProofNow) {
    const recentCustomerText = history
      .filter((h) => h.role === 'customer')
      .slice(-6)
      .map((h) => h.text)
      .join(' ');
    const histMatchedLinks = findMatchedProofLinksInText(recentCustomerText, links);
    const histKnownGames = findMentionedGames(recentCustomerText);
    const histPlatforms = findMentionedPlatforms(recentCustomerText);

    if (histMatchedLinks.length === 1) {
      const matched = histMatchedLinks[0];
      clearAwaitingProofState(leadId);
      return {
        handled: true,
        action: 'delivered_proof',
        matchedGame: matched.gameName,
        proofUrl: matched.proofUrl,
        reply: `Bhai ye raha ${matched.gameName} ka proof channel link:\n${matched.proofUrl}\n\nCheck kar lo — lena ho to batao.`,
      };
    }
    if (histMatchedLinks.length > 1) {
      setAwaitingProofState(leadId);
      return {
        handled: true,
        action: 'clarify_multiple_games',
        reply:
          'Bhai aapko kaun se game ka proof dekhna hai? Ek exact game ka naam batao, phir main aapko usi ka proof link bhej dunga.',
      };
    }
    if (histKnownGames.length > 0) {
      clearAwaitingProofState(leadId);
      const ownerHandle = formatOwnerContactHandle(cfg);
      return {
        handled: true,
        action: 'proof_not_available',
        reply: `Bhai abhi is game ka proof link yahan available nahi hai. Kripya exact game naam confirm karne ke liye ya proof ke liye mere owner se contact kar lo: ${ownerHandle}`,
      };
    }
    if (histPlatforms.length > 0) {
      setAwaitingProofState(leadId);
      const appLabel = histPlatforms[0];
      return {
        handled: true,
        action: 'clarify_app_vs_game',
        reply: `Haan bhai, ${appLabel} ek app/website hai aur isme bahut saare games hote hain. Aap iske andar kaun sa game khelte ho? Exact game ka naam batao, main proof link bhej dunga!`,
      };
    }

    // No game or app mentioned anywhere -> ask which exact game (NO game name revealed!)
    setAwaitingProofState(leadId);
    return {
      handled: true,
      action: 'ask_game_name',
      reply:
        'Bhai aapko kaun se game ka proof dekhna hai? Exact game ka naam batao, phir main aapko usi game ka proof link bhej dunga.',
    };
  }

  // Customer is in awaitingGameForProof mode and replied with an app name or unclear short text:
  // KEEP awaiting proof mode alive until they name the exact game OR switch topic!
  const wordCount = cleanMsg.split(/\s+/).filter(Boolean).length;
  if (awaitingGame && wordCount <= 6) {
    const guessedApp = extractGuessedPlatformLabel(cleanMsg);
    if (guessedApp) {
      setAwaitingProofState(leadId);
      return {
        handled: true,
        action: 'clarify_app_vs_game',
        reply: `Haan bhai, ${guessedApp} ek app/website hai aur isme bahut saare games hote hain. Aap iske andar kaun sa game khelte ho? Exact game ka naam batao, main proof link bhej dunga!`,
      };
    }
    setAwaitingProofState(leadId);
    return {
      handled: true,
      action: 'ask_game_name',
      reply:
        'Bhai uske andar bahut saare games hain. Exact game ka naam batao (jaise kaun sa game khelte ho), tabhi sahi proof link bhej paunga!',
    };
  }

  return { handled: false };
}

// ============================================================================
// #1 Duplicate UTR & Screenshot Hash Fraud Lock
// ============================================================================

function normalizeUtrKey(utr?: string | null): string {
  return String(utr ?? '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');
}

export function computeImageSha256(imageBuffer?: Buffer | null, screenshotUrl?: string): string {
  try {
    if (imageBuffer && imageBuffer.byteLength > 0) {
      return crypto.createHash('sha256').update(imageBuffer).digest('hex');
    }
    const raw = String(screenshotUrl ?? '').trim();
    const match = /^data:image\/(?:png|jpeg|jpg|webp);base64,([A-Za-z0-9+/=]+)$/.exec(raw);
    if (match) {
      return crypto.createHash('sha256').update(Buffer.from(match[1], 'base64')).digest('hex');
    }
  } catch {
    // ignore
  }
  return '';
}

function backfillFraudRegistryFromPayments() {
  let changed = false;
  for (const r of paymentRequests) {
    if (r.status === 'rejected') continue;
    const key = normalizeUtrKey(r.utrNumber);
    if (key.length >= 8 && !fraudRegistry.utrs[key]) {
      fraudRegistry.utrs[key] = {
        firstLeadId: r.leadId,
        customerName: r.customerName,
        requestId: r.id,
        status: r.status,
        recordedAt: r.createdAt || new Date().toISOString(),
      };
      changed = true;
    }
  }
  if (changed) {
    persistJson(FRAUD_REGISTRY_FILE, fraudRegistry);
  }
}

function recordFraudArtifact(params: {
  utr?: string;
  imageHash?: string;
  leadId: string;
  customerName: string;
  requestId: string;
  status: string;
}) {
  let changed = false;
  const now = new Date().toISOString();
  const utrKey = normalizeUtrKey(params.utr);
  if (utrKey.length >= 8) {
    fraudRegistry.utrs[utrKey] = {
      firstLeadId: params.leadId,
      customerName: params.customerName.slice(0, 80),
      requestId: params.requestId,
      status: params.status,
      recordedAt: now,
    };
    // Cap registry at 5000 entries
    const utrKeys = Object.keys(fraudRegistry.utrs);
    if (utrKeys.length > 5000) {
      for (const k of utrKeys.slice(0, utrKeys.length - 5000)) delete fraudRegistry.utrs[k];
    }
    changed = true;
  }
  const hashKey = String(params.imageHash ?? '').trim().toLowerCase();
  if (/^[a-f0-9]{64}$/.test(hashKey)) {
    fraudRegistry.imageHashes[hashKey] = {
      firstLeadId: params.leadId,
      customerName: params.customerName.slice(0, 80),
      requestId: params.requestId,
      status: params.status,
      recordedAt: now,
    };
    const hashKeys = Object.keys(fraudRegistry.imageHashes);
    if (hashKeys.length > 5000) {
      for (const k of hashKeys.slice(0, hashKeys.length - 5000)) delete fraudRegistry.imageHashes[k];
    }
    changed = true;
  }
  if (changed) {
    persistJson(FRAUD_REGISTRY_FILE, fraudRegistry);
  }
}

export interface DuplicateFraudMatch {
  type: 'utr' | 'screenshot';
  matchValue: string;
  entry: FraudLockEntry;
}

export function findDuplicateFraudMatch(params: {
  utr?: string;
  imageHash?: string;
  currentLeadId: string;
}): DuplicateFraudMatch | null {
  const utrKey = normalizeUtrKey(params.utr);
  if (utrKey.length >= 8) {
    // Check live payment requests first (approved or pending)
    const liveReq = paymentRequests.find(
      (r) => r.status !== 'rejected' && normalizeUtrKey(r.utrNumber) === utrKey,
    );
    if (liveReq) {
      return {
        type: 'utr',
        matchValue: utrKey,
        entry: {
          firstLeadId: liveReq.leadId,
          customerName: liveReq.customerName,
          requestId: liveReq.id,
          status: liveReq.status,
          recordedAt: liveReq.createdAt,
        },
      };
    }
    const stored = fraudRegistry.utrs[utrKey];
    if (stored && (stored.status !== 'rejected' || stored.firstLeadId !== params.currentLeadId)) {
      return { type: 'utr', matchValue: utrKey, entry: stored };
    }
  }

  const hashKey = String(params.imageHash ?? '').trim().toLowerCase();
  if (/^[a-f0-9]{64}$/.test(hashKey)) {
    const storedHash = fraudRegistry.imageHashes[hashKey];
    if (
      storedHash &&
      (storedHash.status !== 'rejected' || storedHash.firstLeadId !== params.currentLeadId)
    ) {
      return { type: 'screenshot', matchValue: hashKey.slice(0, 12), entry: storedHash };
    }
  }
  return null;
}

export function getFraudLockStats() {
  return {
    trackedUtrs: Object.keys(fraudRegistry.utrs).length,
    trackedImageHashes: Object.keys(fraudRegistry.imageHashes).length,
  };
}

// ============================================================================
// #5 Daily Sales & Analytics Report (IST)
// ============================================================================

function getOrCreateDailyBucket(dateIst: string = getIstDateKey()): DailyAnalyticsBucket {
  if (!dailyAnalyticsByDate[dateIst]) {
    dailyAnalyticsByDate[dateIst] = {
      dateIst,
      newCustomers: 0,
      totalMessages: 0,
      proofRequestsCount: 0,
      proofGames: {},
      approvedPayments: 0,
      rejectedPayments: 0,
      pendingSubmitted: 0,
      revenueInr: 0,
      duplicateFraudBlocked: 0,
      failedPaymentsForwarded: 0,
      proofFollowUpsSent: 0,
    };
  }
  return dailyAnalyticsByDate[dateIst];
}

function pruneAnalyticsBuckets() {
  const keys = Object.keys(dailyAnalyticsByDate).sort();
  if (keys.length > 35) {
    for (const k of keys.slice(0, keys.length - 35)) delete dailyAnalyticsByDate[k];
  }
}

export function recordAnalyticsEvent(
  event:
    | 'new_customer'
    | 'message'
    | 'proof_delivered'
    | 'proof_followup_sent'
    | 'payment_submitted'
    | 'payment_approved'
    | 'payment_rejected'
    | 'fraud_blocked'
    | 'failed_forwarded',
  opts?: { gameName?: string; amountInr?: number | null },
) {
  const bucket = getOrCreateDailyBucket();
  if (event === 'new_customer') bucket.newCustomers += 1;
  else if (event === 'message') bucket.totalMessages += 1;
  else if (event === 'proof_delivered') {
    bucket.proofRequestsCount += 1;
    const g = String(opts?.gameName ?? '').trim().slice(0, 60);
    if (g) bucket.proofGames[g] = (bucket.proofGames[g] ?? 0) + 1;
  } else if (event === 'proof_followup_sent') bucket.proofFollowUpsSent += 1;
  else if (event === 'payment_submitted') bucket.pendingSubmitted += 1;
  else if (event === 'payment_approved') {
    bucket.approvedPayments += 1;
    if (typeof opts?.amountInr === 'number' && Number.isFinite(opts.amountInr) && opts.amountInr > 0) {
      bucket.revenueInr += Math.round(opts.amountInr);
    }
  } else if (event === 'payment_rejected') bucket.rejectedPayments += 1;
  else if (event === 'fraud_blocked') bucket.duplicateFraudBlocked += 1;
  else if (event === 'failed_forwarded') bucket.failedPaymentsForwarded += 1;
  pruneAnalyticsBuckets();
  persistJson(ANALYTICS_FILE, {
    buckets: dailyAnalyticsByDate,
    lastDailyReportSentDate,
  });
}

function getSortedTopGames(gamesMap: Record<string, number>, limit = 5) {
  return Object.entries(gamesMap)
    .sort((a, b) => b[1] - a[1])
    .slice(0, limit)
    .map(([gameName, count]) => ({ gameName, count }));
}

export function getDailyAnalyticsSummary() {
  const todayIst = getIstDateKey();
  const today = { ...getOrCreateDailyBucket(todayIst) };
  const keys = Object.keys(dailyAnalyticsByDate).sort().slice(-7);
  const last7Days = keys.map((k) => dailyAnalyticsByDate[k]);
  const games7d: Record<string, number> = {};
  let revenue7d = 0;
  let approved7d = 0;
  let fraud7d = 0;
  for (const b of last7Days) {
    revenue7d += b.revenueInr || 0;
    approved7d += b.approvedPayments || 0;
    fraud7d += b.duplicateFraudBlocked || 0;
    for (const [g, cnt] of Object.entries(b.proofGames || {})) {
      games7d[g] = (games7d[g] ?? 0) + cnt;
    }
  }
  return {
    today,
    last7Days,
    totals7d: {
      revenueInr: revenue7d,
      approvedPayments: approved7d,
      duplicateFraudBlocked: fraud7d,
    },
    topGamesToday: getSortedTopGames(today.proofGames || {}, 5),
    topGames7d: getSortedTopGames(games7d, 5),
    pendingPaymentsCount: paymentRequests.filter((r) => r.status === 'pending').length,
    totalCustomersCount: activeLeads.length,
    permanentlyBannedCount: activeLeads.filter((l) => Boolean(l.isBlocked)).length,
    activeOffersCount: offerCodes.filter((o) => isOfferCurrentlyValid(o)).length,
    pendingProofFollowUpsCount: Object.values(pendingProofFollowUps).filter(
      (f) => !f.sent && !f.cancelled,
    ).length,
    fraudLock: getFraudLockStats(),
    lastDailyReportSentDate,
  };
}

export function formatDailyReportTelegramText(bucket: DailyAnalyticsBucket): string {
  const topGames = getSortedTopGames(bucket.proofGames || {}, 5);
  const topGamesText = topGames.length
    ? topGames.map((g, idx) => `  ${idx + 1}. ${g.gameName} — ${g.count} baar`).join('\n')
    : '  Aaj koi proof request nahi aayi';
  const pendingNow = paymentRequests.filter((r) => r.status === 'pending').length;
  return [
    `DAILY SALES & BOT REPORT (${bucket.dateIst} IST)`,
    `────────────────────────`,
    `Naye Customers: ${bucket.newCustomers}`,
    `Total Messages: ${bucket.totalMessages}`,
    `Approved Payments: ${bucket.approvedPayments}`,
    `Rejected Payments: ${bucket.rejectedPayments}`,
    `Pending Abhi: ${pendingNow}`,
    `Total Kamai (Approved): ₹${bucket.revenueInr}`,
    `Duplicate Fraud Blocked: ${bucket.duplicateFraudBlocked}`,
    `Failed Payment Alerts: ${bucket.failedPaymentsForwarded}`,
    `Proof Links Bheje: ${bucket.proofRequestsCount}`,
    `Proof Follow-Ups Sent: ${bucket.proofFollowUpsSent}`,
    `\nTop Proof Games:`,
    topGamesText,
  ].join('\n');
}

export async function sendDailySalesReportToOwner(force = true): Promise<{
  sent: boolean;
  dateIst: string;
  reportText: string;
}> {
  const todayIst = getIstDateKey();
  const bucket = getOrCreateDailyBucket(todayIst);
  const reportText = formatDailyReportTelegramText(bucket);
  const token = process.env.TELEGRAM_BOT_TOKEN?.trim();
  const ownerId = Number(process.env.OWNER_TELEGRAM_CHAT_ID?.trim() || '0');
  if (!token || !ownerId) {
    if (force) {
      throw new Error('TELEGRAM_BOT_TOKEN ya OWNER_TELEGRAM_CHAT_ID configured nahi hai.');
    }
    return { sent: false, dateIst: todayIst, reportText };
  }
  if (!force && lastDailyReportSentDate === todayIst) {
    return { sent: false, dateIst: todayIst, reportText };
  }
  await callTelegramApi(token, 'sendMessage', {
    chat_id: ownerId,
    text: reportText,
  });
  lastDailyReportSentDate = todayIst;
  persistJson(ANALYTICS_FILE, {
    buckets: dailyAnalyticsByDate,
    lastDailyReportSentDate,
  });
  return { sent: true, dateIst: todayIst, reportText };
}

async function maybeSendScheduledDailyReport() {
  if (behaviorRules.dailyReportEnabled === false) return;
  const now = new Date();
  const hourStr = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Kolkata',
    hour: '2-digit',
    hour12: false,
  }).format(now);
  const istHour = Number(hourStr);
  const targetHour =
    typeof behaviorRules.dailyReportHourIst === 'number'
      ? Math.max(0, Math.min(23, Math.trunc(behaviorRules.dailyReportHourIst)))
      : 22;
  const todayIst = getIstDateKey(now);
  if (istHour === targetHour && lastDailyReportSentDate !== todayIst) {
    await sendDailySalesReportToOwner(false).catch(() => {});
  }
}

// ============================================================================
// #8 Offer / Discount Codes Manager
// ============================================================================

function sanitizeOfferCodes(raw: unknown): OfferCode[] {
  if (!Array.isArray(raw)) return [];
  const out: OfferCode[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Partial<OfferCode>;
    const code = String(obj.code ?? '')
      .trim()
      .toUpperCase()
      .replace(/[^A-Z0-9_-]/g, '')
      .slice(0, 24);
    const discountInr = Math.round(Number(obj.discountInr ?? 0));
    if (!code || code.length < 3 || seen.has(code)) continue;
    if (!Number.isFinite(discountInr) || discountInr <= 0 || discountInr > 400) continue;
    seen.add(code);
    const maxUses = Math.max(0, Math.min(10000, Math.round(Number(obj.maxUses ?? 0) || 0)));
    const usedCount = Math.max(0, Math.round(Number(obj.usedCount ?? 0) || 0));
    const expiresAt = String(obj.expiresAt ?? '').trim().slice(0, 20);
    out.push({
      id: String(obj.id || `offer_${Date.now()}_${out.length}`).slice(0, 64),
      code,
      discountInr,
      maxUses,
      usedCount,
      expiresAt,
      active: obj.active !== false,
      note: String(obj.note ?? '').trim().slice(0, 120),
      createdAt: String(obj.createdAt || new Date().toISOString()),
    });
    if (out.length >= 100) break;
  }
  return out;
}

function isOfferCurrentlyValid(offer: OfferCode): boolean {
  if (!offer.active) return false;
  if (offer.maxUses > 0 && offer.usedCount >= offer.maxUses) return false;
  if (offer.expiresAt) {
    const todayIst = getIstDateKey();
    if (/^\d{4}-\d{2}-\d{2}$/.test(offer.expiresAt) && offer.expiresAt < todayIst) {
      return false;
    }
  }
  return true;
}

export function getOfferCodes(): OfferCode[] {
  return offerCodes;
}

export function setOfferCodes(raw: unknown): OfferCode[] {
  offerCodes = sanitizeOfferCodes(raw);
  persistJson(OFFERS_FILE, offerCodes);
  return offerCodes;
}

export function tryApplyOfferCodeFromMessage(
  leadId: string,
  messageText: string,
): { applied: boolean; offer?: OfferCode; replyText?: string } {
  if (!offerCodes.length) return { applied: false };
  const upperMsg = String(messageText ?? '').toUpperCase();
  if (!upperMsg) return { applied: false };
  // Only check explicit tokens (never accidentally trigger on short common words)
  const tokens = new Set(upperMsg.split(/[^A-Z0-9_-]+/).filter((t) => t.length >= 3));
  const matched = offerCodes.find((o) => tokens.has(o.code));
  if (!matched) return { applied: false };
  if (!isOfferCurrentlyValid(matched)) {
    return {
      applied: true,
      replyText: `Bhai ${matched.code} offer code ab expire ho chuka hai ya iski limit full ho gayi hai. Normal plan prices par payment kar sakte ho.`,
    };
  }
  const lead = getLeadById(leadId);
  if (lead) {
    lead.appliedOfferCode = matched.code;
    lead.appliedDiscountInr = matched.discountInr;
    lead.updatedAt = new Date().toISOString();
    persistJson(LEADS_FILE, activeLeads);
  }
  const samplePrices = STRICT_ALLOWED_PAYMENT_AMOUNTS.filter((p) => p > matched.discountInr)
    .map((p) => `₹${p}→₹${p - matched.discountInr}`)
    .join(', ');
  return {
    applied: true,
    offer: matched,
    replyText: `Badhai ho bhai! Offer code ${matched.code} apply ho gaya — ₹${matched.discountInr} discount mil jayega (${samplePrices}). Jab lena ho QR/Pay Now maang lo aur exact discounted amount ka screenshot bhej dena.`,
  };
}

function getAllowedOfferAmountsForLead(leadId: string): number[] {
  const lead = getLeadById(leadId);
  if (!lead?.appliedOfferCode || !lead.appliedDiscountInr) return [];
  const offer = offerCodes.find((o) => o.code === lead.appliedOfferCode);
  if (!offer || !isOfferCurrentlyValid(offer)) return [];
  return STRICT_ALLOWED_PAYMENT_AMOUNTS.map((amt) => amt - offer.discountInr).filter((v) => v > 0);
}

// ============================================================================
// Post-Proof Delivery Auto Follow-Up (1–2 minutes after proof link delivered!)
// ============================================================================

const PROOF_FOLLOWUP_TEMPLATES = [
  (game: string) =>
    `Bhai kya hua? ${game} ka proof dekha ya nahi? Aapne kuch bataya nahi — agar pasand aaya ho to plan batao, ya koi doubt ho to seedha pooch lo.`,
  (game: string) =>
    `Haan bhai, ${game} ka proof mila tha na? Dekh liya kya? Agar lena ho ya koi sawaal ho to message karo, main yahin hu.`,
  (game: string) =>
    `Bhai ${game} ka proof send kiya tha par aapka reply nahi aaya. Check kiya aapne? Batana agar start karna ho to main turant process kara dunga.`,
];

export function scheduleProofFollowUp(params: {
  leadId: string;
  telegramChatId: number | null;
  channel: 'telegram' | 'simulator';
  customerName: string;
  gameName: string;
}) {
  if (behaviorRules.proofFollowUpEnabled === false) return;
  if (behaviorRules.maintenanceMode) return;
  const delayMin =
    typeof behaviorRules.proofFollowUpDelayMinutes === 'number' &&
    Number.isFinite(behaviorRules.proofFollowUpDelayMinutes)
      ? Math.max(1, Math.min(10, behaviorRules.proofFollowUpDelayMinutes))
      : 1.5;
  const now = new Date().toISOString();
  pendingProofFollowUps[params.leadId] = {
    leadId: params.leadId,
    telegramChatId: params.telegramChatId,
    channel: params.channel,
    customerName: params.customerName.slice(0, 80),
    gameName: params.gameName.slice(0, 60),
    proofDeliveredAt: now,
    dueAtMs: Date.now() + Math.round(delayMin * 60_000),
    sent: false,
    cancelled: false,
  };
  const lead = getLeadById(params.leadId);
  if (lead) {
    lead.lastProofGame = params.gameName.slice(0, 60);
    lead.lastProofRequestedAt = now;
    persistJson(LEADS_FILE, activeLeads);
  }
  recordAnalyticsEvent('proof_delivered', { gameName: params.gameName });
  persistJson(PROOF_FOLLOWUPS_FILE, pendingProofFollowUps);
}

export function cancelPendingProofFollowUp(leadId: string) {
  const item = pendingProofFollowUps[leadId];
  if (!item || item.sent || item.cancelled) return;
  item.cancelled = true;
  delete pendingProofFollowUps[leadId];
  persistJson(PROOF_FOLLOWUPS_FILE, pendingProofFollowUps);
}

export async function runPendingProofFollowUps(forceImmediate = false): Promise<{
  sentCount: number;
  leadsReminded: string[];
}> {
  if (behaviorRules.proofFollowUpEnabled === false && !forceImmediate) {
    return { sentCount: 0, leadsReminded: [] };
  }
  if (behaviorRules.maintenanceMode && !forceImmediate) {
    return { sentCount: 0, leadsReminded: [] };
  }

  const token = process.env.TELEGRAM_BOT_TOKEN?.trim();
  const nowMs = Date.now();
  const reminded: string[] = [];
  let changed = false;

  for (const [leadId, job] of Object.entries(pendingProofFollowUps)) {
    if (job.sent || job.cancelled) {
      delete pendingProofFollowUps[leadId];
      changed = true;
      continue;
    }
    if (!forceImmediate && nowMs < job.dueAtMs) continue;

    // Cancel if already approved, pending payment, or blocked/banned
    if (
      isLeadApproved(leadId) ||
      hasPendingPaymentRequest(leadId) ||
      isLeadCurrentlyBlocked(leadId).blocked
    ) {
      delete pendingProofFollowUps[leadId];
      changed = true;
      continue;
    }

    const templateFn =
      PROOF_FOLLOWUP_TEMPLATES[Math.floor(Math.random() * PROOF_FOLLOWUP_TEMPLATES.length)];
    const followUpText = templateFn(job.gameName || 'game');

    const chatId =
      typeof job.telegramChatId === 'number'
        ? job.telegramChatId
        : leadId.startsWith('tg_')
          ? Number(leadId.slice(3)) || null
          : null;

    if (job.channel === 'telegram') {
      if (!token || !chatId) {
        delete pendingProofFollowUps[leadId];
        changed = true;
        continue;
      }
      try {
        await callTelegramApi(token, 'sendMessage', {
          chat_id: chatId,
          text: followUpText,
        });
      } catch (err) {
        console.warn('Proof follow-up send failed:', err instanceof Error ? err.message : String(err));
        delete pendingProofFollowUps[leadId];
        changed = true;
        continue;
      }
    }

    const lead = getLeadById(leadId);
    const nowIso = new Date().toISOString();
    if (lead) {
      lead.transcript = [
        ...lead.transcript,
        {
          id: `prooffu_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
          role: 'bot' as const,
          text: followUpText,
          timestamp: nowIso,
        },
      ].slice(-30);
      lead.lastMessage = `Proof follow-up sent (${job.gameName})`;
      lead.updatedAt = nowIso;
      persistJson(LEADS_FILE, activeLeads);
    }

    delete pendingProofFollowUps[leadId];
    changed = true;
    reminded.push(job.customerName);
    recordAnalyticsEvent('proof_followup_sent');
  }

  if (changed) {
    persistJson(PROOF_FOLLOWUPS_FILE, pendingProofFollowUps);
  }
  return { sentCount: reminded.length, leadsReminded: reminded };
}

loadRuntimeState();
pruneOldCompletedPayments();
backfillFraudRegistryFromPayments();

export function normalizeTelegramHandle(raw?: string): string {
  const cleaned = String(raw ?? '')
    .trim()
    .replace(/^https?:\/\/(?:t\.me|telegram\.me)\//i, '')
    .replace(/^@+/, '')
    .split(/[/?#\s]/)[0]
    .trim();
  if (!/^[A-Za-z0-9_]{3,32}$/.test(cleaned)) return '';
  return `@${cleaned}`;
}

export function getPaymentSupportAdminHandle(cfg: BotConfigPayload = activeConfig): string {
  const support = normalizeTelegramHandle(cfg.profile.paymentSupportAdminHandle);
  if (support) return support;
  const owner = normalizeTelegramHandle(cfg.profile.ownerTelegramHandle);
  return owner || '@owner';
}

export function formatIstDateTime(now: Date = new Date()): string {
  return `${new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  }).format(now)} IST`;
}

export function isPaymentProblemMessage(text: string): boolean {
  const clean = String(text ?? '').trim();
  if (!clean) return false;

  const hasExplicitFailure =
    /\b(fail|failed|failing|failure|declined|decline|error|server\s*down|limit\s*(?:exceed|exceeded|cross|full|over|khatam)|kat\s*(?:gaya|gya|gaye|gye)|cut\s*(?:gaya|gya|gaye|gye)|debited|stuck|atak|atakk|problem|issue|dikkat|not\s*working|work\s*(?:nahi|nhi)|kaam\s*(?:nahi|nhi)|(?:nahi|nhi|na|not|ni)\s*ho\s*(?:raha|rha|rahi|rhi|pa\s*raha|payega)|(?:nahi|nhi)\s*chal\s*(?:raha|rha|rahi|rhi))\b/i.test(
      clean,
    );
  if (!hasExplicitFailure) return false;

  // Exclude pure "I already paid & sent screenshot" messages that don't mention failure
  const looksPaidSuccessOnly =
    /\b(kar\s*diya|ho\s*gaya|bhej\s*diya|sent|done|successful|completed)\b/i.test(clean) &&
    !/\b(fail|failed|declined|error|kat\s*gaya|kat\s*gya|kat\s*gaye|cut\s*gaya|debited|stuck|atak|nahi\s*ho\s*raha|nhi\s*ho\s*rha|nahi\s*mila|nhi\s*mila|server\s*down|limit\s*exceed|problem|issue|dikkat)\b/i.test(
      clean,
    );
  if (looksPaidSuccessOnly) return false;

  const mentionsPaymentContext =
    /\b(pay|payment|paytm|gpay|g\s*pay|google\s*pay|phonepe|phone\s*pe|bhim|upi|scanner|qr|bank|txn|transaction|paisa|paise|amount|money|rupee|rupees|rs|inr|transfer|send)\b|₹/i.test(
      clean,
    );
  return mentionsPaymentContext;
}

export function getEffectiveUpiId(cfg: BotConfigPayload = activeConfig): string {
  const primary = String(cfg.profile.upiId ?? '').trim();
  const backup = String(cfg.profile.backupUpiId ?? '').trim();
  if (cfg.profile.useBackupUpi && backup) {
    return backup;
  }
  return primary || backup;
}

export function getAlternateUpiId(cfg: BotConfigPayload = activeConfig): string {
  const primary = String(cfg.profile.upiId ?? '').trim();
  const backup = String(cfg.profile.backupUpiId ?? '').trim();
  const active = getEffectiveUpiId(cfg);
  if (backup && backup.toLowerCase() !== active.toLowerCase()) return backup;
  if (primary && primary.toLowerCase() !== active.toLowerCase()) return primary;
  return '';
}

export function buildPaymentProblemCustomerReply(
  cfg: BotConfigPayload = activeConfig,
  hasScreenshot = false,
): string {
  const supportHandle = getPaymentSupportAdminHandle(cfg);
  const altUpi = getAlternateUpiId(cfg);
  const backupLine = altUpi
    ? `\n\nAgar abhi turant try karna ho to aap hamare Backup UPI par pay karke screenshot bhej sakte ho:\nBackup UPI ID: ${altUpi}`
    : '';
  if (hasScreenshot) {
    return `Bhai aapka payment fail ho gaya hai (screenshot dekh liya). Tension mat lo — maine aapka screenshot, username aur date-time apne Problem Support Admin (${supportHandle}) ko turant bhej diya hai. Wo abhi aapka payment problem solve kara denge, ya aap seedha unse contact kar sakte ho.${backupLine}`;
  }
  return `Bhai tension mat lo — agar payment fail ho raha hai ya koi UPI/payment problem aa rahi hai, to maine aapka message, username aur date-time apne Problem Support Admin (${supportHandle}) ko turant bhej diya hai. Aap chahein to fail payment ka screenshot bhi yahin bhej do, ya seedha ${supportHandle} se contact karke turant solve kara lo.${backupLine}`;
}

function captureSupportAdminChatIdIfMatched(from: Record<string, unknown>, chatId: number) {
  const targetHandle = normalizeTelegramHandle(activeConfig.profile.paymentSupportAdminHandle);
  if (!targetHandle) return;
  const senderUsername = typeof from.username === 'string' ? `@${from.username.trim()}` : '';
  if (!senderUsername) return;
  if (senderUsername.toLowerCase() !== targetHandle.toLowerCase()) return;
  if (supportAdminMeta.chatId === chatId && supportAdminMeta.username.toLowerCase() === targetHandle.toLowerCase()) {
    return;
  }
  supportAdminMeta = {
    username: targetHandle,
    chatId,
    updatedAt: new Date().toISOString(),
  };
  persistJson(SUPPORT_ADMIN_FILE, supportAdminMeta);
}

function getPaymentSupportTarget(ownerChatId: number | null): {
  chatId: number | null;
  isDirectSupportAdmin: boolean;
  configuredHandle: string;
  hasCustomHandle: boolean;
} {
  const customHandle = normalizeTelegramHandle(activeConfig.profile.paymentSupportAdminHandle);
  if (
    customHandle &&
    supportAdminMeta.chatId &&
    supportAdminMeta.username.toLowerCase() === customHandle.toLowerCase()
  ) {
    return {
      chatId: supportAdminMeta.chatId,
      isDirectSupportAdmin: true,
      configuredHandle: customHandle,
      hasCustomHandle: true,
    };
  }
  const envSupportRaw = process.env.PAYMENT_SUPPORT_CHAT_ID?.trim();
  const envSupportChatId = envSupportRaw && /^-?\d+$/.test(envSupportRaw) ? Number(envSupportRaw) : null;
  if (envSupportChatId) {
    return {
      chatId: envSupportChatId,
      isDirectSupportAdmin: true,
      configuredHandle: customHandle || getPaymentSupportAdminHandle(activeConfig),
      hasCustomHandle: Boolean(customHandle),
    };
  }
  return {
    chatId: ownerChatId,
    isDirectSupportAdmin: false,
    configuredHandle: customHandle || getPaymentSupportAdminHandle(activeConfig),
    hasCustomHandle: Boolean(customHandle),
  };
}

export function getActiveBotConfig(): BotConfigPayload {
  return activeConfig;
}

export function setActiveBotConfig(next: BotConfigPayload): BotConfigPayload {
  const prevSupport = normalizeTelegramHandle(activeConfig.profile.paymentSupportAdminHandle);
  const nextSupport = normalizeTelegramHandle(next.profile.paymentSupportAdminHandle);
  const nextBackupUpi = typeof next.profile.backupUpiId === 'string'
    ? next.profile.backupUpiId.trim()
    : (activeConfig.profile.backupUpiId || '');
  const nextUseBackup = typeof next.profile.useBackupUpi === 'boolean'
    ? next.profile.useBackupUpi
    : Boolean(activeConfig.profile.useBackupUpi);
  activeConfig = {
    ...next,
    profile: {
      ...next.profile,
      paymentSupportAdminHandle: nextSupport,
      backupUpiId: nextBackupUpi,
      useBackupUpi: Boolean(nextUseBackup && nextBackupUpi),
    },
  };
  if (prevSupport.toLowerCase() !== nextSupport.toLowerCase()) {
    supportAdminMeta = {
      username: nextSupport,
      chatId: null,
      updatedAt: new Date().toISOString(),
    };
    persistJson(SUPPORT_ADMIN_FILE, supportAdminMeta);
  }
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

  const nextReportHour =
    typeof patch.dailyReportHourIst === 'number' && Number.isFinite(patch.dailyReportHourIst)
      ? Math.max(0, Math.min(23, Math.trunc(patch.dailyReportHourIst)))
      : (behaviorRules.dailyReportHourIst ?? 22);

  const nextProofDelay =
    typeof patch.proofFollowUpDelayMinutes === 'number' &&
    Number.isFinite(patch.proofFollowUpDelayMinutes)
      ? Math.max(1, Math.min(10, Math.round(patch.proofFollowUpDelayMinutes * 2) / 2))
      : (behaviorRules.proofFollowUpDelayMinutes ?? 1.5);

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
    maintenanceMode:
      typeof patch.maintenanceMode === 'boolean'
        ? patch.maintenanceMode
        : Boolean(behaviorRules.maintenanceMode),
    maintenanceMessage:
      typeof patch.maintenanceMessage === 'string' && patch.maintenanceMessage.trim()
        ? patch.maintenanceMessage.trim().slice(0, 600)
        : (behaviorRules.maintenanceMessage ?? DEFAULT_BEHAVIOR_RULES.maintenanceMessage),
    dailyReportEnabled:
      typeof patch.dailyReportEnabled === 'boolean'
        ? patch.dailyReportEnabled
        : (behaviorRules.dailyReportEnabled ?? true),
    dailyReportHourIst: nextReportHour,
    proofFollowUpEnabled:
      typeof patch.proofFollowUpEnabled === 'boolean'
        ? patch.proofFollowUpEnabled
        : (behaviorRules.proofFollowUpEnabled ?? true),
    proofFollowUpDelayMinutes: nextProofDelay,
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

export function getPermanentBannedLeads(): CustomerLead[] {
  return activeLeads.filter((l) => Boolean(l.isBlocked));
}

export function setLeadBlockedState(
  leadId: string,
  blocked: boolean,
  banNote?: string,
): CustomerLead | null {
  const cleanId = String(leadId ?? '').trim().slice(0, 100);
  if (!cleanId) return null;
  let lead = getLeadById(cleanId);
  if (!lead && blocked && /^tg_\d+$/.test(cleanId)) {
    const cid = Number(cleanId.slice(3)) || null;
    lead = {
      id: cleanId,
      customerName: `Banned User (${cid ?? cleanId})`,
      customerHandle: cid ? `ID:${cid}` : cleanId,
      channel: 'telegram',
      telegramChatId: cid,
      interestedPlan: '',
      status: 'closed',
      lastMessage: banNote ? `Permanent Ban: ${banNote}` : 'Permanently banned by owner',
      messageCount: 0,
      updatedAt: new Date().toISOString(),
      isBlocked: true,
      blockedUntil: null,
      blockReason: 'owner',
      banNote: (banNote ?? '').trim().slice(0, 160) || undefined,
      transcript: [],
    };
    activeLeads = [lead, ...activeLeads].slice(0, 1000);
    cancelPendingProofFollowUp(cleanId);
    persistJson(LEADS_FILE, activeLeads);
    return lead;
  }
  if (!lead) return null;
  lead.isBlocked = blocked;
  lead.blockedUntil = null;
  lead.blockReason = blocked ? 'owner' : null;
  if (blocked) {
    lead.status = 'closed';
    if (typeof banNote === 'string' && banNote.trim()) {
      lead.banNote = banNote.trim().slice(0, 160);
    }
    cancelPendingProofFollowUp(cleanId);
  } else {
    lead.spamWarnings = 0;
    lead.paymentRejections = 0;
    lead.banNote = undefined;
    lead.rejectionResetAt = new Date().toISOString();
    if (lead.status === 'closed') lead.status = 'new';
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
  'gemini-3.5-flash-lite',
  'gemini-helium',
  'gemini-4-hydrogen',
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
        ? Math.min(timeoutMs, 11000)
        : Math.min(timeoutMs, 5500)
      : timeoutMs > 25000
        ? Math.max(timeoutMs, 22000)
        : Math.min(Math.max(timeoutMs, 10000), 14000);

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
  const candidates = new Set<string>(KNOWN_GAME_NAMES);
  for (const link of gameProofLinks) {
    const key = normalizeGameKey(link.gameName);
    if (key && key.length >= 3) candidates.add(key);
  }
  for (const game of candidates) {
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
- UPI ID (Active): ${getEffectiveUpiId(activeConfig)}${getAlternateUpiId(activeConfig) ? ` | Backup UPI: ${getAlternateUpiId(activeConfig)}` : ''}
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
    'backupUpiId',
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
  cachedScannerTelegramFileId = null;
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
  cachedScannerTelegramFileId = null;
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

  const upi = escapeXml(getEffectiveUpiId(activeConfig) || 'yourupi@oksbi');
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
  recordAnalyticsEvent('new_customer');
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
   - When customer pays, remind in 1 short line to send screenshot${behaviorRules.requireUtrWithScreenshot ? ` + ${behaviorRules.utrDigitsRequired}-digit UTR` : ''} — and strictly ONLY Indian payment (₹499, ₹500, ₹899, ya ₹900) made TODAY is accepted (no Nepal/Pakistan/foreign payments and no old screenshots).
   - NEVER share the app link before owner approves payment.

ACTIVE PLANS & RATES (ONLY SHARE THESE):
${activePlans || 'No active plans configured yet.'}

DISCOUNT POLICY:
${safeDiscountPolicy}

UPI ID & PAYMENT NOTE:
UPI: ${getEffectiveUpiId(config)}${getAlternateUpiId(config) ? `\nBackup UPI (sirf agar primary fail ho): ${getAlternateUpiId(config)}` : ''}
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
  if (isApprovedCustomer && /hosting|license|licence|key|process|step|होस्टिंग|लाइसेंस|की/i.test(lower)) {
    return false;
  }
  const explicitPaymentIntent =
    /\b(qr|scanner|scaner|upi|pay|payment|phonepe|gpay|paytm|bhej do|bhejo|de do|dedo|lena hai|kharid|buy|karna hai)\b/i.test(
      lower,
    ) ||
    /(qr|scanner|upi)\s*(do|de|bhej)/i.test(lower) ||
    /(क्यूआर|स्कैनर|यूपीआई|पेमेंट|फोनपे|गूगल\s*पे|पेटीएम|भेजो|दे\s*दो|लेना\s*है|खरीद)/u.test(userMessage);

  if (
    explicitPaymentIntent &&
    (/\b(qr|scanner|scaner|upi|pay|payment)\b/i.test(lower) ||
      /(क्यूआर|स्कैनर|यूपीआई|पेमेंट)/u.test(userMessage))
  ) {
    return true;
  }
  if (!modelWantsScanner) return false;
  if (explicitPaymentIntent && (selectedPlan.length > 0 || /plan|trial|weekly|monthly|lifetime|pass|प्लान/i.test(lower))) {
    return true;
  }
  return false;
}

export function tryResolveInstantCustomerReply(params: {
  leadId: string;
  message: string;
  cfg?: BotConfigPayload;
}): {
  handled: boolean;
  reply?: string;
  sendScanner?: boolean;
  selectedPlan?: string;
  detectedIntent?: LeadStatus;
  kind?: 'greeting' | 'qr' | 'plans';
} {
  const cfg = params.cfg ?? activeConfig;
  const raw = String(params.message ?? '').trim();
  if (!raw) return { handled: false };
  const lower = raw.toLowerCase();
  const approved = isLeadApproved(params.leadId);
  const words = raw.split(/\s+/).filter(Boolean);

  // Never intercept approved customer hosting / license key questions
  if (approved && /hosting|license|licence|key|process|step|होस्टिंग|लाइसेंस|की/i.test(lower)) {
    return { handled: false };
  }
  // Never intercept explicit doubts / proof / scam / game questions
  if (/(proof|प्रूफ|real|fake|scam|trust|game|गेम|aviator|chicken|fishing|ludo|mine|hack|how|kaise|कैसे|refund|fail|error|nahi\s*ho)/i.test(lower)) {
    return { handled: false };
  }

  // 1. INSTANT QR / Scanner / UPI Request (< 0.2s, works even if Gemini is down/429!)
  const isQrAsk =
    /\b(qr|scanner|scaner|upi|barcode|pay\s*now|payment\s*link|pay\s*link|upi\s*id|phonepe|gpay|paytm)\b/i.test(
      lower,
    ) ||
    /(क्यूआर|स्कैनर|यूपीआई|पे\s*लिंक|पेमेंट\s*लिंक|यूपीआई\s*आईडी)/u.test(raw) ||
    /^(pay|payment|पेमेंट)\s*(karna|krna|kar|kr|do|bhejo|bhej|dedo|de\s*do|करना|करो|भेजो|दो|लिंक)?[.!?]*$/iu.test(
      raw,
    );

  if (isQrAsk && words.length <= 12) {
    const activePlans = cfg.plans.filter((p) => p.active);
    const matchedPlan = activePlans.find((p) => {
      const t = p.title.toLowerCase();
      return (
        (t && lower.includes(t)) ||
        (p.priceInr > 0 && new RegExp(`\\b${p.priceInr}\\b`).test(raw))
      );
    });
    const cleanUpi = getEffectiveUpiId(cfg).replace(/\s+/g, '');
    const reply = `UPI ID: ${cleanUpi}\n\nPayment karke screenshot + 12-digit UTR bhej dein.`;
    return {
      handled: true,
      kind: 'qr',
      reply,
      sendScanner: true,
      selectedPlan: matchedPlan?.title || '',
      detectedIntent: approved ? 'approved' : 'ready_to_buy',
    };
  }

  // 2. INSTANT Greeting (< 0.1s, saves Gemini quota on every "Hi" / "/start"!)
  const isGreeting =
    words.length <= 3 &&
    /^(\/start|hi+|hlo+|helo+|hello+|hey+|namaste|namaskar|ram\s*ram|bhai|bro|sir|boss|haan|ha|yo|हेलो|हाय|नमस्ते|भाई)[!.,\s]*$/iu.test(
      raw,
    );
  if (isGreeting) {
    const welcome =
      (cfg.profile.welcomeMessage || '').trim() ||
      'Haan bhai batao, kya help chahiye? Plans dekhne hain, proof chahiye ya payment QR?';
    return {
      handled: true,
      kind: 'greeting',
      reply: welcome,
      sendScanner: false,
      selectedPlan: '',
      detectedIntent: approved ? 'approved' : 'new',
    };
  }

  // 3. INSTANT Price / Plans List (< 0.1s, always exact live rates!)
  const isPriceAsk =
    words.length <= 8 &&
    (/\b(price|prices|plan|plans|rate|rates|fees|fee|cost|charge|charges|kitna|kitne)\b/i.test(lower) ||
      /(प्राइस|प्लान|रेट|कीमत|फीस|कितने\s*का|कितना)/u.test(raw));
  if (isPriceAsk) {
    const activePlans = cfg.plans.filter((p) => p.active);
    if (activePlans.length > 0) {
      const lines = activePlans.map(
        (p) => `• ${p.title} (${p.duration}) — ${formatInr(p.priceInr)}`,
      );
      const reply = [
        'Bhai ye rahe humare active plans:',
        ...lines,
        '',
        'Kaun sa plan lena hai? Bas bolo "QR do" ya plan ka naam likho, main turant payment scanner bhej dunga!',
      ].join('\n');
      return {
        handled: true,
        kind: 'plans',
        reply,
        sendScanner: false,
        selectedPlan: '',
        detectedIntent: approved ? 'approved' : 'doubt_resolved',
      };
    }
  }

  return { handled: false };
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

export const STRICT_ALLOWED_PAYMENT_AMOUNTS = [499, 500, 899, 900] as const;
const STRICT_ALLOWED_AMOUNT_SET = new Set<number>(STRICT_ALLOWED_PAYMENT_AMOUNTS);

const FOREIGN_PAYMENT_PATTERN =
  /\b(esewa|e-sewa|khalti|ime\s*pay|connect\s*ips|prabhu\s*pay|fonepay|hamro\s*pay|cellpay|my\s*pay|npr|nrs|nepali|nepal|jazz\s*cash|easy\s*paisa|sada\s*pay|naya\s*pay|raast|upaisa|zindigi|konnect|hbl|meezan|ubl|mcb|allied\s*bank|pkr|pakistani|pakistan|bkash|nagad|rocket|upay|bdt|taka|bangladesh|usd|eur|gbp|aed|sar|cad|aud|sgd|usdt|binance|crypto|paypal|wise|payoneer)\b|रु|रू|[$€£]/i;

const MONTH_NAME_MAP: Record<string, number> = {
  jan: 1,
  january: 1,
  feb: 2,
  february: 2,
  mar: 3,
  march: 3,
  apr: 4,
  april: 4,
  may: 5,
  jun: 6,
  june: 6,
  jul: 7,
  july: 7,
  aug: 8,
  august: 8,
  sep: 9,
  sept: 9,
  september: 9,
  oct: 10,
  october: 10,
  nov: 11,
  november: 11,
  dec: 12,
  december: 12,
};

export function getTodayIstInfo(now: Date = new Date()): {
  isoDate: string;
  displayDate: string;
} {
  const isoDate = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
  const displayDate = new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  }).format(now);
  return { isoDate, displayDate };
}

function isValidIsoCalendarDate(iso: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!m) return false;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  if (year < 2000 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) return false;
  const dt = new Date(Date.UTC(year, month - 1, day));
  return (
    dt.getUTCFullYear() === year &&
    dt.getUTCMonth() === month - 1 &&
    dt.getUTCDate() === day
  );
}

function toIsoDate(year: number, month: number, day: number): string | null {
  const fullYear = year < 100 ? 2000 + year : year;
  const iso = `${String(fullYear).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  return isValidIsoCalendarDate(iso) ? iso : null;
}

function parseCalendarDateFromText(text: string): string | null {
  const clean = text.trim();
  if (!clean) return null;

  // 1. ISO format: YYYY-MM-DD or YYYY/MM/DD
  const isoMatch = /\b(20\d{2})[-/.](\d{1,2})[-/.](\d{1,2})\b/.exec(clean);
  if (isoMatch) {
    return toIsoDate(Number(isoMatch[1]), Number(isoMatch[2]), Number(isoMatch[3]));
  }

  // 2. Day Month Year: "25 Dec 2026", "25 December, 2026", "05 Dec 26"
  const dmyWord =
    /\b(\d{1,2})(?:st|nd|rd|th)?[\s,/-]+(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)[\s,/-]+(\d{2,4})\b/i.exec(
      clean,
    );
  if (dmyWord) {
    const mon = MONTH_NAME_MAP[dmyWord[2].toLowerCase()];
    if (mon) return toIsoDate(Number(dmyWord[3]), mon, Number(dmyWord[1]));
  }

  // 3. Month Day Year: "Dec 25, 2026"
  const mdyWord =
    /\b(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)[\s,/-]+(\d{1,2})(?:st|nd|rd|th)?[\s,/-]+(\d{2,4})\b/i.exec(
      clean,
    );
  if (mdyWord) {
    const mon = MONTH_NAME_MAP[mdyWord[1].toLowerCase()];
    if (mon) return toIsoDate(Number(mdyWord[3]), mon, Number(mdyWord[2]));
  }

  // 4. Numeric Indian format: DD/MM/YYYY, DD-MM-YYYY, DD.MM.YY
  const dmyNum = /\b(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})\b/.exec(clean);
  if (dmyNum) {
    return toIsoDate(Number(dmyNum[3]), Number(dmyNum[2]), Number(dmyNum[1]));
  }

  return null;
}

function parseAmountFromText(amountText: string): number | null {
  const clean = amountText.replace(/,/g, '').trim();
  if (!clean) return null;
  // Extract numeric token (keep decimal part so 499.50 does NOT become 499)
  const matches = clean.match(/(?<!\d)\d+(?:\.\d{1,2})?(?!\d)/g);
  if (!matches || matches.length !== 1) return null;
  const val = Number(matches[0]);
  return Number.isFinite(val) && val > 0 ? val : null;
}

export interface PaymentStrictValidationInput {
  isPaymentScreenshot: boolean;
  isPaymentFailed?: boolean;
  failureReason?: string;
  isIndianPayment?: boolean;
  currencyCode?: string;
  amountNumber?: number | null;
  amountText?: string;
  paymentDateIso?: string;
  paymentDateTime?: string;
  paymentApp?: string;
  verificationNote?: string;
  foreignPaymentReason?: string;
  supportAdminHandle?: string;
  extraAllowedAmounts?: number[];
}

export interface PaymentStrictValidationResult {
  valid: boolean;
  rejectionCode:
    | null
    | 'payment_failed'
    | 'not_payment'
    | 'foreign_payment'
    | 'invalid_amount'
    | 'date_missing'
    | 'date_old';
  detectedAmountNumber: number | null;
  detectedDateIso: string | null;
  reason: string;
  replyText: string;
  logLabel: string;
}

export function evaluateStrictPaymentReceipt(
  input: PaymentStrictValidationInput,
  now: Date = new Date(),
): PaymentStrictValidationResult {
  const today = getTodayIstInfo(now);

  // 0. Check failed / declined / error payment screenshot FIRST so it routes straight to Problem Support Admin
  if (input.isPaymentFailed) {
    const supportHandle =
      normalizeTelegramHandle(input.supportAdminHandle) || getPaymentSupportAdminHandle();
    const failReason = String(input.failureReason || input.verificationNote || 'Payment failed / declined').trim();
    return {
      valid: false,
      rejectionCode: 'payment_failed',
      detectedAmountNumber:
        typeof input.amountNumber === 'number' && Number.isFinite(input.amountNumber) && input.amountNumber > 0
          ? input.amountNumber
          : null,
      detectedDateIso: null,
      reason: failReason,
      replyText: `Bhai aapka payment fail ho gaya hai (screenshot dekh liya). Tension mat lo — maine aapka screenshot, username aur date-time apne Problem Support Admin (${supportHandle}) ko turant bhej diya hai. Wo abhi aapka payment problem solve kara denge, ya aap seedha unse contact kar sakte ho.`,
      logLabel: `Payment failed screenshot forwarded to ${supportHandle} (${failReason})`,
    };
  }

  if (!input.isPaymentScreenshot) {
    return {
      valid: false,
      rejectionCode: 'not_payment',
      detectedAmountNumber: null,
      detectedDateIso: null,
      reason: input.verificationNote || 'Not a payment screenshot',
      replyText:
        'Bhai ye wrong screenshot hai, hum isko approve nahi karenge — aapne abhi payment nahi kiya hai. Kripya payment karke asli payment screenshot (PhonePe / GPay / Paytm / UPI receipt) bhejein, tabhi aapki request aage approve ke liye jayegi.',
      logLabel: `Non-payment screenshot blocked (${input.verificationNote || 'invalid image'})`,
    };
  }

  // 1. Strict Indian payment & INR check (block Nepal, Pakistan, and all other foreign payments)
  const normalizedCurrency = String(input.currencyCode ?? '')
    .trim()
    .toUpperCase()
    .replace(/^(₹|RS\.?|RUPEES?|INDIAN\s*RUPEE)$/, 'INR');
  const combinedCountryText = [
    input.paymentApp ?? '',
    input.currencyCode ?? '',
    input.amountText ?? '',
    input.verificationNote ?? '',
    input.foreignPaymentReason ?? '',
  ].join(' ');

  const hitForeignKeyword = FOREIGN_PAYMENT_PATTERN.test(combinedCountryText);
  const badCurrency = normalizedCurrency !== '' && normalizedCurrency !== 'INR';
  if (input.isIndianPayment !== true || badCurrency || hitForeignKeyword) {
    const detail =
      input.foreignPaymentReason?.trim() ||
      (badCurrency ? `Currency ${normalizedCurrency}` : '') ||
      (hitForeignKeyword ? `Non-Indian app/currency (${input.paymentApp || 'Foreign'})` : '') ||
      'Unverified non-Indian payment';
    return {
      valid: false,
      rejectionCode: 'foreign_payment',
      detectedAmountNumber: null,
      detectedDateIso: null,
      reason: detail,
      replyText:
        'Bhai ye wrong payment screenshot hai — hum sirf Indian payment (INR ₹ / UPI: PhonePe, GPay, Paytm, BHIM) hi accept karte hain. Nepal (eSewa/Khalti/NPR), Pakistan (JazzCash/Easypaisa/PKR) ya kisi aur country ka payment accept nahi hota.',
      logLabel: `Foreign/non-Indian payment blocked (${detail})`,
    };
  }

  // 2. Strict exact allowed amount check (ONLY ₹499, ₹500, ₹899, ₹900)
  const numericFromAi =
    typeof input.amountNumber === 'number' && Number.isFinite(input.amountNumber) && input.amountNumber > 0
      ? input.amountNumber
      : null;
  const numericFromText = parseAmountFromText(String(input.amountText ?? ''));
  const resolvedAmount =
    numericFromAi !== null && numericFromText !== null
      ? Math.abs(numericFromAi - numericFromText) < 0.001
        ? numericFromAi
        : null
      : (numericFromAi ?? numericFromText);

  if (
    resolvedAmount === null ||
    (!STRICT_ALLOWED_AMOUNT_SET.has(resolvedAmount) &&
      !(input.extraAllowedAmounts ?? []).includes(resolvedAmount))
  ) {
    const shownAmount = String(input.amountText ?? '').trim() || (numericFromAi !== null ? `₹${numericFromAi}` : '');
    const amountSuffix = shownAmount ? ` (${shownAmount})` : '';
    return {
      valid: false,
      rejectionCode: 'invalid_amount',
      detectedAmountNumber: resolvedAmount,
      detectedDateIso: null,
      reason: `Disallowed amount${amountSuffix}. Allowed: ₹499, ₹500, ₹899, ₹900`,
      replyText: `Bhai aapka ye payment screenshot galat hai — ye dusre amount ka hai${amountSuffix}. Aap exact amount (sirf ₹499, ₹500, ₹899 ya ₹900) ka sahi payment screenshot do, tabhi aapki request aage approve ke liye jayegi.`,
      logLabel: `Wrong amount screenshot blocked${amountSuffix}`,
    };
  }

  // 3. Strict TODAY's date check in IST (Asia/Kolkata) — reject old, future, or unverified dates
  const rawIso = String(input.paymentDateIso ?? '').trim();
  const aiIso = isValidIsoCalendarDate(rawIso) ? rawIso : null;
  const textIso = parseCalendarDateFromText(String(input.paymentDateTime ?? ''));

  // Reject if AI date and visible text date conflict
  if (aiIso && textIso && aiIso !== textIso) {
    return {
      valid: false,
      rejectionCode: 'date_missing',
      detectedAmountNumber: resolvedAmount,
      detectedDateIso: null,
      reason: `Conflicting receipt dates (${aiIso} vs ${textIso})`,
      replyText: `Bhai is screenshot me payment ki date aur time sahi se confirm nahi ho rahi hai. Hum sirf aaj ki date (${today.displayDate}) ka fresh payment hi accept karte hain — kripya poora uncropped screenshot bhejein.`,
      logLabel: `Unverified/conflicting receipt date blocked (${aiIso} vs ${textIso})`,
    };
  }

  const detectedDateIso = aiIso ?? textIso;
  if (!detectedDateIso) {
    return {
      valid: false,
      rejectionCode: 'date_missing',
      detectedAmountNumber: resolvedAmount,
      detectedDateIso: null,
      reason: 'Payment date/time missing or cropped',
      replyText: `Bhai is screenshot me payment ki date aur time saaf nahi dikh raha hai. Hum sirf aaj ki date (${today.displayDate}) ka fresh payment hi accept karte hain — kripya poora uncropped screenshot bhejein jisme amount, Indian UPI details aur aaj ki date-time saaf dikhe.`,
      logLabel: `Missing payment date blocked (today is ${today.isoDate})`,
    };
  }

  if (detectedDateIso !== today.isoDate) {
    const shownDate = String(input.paymentDateTime ?? '').trim() || detectedDateIso;
    return {
      valid: false,
      rejectionCode: 'date_old',
      detectedAmountNumber: resolvedAmount,
      detectedDateIso,
      reason: `Receipt date ${detectedDateIso} does not match today IST ${today.isoDate}`,
      replyText: `Bhai ye wrong payment screenshot hai — ye purane date (${shownDate}) ka payment hai. Hum sirf aaj ki date (${today.displayDate}) ka fresh payment hi accept karte hain. Kripya aaj ka naya payment screenshot bhejein.`,
      logLabel: `Old/wrong-date payment blocked (${detectedDateIso} != ${today.isoDate})`,
    };
  }

  return {
    valid: true,
    rejectionCode: null,
    detectedAmountNumber: resolvedAmount,
    detectedDateIso,
    reason: `Indian INR · ₹${resolvedAmount} · Today (${today.displayDate}) verified`,
    replyText: '',
    logLabel: '',
  };
}

export async function inspectPaymentScreenshotWithAI(params: {
  screenshotUrl: string;
  imageBuffer?: Buffer;
  imageMimeType?: string;
}): Promise<{
  isPaymentScreenshot: boolean;
  isPaymentFailed: boolean;
  failureReason: string;
  isIndianPayment: boolean;
  currencyCode: string;
  amountNumber: number | null;
  paymentDateIso: string;
  verificationChecked: boolean;
  verificationNote: string;
  foreignPaymentReason: string;
  utrNumber: string;
  aiDetectedAmount: string;
  aiPaymentDateTime: string;
  aiPaymentApp: string;
}> {
  const uncheckedResult = {
    isPaymentScreenshot: true,
    isPaymentFailed: false,
    failureReason: '',
    isIndianPayment: true,
    currencyCode: '',
    amountNumber: null,
    paymentDateIso: '',
    verificationChecked: false,
    verificationNote: 'AI check unavailable',
    foreignPaymentReason: '',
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

  const todayIst = getTodayIstInfo();

  try {
    const resp = await createInteractionWithFailover(
      {
        input: [
          { type: 'image', data: base64Data, mime_type: mimeType },
          {
            type: 'text',
            text: `You are a VERY STRICT payment verification inspector for an Indian UPI business.
Today's date in India Standard Time (IST / Asia/Kolkata) is: ${todayIst.displayDate} (ISO: ${todayIst.isoDate}).

Check ALL of the following carefully:
A) isPaymentScreenshot: TRUE ONLY if the image genuinely shows real completed/sent/processing payment receipt details (visible paid/transferred amount AND payment status such as Paid/Successful/Completed/Sent/Processing OR a visible UPI Ref/UTR/Transaction ID on a real payment app receipt screen).
Mark isPaymentScreenshot = FALSE for:
- Selfies, personal photos, memes, wallpapers, game screenshots, Telegram/WhatsApp chat screenshots
- Blank/black/blurry unreadable images, stickers, unrelated documents
- Unpaid QR codes / scanner images, app home screens, bank balance checks, payment-failed / cancelled / declined screens
- Edited/tampered receipts with obvious font/overlay mismatches.

A2) isPaymentFailed & failureReason:
- Set isPaymentFailed = TRUE (and keep isPaymentScreenshot = FALSE) ONLY if this screenshot clearly shows a **FAILED / DECLINED / CANCELLED / ERROR / STUCK / SERVER DOWN / LIMIT EXCEEDED** payment attempt screen (e.g. "Payment failed", "Transaction declined", "Could not complete", "Bank server down", "UPI limit exceeded", "Something went wrong", "Amount debited but failed", "Technical issue"). Put the short error text in failureReason.
- For selfies, chats, memes, QR codes, blank images, or successful payments, set isPaymentFailed = FALSE and failureReason = "".

B) isIndianPayment & currencyCode:
- Set isIndianPayment = TRUE ONLY if the receipt is clearly an **INDIAN** payment in **INR (₹ / Indian Rupee)** via an Indian app/rail (PhonePe, Google Pay / GPay, Paytm, BHIM, Amazon Pay, CRED, Navi, FamPay, Super.money, Indian banks / UPI / IMPS / NEFT / UTR).
- Set isIndianPayment = FALSE for ANY **Nepal** payment (eSewa, Khalti, IME Pay, ConnectIPS, Prabhu Pay, Fonepay, NPR, रु, रू, Nepal bank), ANY **Pakistan** payment (JazzCash, Easypaisa, SadaPay, NayaPay, Raast, HBL/Meezan/UBL/MCB, PKR, Pakistan bank), Bangladesh (bKash, Nagad, BDT), or ANY other non-Indian currency/country (USD, EUR, GBP, AED, USDT, PayPal, etc.) or if country/currency cannot be confirmed as Indian INR.
- Note: "Rs." alone is used in Nepal, Pakistan AND India — carefully inspect app UI, UPI/UTR details, logos, phone code, and bank names. Do NOT assume "Rs." is Indian unless clearly an Indian UPI/bank app.

C) Exact paid amount:
- Read the exact paid amount as BOTH amountNumber (exact numeric value, e.g. 499, 500, 899, 900, 1499, 499.5, or 0 if unreadable) AND amountText (e.g. "₹499", "NPR 500", "PKR 899", "₹1,000"). Do NOT round decimals!

D) Exact receipt calendar date:
- Read the EXACT full date and time printed ON the payment receipt into paymentDateTime (e.g. "26 Dec 2026, 10:42 AM").
- Convert the receipt date into paymentDateIso in YYYY-MM-DD format ONLY if the full calendar date (day, month, AND year) is clearly visible on the receipt.
- CRITICAL: If the date is cropped, blurry, missing, missing the year, or only says "Today" / "Yesterday" without a real calendar date, return EMPTY STRING "" for paymentDateIso (do NOT guess or substitute today's date!).

Return JSON with:
1. isPaymentScreenshot: boolean
2. isPaymentFailed: boolean
3. failureReason: string (short reason if payment failed screen, else "")
4. isIndianPayment: boolean
5. currencyCode: string ("INR", "NPR", "PKR", "BDT", "USD", or "UNKNOWN")
6. foreignPaymentReason: string (short reason if non-Indian, else "")
7. amountNumber: number (exact numeric paid amount, 0 if unreadable)
8. amountText: string (exact displayed paid amount with symbol/currency)
9. paymentDateIso: string (exact YYYY-MM-DD shown on receipt, or "" if missing/unclear/no year)
10. paymentDateTime: string (exact date and time text shown on receipt, or "")
11. paymentApp: string (exact app name like "PhonePe", "Google Pay", "Paytm", "BHIM", "eSewa", "Khalti", "JazzCash", "Easypaisa", etc.)
12. utrNumber: string (exact ${behaviorRules.utrDigitsRequired}-digit UTR / UPI Ref No. / Reference ID / Transaction ID, digits only, or "")
13. verificationNote: string (short factual summary).`,
          },
        ],
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'object',
            properties: {
              isPaymentScreenshot: { type: 'boolean' },
              isPaymentFailed: { type: 'boolean' },
              failureReason: { type: 'string' },
              isIndianPayment: { type: 'boolean' },
              currencyCode: { type: 'string' },
              foreignPaymentReason: { type: 'string' },
              amountNumber: { type: 'number' },
              amountText: { type: 'string' },
              paymentDateIso: { type: 'string' },
              paymentDateTime: { type: 'string' },
              paymentApp: { type: 'string' },
              utrNumber: { type: 'string' },
              verificationNote: { type: 'string' },
            },
            required: [
              'isPaymentScreenshot',
              'isPaymentFailed',
              'failureReason',
              'isIndianPayment',
              'currencyCode',
              'foreignPaymentReason',
              'amountNumber',
              'amountText',
              'paymentDateIso',
              'paymentDateTime',
              'paymentApp',
              'utrNumber',
              'verificationNote',
            ],
          },
        },
      },
      15000,
      'Payment screenshot verify + OCR',
    );

    const parsed = JSON.parse((resp.output_text ?? '{}').trim()) as {
      isPaymentScreenshot?: boolean;
      isPaymentFailed?: boolean;
      failureReason?: string;
      isIndianPayment?: boolean;
      currencyCode?: string;
      foreignPaymentReason?: string;
      amountNumber?: number;
      amountText?: string;
      paymentDateIso?: string;
      paymentDateTime?: string;
      paymentApp?: string;
      utrNumber?: string;
      verificationNote?: string;
    };
    const isFailed = parsed.isPaymentFailed === true;
    const isPayment = !isFailed && parsed.isPaymentScreenshot === true;
    const isIndian = isPayment && parsed.isIndianPayment === true;
    const parsedNum =
      typeof parsed.amountNumber === 'number' && Number.isFinite(parsed.amountNumber) && parsed.amountNumber > 0
        ? parsed.amountNumber
        : null;
    const extractedUtr = isPayment
      ? extractUtrNumber(String(parsed.utrNumber ?? ''), behaviorRules.utrDigitsRequired) || ''
      : '';
    return {
      isPaymentScreenshot: isPayment,
      isPaymentFailed: isFailed,
      failureReason: isFailed ? String(parsed.failureReason ?? '').trim().slice(0, 140) : '',
      isIndianPayment: isIndian,
      currencyCode: String(parsed.currencyCode ?? '').trim().toUpperCase().slice(0, 12),
      amountNumber: isPayment || isFailed ? parsedNum : null,
      paymentDateIso: isPayment ? String(parsed.paymentDateIso ?? '').trim().slice(0, 16) : '',
      verificationChecked: true,
      verificationNote: String(parsed.verificationNote ?? '').trim().slice(0, 140),
      foreignPaymentReason: String(parsed.foreignPaymentReason ?? '').trim().slice(0, 100),
      utrNumber: extractedUtr,
      aiDetectedAmount: isPayment || isFailed ? String(parsed.amountText ?? '').trim().slice(0, 40) : '',
      aiPaymentDateTime: isPayment || isFailed ? String(parsed.paymentDateTime ?? '').trim().slice(0, 80) : '',
      aiPaymentApp: isPayment || isFailed ? String(parsed.paymentApp ?? '').trim().slice(0, 40) : '',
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
  imageHash?: string;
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

  paymentRequests = [reqObj, ...paymentRequests].slice(0, 1000);
  persistJson(PAYMENTS_FILE, paymentRequests);
  cancelPendingProofFollowUp(params.leadId);
  recordAnalyticsEvent('payment_submitted');
  recordFraudArtifact({
    utr: utrClean,
    imageHash: params.imageHash,
    leadId: params.leadId,
    customerName: params.customerName,
    requestId: reqObj.id,
    status: 'pending',
  });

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
    | 'blocked_fraud'
    | 'blocked_rejected'
    | 'invalid_screenshot'
    | 'awaiting_utr'
    | 'submitted';
  request?: PaymentApprovalRequest;
  fraudAlert?: {
    type: 'utr' | 'screenshot';
    matchValue: string;
    originalCustomer: string;
    originalLeadId: string;
    originalDate: string;
    originalStatus: string;
  };
  supportAlert?: {
    reason: string;
    detectedAmount?: string;
    paymentApp?: string;
    receiptDateTime?: string;
  };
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

  // 1b. #1 Duplicate Screenshot Hash Fraud Lock (checked BEFORE calling Gemini AI — saves quota too!)
  const imageHash = computeImageSha256(params.imageBuffer, params.screenshotUrl);
  const hashFraud = findDuplicateFraudMatch({ imageHash, currentLeadId: params.leadId });
  if (hashFraud) {
    recordAnalyticsEvent('fraud_blocked');
    const customerTurn: ChatTurn = {
      id: `cust_frd_${Date.now()}`,
      role: 'customer',
      text: params.customerNote || 'Duplicate screenshot bheja.',
      timestamp: now,
      imageUrl: params.screenshotUrl,
      imageCaption: 'Duplicate Screenshot Blocked (Fraud Lock)',
      attachmentType: 'payment_screenshot',
    };
    const botAckTurn: ChatTurn = {
      id: `bot_frd_${Date.now() + 1}`,
      role: 'bot',
      text: 'Bhai ye screenshot pehle hi use ho chuka hai (Duplicate Fraud Lock). Ek payment screenshot sirf ek hi baar accept hota hai — kripya naya asli payment screenshot bhejein, warna account permanently ban ho jayega.',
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
      lastMessage: `Fraud lock: Duplicate screenshot reused (orig: ${hashFraud.entry.customerName})`,
    });
    return {
      status: 'blocked_fraud',
      fraudAlert: {
        type: 'screenshot',
        matchValue: hashFraud.matchValue,
        originalCustomer: hashFraud.entry.customerName,
        originalLeadId: hashFraud.entry.firstLeadId,
        originalDate: hashFraud.entry.recordedAt,
        originalStatus: hashFraud.entry.status,
      },
      customerTurn,
      botAckTurn,
      lead,
    };
  }

  // 2. Always verify with AI Vision that the image is ACTUALLY a payment screenshot (+ extract UTR/Date/Amount)
  const captionUtr = extractUtrNumber(params.customerNote || '', digits);
  const aiMeta = await inspectPaymentScreenshotWithAI({
    screenshotUrl: params.screenshotUrl,
    imageBuffer: params.imageBuffer,
    imageMimeType: params.imageMimeType,
  });

  // 2b. STRICTLY REJECT non-payment, failed-payment (escalated to Problem Support Admin!), non-Indian, wrong-amount, or old/missing-date screenshots!
  let strictCheckNote = aiMeta.verificationNote;
  if (aiMeta.verificationChecked) {
    const strictCheck = evaluateStrictPaymentReceipt({
      isPaymentScreenshot: aiMeta.isPaymentScreenshot,
      isPaymentFailed: aiMeta.isPaymentFailed,
      failureReason: aiMeta.failureReason,
      isIndianPayment: aiMeta.isIndianPayment,
      currencyCode: aiMeta.currencyCode,
      amountNumber: aiMeta.amountNumber,
      amountText: aiMeta.aiDetectedAmount,
      paymentDateIso: aiMeta.paymentDateIso,
      paymentDateTime: aiMeta.aiPaymentDateTime,
      paymentApp: aiMeta.aiPaymentApp,
      verificationNote: aiMeta.verificationNote,
      foreignPaymentReason: aiMeta.foreignPaymentReason,
      supportAdminHandle: (params.config ?? activeConfig).profile.paymentSupportAdminHandle,
      extraAllowedAmounts: getAllowedOfferAmountsForLead(params.leadId),
    });
    if (!strictCheck.valid) {
      const captionMap: Record<string, string> = {
        payment_failed: 'Payment Failed Screenshot (Sent to Support Admin)',
        not_payment: 'Non-Payment Image Blocked',
        foreign_payment: 'Foreign/Non-Indian Payment Blocked',
        invalid_amount: 'Wrong Amount Blocked (Only ₹499/₹500/₹899/₹900)',
        date_missing: 'Missing Date/Time Blocked',
        date_old: 'Old Date Payment Blocked',
      };
      const customerTurn: ChatTurn = {
        id: `cust_inv_${Date.now()}`,
        role: 'customer',
        text: params.customerNote || 'Photo bheja.',
        timestamp: now,
        imageUrl: params.screenshotUrl,
        imageCaption: captionMap[strictCheck.rejectionCode ?? 'not_payment'] || 'Invalid Screenshot Blocked',
        attachmentType: 'payment_screenshot',
      };
      const botAckTurn: ChatTurn = {
        id: `bot_inv_${Date.now() + 1}`,
        role: 'bot',
        text: strictCheck.replyText,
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
        lastMessage: strictCheck.logLabel,
      });
      const supportAlert =
        strictCheck.rejectionCode === 'payment_failed'
          ? {
              reason: strictCheck.reason,
              detectedAmount: aiMeta.aiDetectedAmount || undefined,
              paymentApp: aiMeta.aiPaymentApp || undefined,
              receiptDateTime: aiMeta.aiPaymentDateTime || undefined,
            }
          : undefined;
      if (supportAlert) recordAnalyticsEvent('failed_forwarded');
      return { status: 'invalid_screenshot', supportAlert, customerTurn, botAckTurn, lead };
    }
    strictCheckNote = strictCheck.reason;
  }

  const detectedUtr = captionUtr || (behaviorRules.autoReadScreenshotUtr ? aiMeta.utrNumber : '');

  // 2c. #1 Duplicate UTR Fraud Lock (blocks recycled UTR from same or any other Telegram user!)
  if (detectedUtr) {
    const utrFraud = findDuplicateFraudMatch({
      utr: detectedUtr,
      currentLeadId: params.leadId,
    });
    if (utrFraud) {
      recordAnalyticsEvent('fraud_blocked');
      const customerTurn: ChatTurn = {
        id: `cust_utrf_${Date.now()}`,
        role: 'customer',
        text: params.customerNote || `UTR ${detectedUtr}`,
        timestamp: now,
        imageUrl: params.screenshotUrl,
        imageCaption: `Duplicate UTR Blocked (${detectedUtr})`,
        attachmentType: 'payment_screenshot',
      };
      const botAckTurn: ChatTurn = {
        id: `bot_utrf_${Date.now() + 1}`,
        role: 'bot',
        text: `Bhai ye UTR number (${detectedUtr}) pehle hi use ho chuka hai (Duplicate Fraud Lock). Ek payment UTR sirf ek hi baar valid hota hai — kripya naya payment karke asli screenshot aur naya UTR bhejein.`,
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
        lastMessage: `Fraud lock: Duplicate UTR ${detectedUtr} reused`,
      });
      return {
        status: 'blocked_fraud',
        fraudAlert: {
          type: 'utr',
          matchValue: detectedUtr,
          originalCustomer: utrFraud.entry.customerName,
          originalLeadId: utrFraud.entry.firstLeadId,
          originalDate: utrFraud.entry.recordedAt,
          originalStatus: utrFraud.entry.status,
        },
        customerTurn,
        botAckTurn,
        lead,
      };
    }
  }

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
      aiPaymentVerified: aiMeta.verificationChecked ? true : undefined,
      aiVerificationNote: strictCheckNote,
      imageHash,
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
    aiPaymentVerified: aiMeta.verificationChecked ? true : undefined,
    aiVerificationNote: strictCheckNote,
    imageHash,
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
  status?: 'submitted' | 'need_valid_utr' | 'blocked_duplicate' | 'blocked_fraud';
  fraudAlert?: {
    type: 'utr' | 'screenshot';
    matchValue: string;
    originalCustomer: string;
    originalLeadId: string;
    originalDate: string;
    originalStatus: string;
  };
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
    const utrFraud = findDuplicateFraudMatch({ utr, currentLeadId: params.leadId });
    if (utrFraud) {
      delete awaitingUtrByLead[params.leadId];
      persistJson(AWAITING_UTR_FILE, awaitingUtrByLead);
      recordAnalyticsEvent('fraud_blocked');
      const customerTurn: ChatTurn = {
        id: `cust_uf_${Date.now()}`,
        role: 'customer',
        text: params.messageText,
        timestamp: now,
      };
      const botTurn: ChatTurn = {
        id: `bot_uf_${Date.now() + 1}`,
        role: 'bot',
        text: `Bhai ye UTR number (${utr}) pehle hi use ho chuka hai (Duplicate Fraud Lock). Ek payment UTR sirf ek hi baar valid hota hai — kripya naya payment karke asli screenshot aur naya UTR bhejein.`,
        timestamp: new Date(Date.now() + 120).toISOString(),
      };
      const lead = appendTurnsToLead({
        id: draft.leadId,
        customerName: draft.customerName,
        customerHandle: draft.customerHandle,
        channel: draft.channel,
        telegramChatId: draft.telegramChatId,
        interestedPlan: draft.planTitle,
        status: 'ready_to_buy',
        turns: [customerTurn, botTurn],
        lastMessage: `Fraud lock: Duplicate UTR ${utr} reused`,
      });
      return {
        handled: true,
        status: 'blocked_fraud',
        fraudAlert: {
          type: 'utr',
          matchValue: utr,
          originalCustomer: utrFraud.entry.customerName,
          originalLeadId: utrFraud.entry.firstLeadId,
          originalDate: utrFraud.entry.recordedAt,
          originalStatus: utrFraud.entry.status,
        },
        customerTurn,
        botTurn,
        lead,
      };
    }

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
      aiPaymentVerified: draft.aiPaymentVerified,
      aiVerificationNote: draft.aiVerificationNote,
      imageHash: draft.imageHash,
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

  const parsedAmt =
    req.amountInr ??
    parseAmountFromText(String(req.aiDetectedAmount ?? '')) ??
    null;
  if (decision === 'approved') {
    recordAnalyticsEvent('payment_approved', { amountInr: parsedAmt });
    recordFraudArtifact({
      utr: req.utrNumber,
      leadId: req.leadId,
      customerName: req.customerName,
      requestId: req.id,
      status: 'approved',
    });
    const leadForOffer = getLeadById(req.leadId);
    if (leadForOffer?.appliedOfferCode) {
      const offer = offerCodes.find((o) => o.code === leadForOffer.appliedOfferCode);
      if (offer) {
        offer.usedCount = (offer.usedCount || 0) + 1;
        persistJson(OFFERS_FILE, offerCodes);
      }
    }
  } else {
    recordAnalyticsEvent('payment_rejected');
  }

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
      const pending = hasPendingPaymentRequest(lead.id);
      const askedQr = Boolean(lead.scannerSentAt) || lead.status === 'ready_to_buy';
      const askedProof = Boolean(lead.lastProofRequestedAt);
      if (params.audience === 'approved' && !approved) continue;
      if (params.audience === 'unpaid' && approved) continue;
      if (params.audience === 'qr_unpaid' && (!askedQr || approved || pending)) continue;
      if (params.audience === 'proof_askers' && (!askedProof || approved)) continue;
      if (params.audience === 'pending' && !pending) continue;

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
  const isAbort = /This operation was aborted|AbortError|aborted|timed out/i.test(errMsg);
  console.error(`${sourceLabel}:`, errMsg);
  telegramStatus.lastError = isAbort
    ? 'Network slow tha (auto-retry ready). Ek baar phir message bhej kar dekhein.'
    : errMsg.slice(0, 300);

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
      text: 'Bhai network thoda slow ho gaya tha — ek baar phir likh do ya "QR do" bhejo, turant jawab milega!',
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
    lastCloudSaveAt,
    lastCloudSaveError,
    persistentDiskConfigured: isPersistentDiskConfigured(),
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
  const upiId = getEffectiveUpiId(cfg);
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

  // Keep UPI intent 100% open & clean: NO fixed "am=", NO "tn=" note, NO "pn=" name.
  // Works just like scanning a real QR code — customer chooses UPI app & types amount themselves.
  const upiUri = `upi://pay?pa=${cleanUpiId}&cu=INR`;

  const redirectQuery = new URLSearchParams({ pa: cleanUpiId });
  if (resolved.planTitle) {
    redirectQuery.set('plan', resolved.planTitle.slice(0, 60));
  }

  const base = getPublicBaseUrl();
  const redirectUrl = base ? `${base}/pay/upi?${redirectQuery.toString()}` : upiUri;

  return {
    label: 'PAY NOW · Open UPI Apps',
    url: redirectUrl,
    upiUri,
    amount: resolved.amountInr ?? undefined,
    planTitle: resolved.planTitle || undefined,
  };
}

let cachedScannerTelegramFileId: string | null = null;

async function sendTelegramScannerPhoto(
  token: string,
  chatId: number,
  caption: string,
  payButton?: { label: string; url: string; upiUri?: string } | null,
) {
  const activeUpi = getEffectiveUpiId(activeConfig).replace(/\s+/g, '');
  const hasValidUpi = /^[a-zA-Z0-9._-]+@[a-zA-Z0-9._-]+$/.test(activeUpi);
  const hasPayUrl = Boolean(payButton && /^https?:\/\//i.test(payButton.url));
  const escTgHtml = (v: string) =>
    String(v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

  // Minimal, premium QR caption: bold label + distinct monospace copyable UPI ID, zero clutter!
  const cleanCaptionHtml = hasValidUpi
    ? `<b>UPI ID:</b> <code>${escTgHtml(activeUpi)}</code>\n\nPayment karke screenshot + 12-digit UTR bhej dein.`
    : `${escTgHtml(caption.slice(0, 220))}`;
  const cleanCaptionPlain = hasValidUpi
    ? `UPI ID: ${activeUpi}\n\nPayment karke screenshot + 12-digit UTR bhej dein.`
    : caption.slice(0, 220);

  const styledRows: Array<Array<Record<string, unknown>>> = [];
  if (hasPayUrl && payButton) {
    styledRows.push([
      {
        text: payButton.label || 'PAY NOW · Open UPI Apps',
        url: payButton.url,
        style: 'success',
      },
    ]);
  }
  if (hasValidUpi) {
    styledRows.push([
      {
        text: 'Copy UPI ID',
        copy_text: { text: activeUpi },
        style: 'primary',
      },
    ]);
  }

  const plainRows: Array<Array<Record<string, unknown>>> = [];
  if (hasPayUrl && payButton) {
    plainRows.push([{ text: payButton.label || 'PAY NOW · Open UPI Apps', url: payButton.url }]);
  }

  const replyMarkupObj = styledRows.length > 0 ? { inline_keyboard: styledRows } : undefined;
  const plainMarkupObj = plainRows.length > 0 ? { inline_keyboard: plainRows } : undefined;

  const fallbackSendText = async (usePlain = false) => {
    const markup = usePlain ? plainMarkupObj : replyMarkupObj;
    try {
      await callTelegramApi(
        token,
        'sendMessage',
        {
          chat_id: chatId,
          text: cleanCaptionHtml,
          parse_mode: 'HTML',
          ...(markup ? { reply_markup: markup } : {}),
        },
        20000,
      );
    } catch {
      await callTelegramApi(
        token,
        'sendMessage',
        {
          chat_id: chatId,
          text: cleanCaptionPlain,
          ...(plainMarkupObj ? { reply_markup: plainMarkupObj } : {}),
        },
        20000,
      );
    }
  };

  // Fast path: reuse cached Telegram file_id (< 0.2s, zero multipart re-upload & zero AbortError!)
  if (cachedScannerTelegramFileId) {
    try {
      await callTelegramApi(
        token,
        'sendPhoto',
        {
          chat_id: chatId,
          photo: cachedScannerTelegramFileId,
          caption: cleanCaptionHtml,
          parse_mode: 'HTML',
          ...(replyMarkupObj ? { reply_markup: replyMarkupObj } : {}),
        },
        15000,
      );
      return;
    } catch {
      // Retry once with plain markup in case an older Bot API rejects style/copy_text
      if (plainMarkupObj) {
        try {
          await callTelegramApi(
            token,
            'sendPhoto',
            {
              chat_id: chatId,
              photo: cachedScannerTelegramFileId,
              caption: cleanCaptionPlain,
              reply_markup: plainMarkupObj,
            },
            15000,
          );
          return;
        } catch {
          cachedScannerTelegramFileId = null;
        }
      } else {
        cachedScannerTelegramFileId = null;
      }
    }
  }

  const scanner = getScannerImageResponse();
  if (scanner.mimeType === 'image/svg+xml') {
    await fallbackSendText();
    return;
  }

  const uploadPhoto = async (
    markup: { inline_keyboard: Array<Array<Record<string, unknown>>> } | undefined,
    useHtml: boolean,
  ) => {
    const form = new FormData();
    form.append('chat_id', String(chatId));
    form.append('caption', useHtml ? cleanCaptionHtml : cleanCaptionPlain);
    if (useHtml) form.append('parse_mode', 'HTML');
    if (markup) {
      form.append('reply_markup', JSON.stringify(markup));
    }
    const ext = scanner.mimeType === 'image/png' ? 'png' : 'jpg';
    const blob = new Blob([new Uint8Array(scanner.buffer)], { type: scanner.mimeType });
    form.append('photo', blob, `scanner.${ext}`);
    return fetchWithTimeout(
      `https://api.telegram.org/bot${token}/sendPhoto`,
      { method: 'POST', body: form },
      22000,
    );
  };

  try {
    let res = await uploadPhoto(replyMarkupObj, true);
    if (!res.ok && plainMarkupObj && replyMarkupObj !== plainMarkupObj) {
      res = await uploadPhoto(plainMarkupObj, false);
    }
    if (!res.ok) {
      await fallbackSendText();
      return;
    }
    const json = (await res.json()) as {
      ok?: boolean;
      result?: { photo?: Array<{ file_id?: string }> };
    };
    const photos = json?.result?.photo;
    if (Array.isArray(photos) && photos.length > 0) {
      const fid = String(photos[photos.length - 1]?.file_id ?? '');
      if (fid) cachedScannerTelegramFileId = fid;
    }
  } catch (err) {
    console.warn('Scanner photo upload timed out/failed, sending UPI text fallback:', err instanceof Error ? err.message : String(err));
    await fallbackSendText();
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

  // Auto-link Problem Support Admin numeric chat_id the moment their @username sends /start or any message
  captureSupportAdminChatIdIfMatched(from, chatId);

  // Cancel any pending 1-2 min proof follow-up the instant customer replies anything!
  cancelPendingProofFollowUp(leadId);
  recordAnalyticsEvent('message');

  // Check if user is currently blocked / in 10h rejection cooldown / permanently banned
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

  // #6 Maintenance / Auto-Pause Mode (skip owner so owner can always test/approve)
  if (behaviorRules.maintenanceMode && (!ownerChatId || chatId !== ownerChatId)) {
    const maintMsg =
      (behaviorRules.maintenanceMessage || '').trim() ||
      DEFAULT_BEHAVIOR_RULES.maintenanceMessage!;
    await callTelegramApi(token, 'sendMessage', {
      chat_id: chatId,
      text: maintMsg,
    }).catch(() => {});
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
        ? `\nAI Verify: ${req.aiVerificationNote || 'Indian INR · Exact Amount · Today Verified'}`
        : '\nAI Verify: Unavailable — Check Indian INR, ₹499/₹500/₹899/₹900 & Today Date manually';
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

  async function notifyPaymentSupportAdmin(alert: {
    customerName: string;
    customerHandle: string;
    customerChatId: number;
    planTitle?: string;
    reason: string;
    messageText: string;
    detectedAmount?: string;
    paymentApp?: string;
    receiptDateTime?: string;
    fileId?: string;
  }) {
    const target = getPaymentSupportTarget(ownerChatId);
    if (!target.chatId) return;

    // Cooldown only for repeated text-only alerts; failed screenshots ALWAYS forward immediately
    if (!alert.fileId) {
      const prevTs = paymentProblemAlertCooldown.get(`tg_${alert.customerChatId}`) ?? 0;
      if (Date.now() - prevTs < PAYMENT_PROBLEM_ALERT_COOLDOWN_MS) return;
      paymentProblemAlertCooldown.set(`tg_${alert.customerChatId}`, Date.now());
    }

    const istNow = formatIstDateTime();
    const lines = [
      'PAYMENT PROBLEM / FAILED ALERT',
      `Customer: ${alert.customerName} (${alert.customerHandle})`,
      `Customer ID: ${alert.customerChatId}`,
      `Plan: ${alert.planTitle || 'Not Selected'}`,
    ];
    if (alert.detectedAmount || alert.paymentApp) {
      lines.push(`Details: ${[alert.detectedAmount, alert.paymentApp].filter(Boolean).join(' · ')}`);
    }
    if (alert.receiptDateTime) {
      lines.push(`Screenshot Time: ${alert.receiptDateTime}`);
    }
    lines.push(`Alert Time: ${istNow}`);
    lines.push(`Issue: ${alert.reason}`);
    lines.push(`Message: ${alert.messageText.slice(0, 350)}`);
    if (!target.isDirectSupportAdmin && target.hasCustomHandle) {
      lines.push(
        `\nNote: Direct DM ke liye ${target.configuredHandle} ko bot par /start bhejne bol dein.`,
      );
    }
    const text = lines.join('\n').slice(0, 1000);

    if (alert.fileId) {
      await callTelegramApi(token, 'sendPhoto', {
        chat_id: target.chatId,
        photo: alert.fileId,
        caption: text,
      }).catch((err) => {
        console.error('Support admin screenshot notify failed:', err instanceof Error ? err.message : String(err));
      });
    } else {
      await callTelegramApi(token, 'sendMessage', {
        chat_id: target.chatId,
        text,
      }).catch((err) => {
        console.error('Support admin text notify failed:', err instanceof Error ? err.message : String(err));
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
    } else if (submission.status === 'blocked_fraud' && submission.fraudAlert && ownerChatId) {
      const f = submission.fraudAlert;
      const alertText = [
        'DUPLICATE FRAUD LOCK ALERT',
        `Type: ${f.type === 'utr' ? 'Reused UTR Number' : 'Reused Payment Screenshot'}`,
        `Match: ${f.matchValue}`,
        `Attempted By: ${customerName} (${customerHandle}) · ID: ${chatId}`,
        `Original User: ${f.originalCustomer} (${f.originalLeadId})`,
        `Original Status: ${f.originalStatus}`,
        `Alert Time: ${formatIstDateTime()}`,
        '\nAction: Automatically BLOCKED (not queued for approval).',
      ].join('\n');
      await callTelegramApi(token, 'sendMessage', {
        chat_id: ownerChatId,
        text: alertText,
      }).catch(() => {});
    } else if (submission.supportAlert) {
      await notifyPaymentSupportAdmin({
        customerName,
        customerHandle,
        customerChatId: chatId,
        planTitle: existingLead?.interestedPlan || '',
        reason: submission.supportAlert.reason,
        messageText: caption || 'Customer sent failed payment screenshot.',
        detectedAmount: submission.supportAlert.detectedAmount,
        paymentApp: submission.supportAlert.paymentApp,
        receiptDateTime: submission.supportAlert.receiptDateTime,
        fileId: fileId || undefined,
      });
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

    // Check deterministic Game Proof Link request on voice transcript BEFORE calling Gemini
    const voiceProofCheck = tryResolveGameProofLinkRequest({
      leadId,
      message: effectiveText,
      history,
      cfg: activeConfig,
    });
    if (voiceProofCheck.handled && voiceProofCheck.reply) {
      await callTelegramApi(token, 'sendMessage', {
        chat_id: chatId,
        text: voiceProofCheck.reply,
      });
      const now = new Date().toISOString();
      appendTurnsToLead({
        id: leadId,
        customerName,
        customerHandle,
        channel: 'telegram',
        telegramChatId: chatId,
        interestedPlan: existingLead?.interestedPlan || '',
        status: existingLead?.status || 'doubt_resolved',
        turns: [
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
            text: voiceProofCheck.reply,
            timestamp: new Date(Date.now() + 100).toISOString(),
          },
        ],
        lastMessage:
          voiceProofCheck.action === 'delivered_proof'
            ? `Sent ${voiceProofCheck.matchedGame} proof link`
            : `Proof request: ${voiceProofCheck.action}`,
      });
      if (voiceProofCheck.action === 'delivered_proof' && voiceProofCheck.matchedGame) {
        scheduleProofFollowUp({
          leadId,
          telegramChatId: chatId,
          channel: 'telegram',
          customerName,
          gameName: voiceProofCheck.matchedGame,
        });
      }
      telegramStatus.handledTelegramMessages += 1;
      telegramStatus.handledVoiceMessages += 1;
      return;
    }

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
        imageCaption: result.sendScanner ? `UPI: ${getEffectiveUpiId(activeConfig)}` : undefined,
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
    } else if (utrCompletion.status === 'blocked_fraud' && utrCompletion.fraudAlert && ownerChatId) {
      const f = utrCompletion.fraudAlert;
      await callTelegramApi(token, 'sendMessage', {
        chat_id: ownerChatId,
        text: `DUPLICATE FRAUD LOCK ALERT\nType: Reused UTR Number\nUTR: ${f.matchValue}\nAttempted By: ${customerName} (${customerHandle}) · ID: ${chatId}\nOriginal User: ${f.originalCustomer} (${f.originalLeadId})\nAlert Time: ${formatIstDateTime()}\n\nAction: Automatically BLOCKED.`,
      }).catch(() => {});
    }
    telegramStatus.handledTelegramMessages += 1;
    return;
  }

  const existingLead = getLeadById(leadId);

  // 4a-offer. Check active Offer/Discount Code redemption deterministically BEFORE Gemini
  const offerAttempt = tryApplyOfferCodeFromMessage(leadId, userText);
  if (offerAttempt.applied && offerAttempt.replyText) {
    const now = new Date().toISOString();
    await callTelegramApi(token, 'sendMessage', {
      chat_id: chatId,
      text: offerAttempt.replyText,
    });
    appendTurnsToLead({
      id: leadId,
      customerName,
      customerHandle,
      channel: 'telegram',
      telegramChatId: chatId,
      interestedPlan: existingLead?.interestedPlan || '',
      status: existingLead?.status || 'ready_to_buy',
      turns: [
        { id: `tg_u_${Date.now()}`, role: 'customer', text: userText, timestamp: now },
        { id: `tg_b_${Date.now() + 1}`, role: 'bot', text: offerAttempt.replyText, timestamp: new Date(Date.now() + 100).toISOString() },
      ],
      lastMessage: offerAttempt.offer ? `Applied offer ${offerAttempt.offer.code}` : 'Expired offer attempted',
    });
    telegramStatus.handledTelegramMessages += 1;
    return;
  }

  // 4b. Customer reports payment failed / UPI error / payment not working -> Escalate immediately to Problem Support Admin
  if (isPaymentProblemMessage(userText)) {
    recordAnalyticsEvent('failed_forwarded');
    const replyText = buildPaymentProblemCustomerReply(activeConfig, false);
    const now = new Date().toISOString();
    await callTelegramApi(token, 'sendMessage', {
      chat_id: chatId,
      text: replyText,
    });
    await notifyPaymentSupportAdmin({
      customerName,
      customerHandle,
      customerChatId: chatId,
      planTitle: existingLead?.interestedPlan || '',
      reason: 'Customer reported payment failed / payment issue',
      messageText: userText,
    });
    appendTurnsToLead({
      id: leadId,
      customerName,
      customerHandle,
      channel: 'telegram',
      telegramChatId: chatId,
      interestedPlan: existingLead?.interestedPlan || '',
      status: 'ready_to_buy',
      turns: [
        { id: `tg_u_${Date.now()}`, role: 'customer', text: userText, timestamp: now },
        { id: `tg_b_${Date.now() + 1}`, role: 'bot', text: replyText, timestamp: new Date(Date.now() + 100).toISOString() },
      ],
      lastMessage: `Payment problem escalated to ${getPaymentSupportAdminHandle(activeConfig)}`,
    });
    telegramStatus.handledTelegramMessages += 1;
    return;
  }

  const history = existingLead?.transcript.map((t) => ({ role: t.role, text: t.text })) ?? [];

  // 4c. Deterministic Game Proof Link verifier (NEVER leaks saved game names, NEVER sends wrong link, clarifies apps like 1win vs exact game!)
  const proofCheck = tryResolveGameProofLinkRequest({
    leadId,
    message: userText,
    history,
    cfg: activeConfig,
  });
  if (proofCheck.handled && proofCheck.reply) {
    const now = new Date().toISOString();
    await callTelegramApi(token, 'sendMessage', {
      chat_id: chatId,
      text: proofCheck.reply,
    });
    appendTurnsToLead({
      id: leadId,
      customerName,
      customerHandle,
      channel: 'telegram',
      telegramChatId: chatId,
      interestedPlan: existingLead?.interestedPlan || '',
      status: existingLead?.status || 'doubt_resolved',
      turns: [
        { id: `tg_u_${Date.now()}`, role: 'customer', text: userText, timestamp: now },
        {
          id: `tg_b_${Date.now() + 1}`,
          role: 'bot',
          text: proofCheck.reply,
          timestamp: new Date(Date.now() + 100).toISOString(),
        },
      ],
      lastMessage:
        proofCheck.action === 'delivered_proof'
          ? `Sent ${proofCheck.matchedGame} proof link`
          : `Proof request: ${proofCheck.action}`,
    });
    if (proofCheck.action === 'delivered_proof' && proofCheck.matchedGame) {
      scheduleProofFollowUp({
        leadId,
        telegramChatId: chatId,
        channel: 'telegram',
        customerName,
        gameName: proofCheck.matchedGame,
      });
    }
    telegramStatus.handledTelegramMessages += 1;
    telegramStatus.lastError = null;
    return;
  }

  // 4d. INSTANT Fast-Path for QR / Scanner / Plans / Greetings (< 0.2s, zero AI delay, zero 429 quota burn!)
  const instantReply = tryResolveInstantCustomerReply({
    leadId,
    message: userText,
    cfg: activeConfig,
  });
  if (instantReply.handled && instantReply.reply) {
    const payBtn = instantReply.sendScanner
      ? buildPayNowInfoForChat({
          selectedPlan: instantReply.selectedPlan || '',
          userText,
          replyText: instantReply.reply,
          leadInterestedPlan: existingLead?.interestedPlan,
          config: activeConfig,
        })
      : null;

    if (instantReply.sendScanner) {
      await sendTelegramScannerPhoto(token, chatId, instantReply.reply, payBtn);
    } else {
      await callTelegramApi(token, 'sendMessage', {
        chat_id: chatId,
        text: instantReply.reply,
      });
    }

    const now = new Date().toISOString();
    appendTurnsToLead({
      id: leadId,
      customerName,
      customerHandle,
      channel: 'telegram',
      telegramChatId: chatId,
      interestedPlan: payBtn?.planTitle || instantReply.selectedPlan || existingLead?.interestedPlan || '',
      status: instantReply.detectedIntent || existingLead?.status || 'new',
      turns: [
        { id: `tg_u_${Date.now()}`, role: 'customer', text: userText, timestamp: now },
        {
          id: `tg_b_${Date.now() + 1}`,
          role: 'bot',
          text: instantReply.reply,
          timestamp: new Date(Date.now() + 80).toISOString(),
          imageUrl: instantReply.sendScanner ? '/api/bot/scanner' : undefined,
          imageCaption: instantReply.sendScanner ? `UPI: ${getEffectiveUpiId(activeConfig)}` : undefined,
          attachmentType: instantReply.sendScanner ? 'scanner' : undefined,
          paymentButton: payBtn ?? undefined,
        },
      ],
      lastMessage: userText,
      scannerSent: Boolean(instantReply.sendScanner),
    });
    telegramStatus.handledTelegramMessages += 1;
    telegramStatus.lastError = null;
    return;
  }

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
      imageCaption: result.sendScanner ? `UPI: ${getEffectiveUpiId(activeConfig)}` : undefined,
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
    let tickCount = 0;
    setInterval(() => {
      tickCount += 1;
      void runPendingProofFollowUps(false).catch(() => {});
      if (tickCount % 4 === 0) {
        void runPendingQrFollowUps(false).catch(() => {});
        void maybeSendScheduledDailyReport().catch(() => {});
      }
    }, 15_000);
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

