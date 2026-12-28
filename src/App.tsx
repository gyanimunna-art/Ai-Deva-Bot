import { onAuthStateChanged, type User } from 'firebase/auth';
import {
  Check,
  Code2,
  CreditCard,
  HelpCircle,
  LogIn,
  LogOut,
  Megaphone,
  Menu,
  MessageSquareText,
  Mic,
  RefreshCw,
  ShieldCheck,
  Users,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ApprovalsView } from './components/ApprovalsView.tsx';
import { BotAvatar } from './components/BotAvatar.tsx';
import { BroadcastView } from './components/BroadcastView.tsx';
import { DeployCodeView } from './components/DeployCodeView.tsx';
import { DoubtsView } from './components/DoubtsView.tsx';
import { ErrorBoundary } from './components/ErrorBoundary.tsx';
import { LeadsView } from './components/LeadsView.tsx';
import { PricingView } from './components/PricingView.tsx';
import { SimulatorView } from './components/SimulatorView.tsx';
import { TrainingView } from './components/TrainingView.tsx';
import { DEFAULT_BOT_CONFIG } from './data/defaultBotConfig.ts';
import { authFetch } from './lib/adminAuth.ts';
import {
  auth,
  loadOwnerBotWorkspace,
  saveLeadToFirestore,
  saveOwnerBotConfig,
  saveOwnerBotSettings,
  signInWithGoogle,
  signOutUser,
  updateLeadStatusInFirestore,
} from './lib/firebase.ts';
import type {
  ActiveTab,
  BotBehaviorRules,
  BotConfigPayload,
  BotModifierResult,
  BotProfile,
  ChatTurn,
  CustomerDoubt,
  CustomerLead,
  LeadStatus,
  LiveBotStatus,
  PaymentApprovalRequest,
  PricingPlan,
  TrainingSessionLog,
} from './types/bot.ts';

const DEFAULT_BEHAVIOR_RULES: BotBehaviorRules = {
  singlePendingRequestOnly: true,
  requireUtrWithScreenshot: true,
  autoReadScreenshotUtr: true,
  utrDigitsRequired: 12,
  trackApprovedCustomers: true,
  antiTimepassGuard: true,
  qrFollowUpEnabled: true,
  qrFollowUpDelayMinutes: 30,
  postApprovalHostingGuide:
    'Agar approved customer Hosting ke baare me puche to politely samjhao ki Hosting ki saari detail aapke app ke andar hi milegi — app open karke dekho aur hosting complete kar lo. Agar wo puche "hosting ke baad bhi koi process hai kya?", to kabhi seedha mat bolo ki "koi process nahi hai" — balki unko sirf hosting complete karne par focus rakho (abhi License Key ka zikr mat karo) aur bolo ki "bhai abhi sirf hosting par dhyan do, jaise hi aap hosting karoge app khul jayega fir aap sab acche se dekh paoge."',
  postApprovalLicenseKeyGuide:
    'Agar approved customer License Key ke baare me puche to full confidence se samjhao ki License Key ki saari detail app ke andar milegi aur ye bilkul final step hai — iske baad koi aur process nahi hai. Jaise hi License Key activate karoge, aapka predictor / hack poori tarah ready hokar chalne lagega.',
  customWorkflowRules: [],
};

const NAV_ITEMS: Array<{
  id: ActiveTab;
  label: string;
  icon: typeof MessageSquareText;
}> = [
  { id: 'simulator', label: 'Live Human Chat', icon: MessageSquareText },
  { id: 'training', label: 'Train Bot (AI Engineer)', icon: Mic },
  { id: 'broadcast', label: 'Broadcast', icon: Megaphone },
  { id: 'approvals', label: 'Payment Approvals', icon: ShieldCheck },
  { id: 'pricing', label: 'Plans, QR & App', icon: CreditCard },
  { id: 'doubts', label: 'Customer Doubts', icon: HelpCircle },
  { id: 'leads', label: 'Customer Leads', icon: Users },
  { id: 'deploy', label: 'Bot Code & Live', icon: Code2 },
];

const TAB_TITLES: Record<ActiveTab, string> = {
  simulator: 'Live Human Chat Test',
  training: 'AI Bot Engineer, Voice & Live Rules',
  broadcast: 'Telegram Broadcast (Photo + Text + Link)',
  approvals: 'Payment Approvals',
  pricing: 'Plans, QR Scanner & App Delivery',
  doubts: 'Customer Doubts',
  leads: 'Customer Leads',
  deploy: 'Bot Code & 24/7 Webhook Setup',
};

function StudioWorkspace() {
  const [activeTab, setActiveTab] = useState<ActiveTab>('simulator');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const [config, setConfig] = useState<BotConfigPayload>(DEFAULT_BOT_CONFIG);
  const [behaviorRules, setBehaviorRules] = useState<BotBehaviorRules>(DEFAULT_BEHAVIOR_RULES);
  const [leads, setLeads] = useState<CustomerLead[]>([]);
  const [payments, setPayments] = useState<PaymentApprovalRequest[]>([]);
  const [trainingLogs, setTrainingLogs] = useState<TrainingSessionLog[]>([]);
  const [leadsLoading, setLeadsLoading] = useState(false);
  const [paymentsLoading, setPaymentsLoading] = useState(false);
  const [botStatus, setBotStatus] = useState<LiveBotStatus | null>(null);
  const [scannerVersion, setScannerVersion] = useState(1);

  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  const removedPlanIdsRef = useRef<string[]>([]);
  const removedDoubtIdsRef = useRef<string[]>([]);
  const userRef = useRef<User | null>(null);
  userRef.current = user;
  const behaviorRulesRef = useRef<BotBehaviorRules>(DEFAULT_BEHAVIOR_RULES);
  behaviorRulesRef.current = behaviorRules;
  const syncedLeadSignaturesRef = useRef<Map<string, string>>(new Map());

  const compressQrForCloud = useCallback(async (dataUrl: string): Promise<string> => {
    if (!dataUrl.startsWith('data:image/')) return '';
    if (dataUrl.length <= 420000) return dataUrl;
    return await new Promise<string>((resolve) => {
      const img = new Image();
      img.onload = () => {
        try {
          const maxDim = 760;
          const scale = Math.min(1, maxDim / Math.max(img.width || 1, img.height || 1));
          const canvas = document.createElement('canvas');
          canvas.width = Math.max(120, Math.round(img.width * scale));
          canvas.height = Math.max(120, Math.round(img.height * scale));
          const ctx = canvas.getContext('2d');
          if (!ctx) {
            resolve('');
            return;
          }
          ctx.fillStyle = '#FFFFFF';
          ctx.fillRect(0, 0, canvas.width, canvas.height);
          ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
          let out = canvas.toDataURL('image/jpeg', 0.85);
          if (out.length > 420000) {
            out = canvas.toDataURL('image/jpeg', 0.65);
          }
          resolve(out.length <= 440000 ? out : '');
        } catch {
          resolve('');
        }
      };
      img.onerror = () => resolve('');
      img.src = dataUrl;
    });
  }, []);

  const STUDIO_SNAPSHOT_KEY = 'predictor_studio_snapshot_v1';
  const scannerBackupRef = useRef<string | null>(null);

  const loadStudioSnapshot = useCallback((): {
    config?: BotConfigPayload;
    behaviorRules?: BotBehaviorRules | null;
    customScannerDataUrl?: string;
    savedAt?: string;
  } | null => {
    try {
      const raw = window.localStorage.getItem(STUDIO_SNAPSHOT_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw) as Record<string, unknown>;
      return parsed && typeof parsed === 'object' ? (parsed as never) : null;
    } catch {
      return null;
    }
  }, []);

  const saveStudioSnapshot = useCallback(
    (
      nextCfg: BotConfigPayload,
      nextRules?: BotBehaviorRules | null,
      nextScanner?: string | null,
    ) => {
      try {
        const prev = loadStudioSnapshot();
        const scannerVal =
          typeof nextScanner === 'string'
            ? nextScanner
            : scannerBackupRef.current !== null
              ? scannerBackupRef.current
              : prev?.customScannerDataUrl || '';
        if (typeof nextScanner === 'string') {
          scannerBackupRef.current = nextScanner;
        }
        const snap = {
          version: 1,
          savedAt: new Date().toISOString(),
          config: nextCfg,
          behaviorRules: nextRules ?? prev?.behaviorRules ?? behaviorRulesRef.current,
          customScannerDataUrl: scannerVal,
        };
        try {
          window.localStorage.setItem(STUDIO_SNAPSHOT_KEY, JSON.stringify(snap));
        } catch {
          window.localStorage.setItem(
            STUDIO_SNAPSHOT_KEY,
            JSON.stringify({ ...snap, customScannerDataUrl: '' }),
          );
        }
      } catch {
        // ignore storage restrictions
      }
    },
    [loadStudioSnapshot],
  );

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => {
      setToast((current) => (current === msg ? null : current));
    }, 3200);
  }, []);

  const syncLeadsToCloud = useCallback(
    async (items: CustomerLead[], targetUser: User | null) => {
      if (!targetUser || items.length === 0) return;
      let syncedCount = 0;
      for (const lead of items) {
        if (syncedCount >= 50) break;
        const sig = `${lead.status}|${lead.messageCount}|${lead.interestedPlan}|${lead.lastMessage}|${lead.updatedAt}`;
        if (syncedLeadSignaturesRef.current.get(lead.id) === sig) continue;
        try {
          await saveLeadToFirestore(targetUser.uid, lead);
          syncedLeadSignaturesRef.current.set(lead.id, sig);
          syncedCount += 1;
        } catch {
          // ignore transient sync error so remaining leads still sync
        }
      }
    },
    [],
  );

  const fetchServerStatus = useCallback(async () => {
    try {
      const res = await authFetch('/api/bot/status');
      if (res.ok) {
        setBotStatus((await res.json()) as LiveBotStatus);
      }
    } catch {
      // ignore transient error
    }
  }, []);

  const fetchRuntimeLeads = useCallback(async () => {
    setLeadsLoading(true);
    try {
      const res = await authFetch('/api/bot/leads');
      if (res.ok) {
        const data = (await res.json()) as { leads?: CustomerLead[] };
        if (Array.isArray(data.leads)) {
          const runtimeLeads = data.leads;
          setLeads((prev) => {
            const byId = new Map<string, CustomerLead>();
            for (const item of runtimeLeads) byId.set(item.id, item);
            for (const item of prev) {
              if (!byId.has(item.id)) byId.set(item.id, item);
            }
            return Array.from(byId.values()).sort((a, b) =>
              b.updatedAt.localeCompare(a.updatedAt),
            );
          });
          if (userRef.current && runtimeLeads.length > 0) {
            void syncLeadsToCloud(runtimeLeads, userRef.current);
          }
        }
      }
    } finally {
      setLeadsLoading(false);
    }
  }, [syncLeadsToCloud]);

  const fetchPayments = useCallback(async () => {
    setPaymentsLoading(true);
    try {
      const res = await authFetch('/api/bot/payments');
      if (res.ok) {
        const data = (await res.json()) as { payments?: PaymentApprovalRequest[] };
        if (Array.isArray(data.payments)) {
          setPayments(data.payments);
        }
      }
    } finally {
      setPaymentsLoading(false);
    }
  }, []);

  useEffect(() => {
    const boot = async () => {
      try {
        const initialStatusRes = await authFetch('/api/bot/status').catch(() => null);
        const initialStatus = initialStatusRes?.ok
          ? ((await initialStatusRes.json()) as LiveBotStatus)
          : null;

        if (initialStatus && !initialStatus.syncedAt && !initialStatus.hasCustomScanner) {
          const snap = loadStudioSnapshot();
          if (snap?.config?.profile) {
            const restoreRes = await authFetch('/api/bot/restore', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                config: snap.config,
                behaviorRules: snap.behaviorRules ?? null,
                customScannerDataUrl: snap.customScannerDataUrl || '',
              }),
            }).catch(() => null);
            if (restoreRes?.ok) {
              setScannerVersion((v) => v + 1);
              showToast('Server restart hua tha — Plans, QR & Training automatic restore ho gaye!');
            }
          }
        }

        const [cfgRes, statusRes, logsRes, behaviorRes] = await Promise.all([
          authFetch('/api/bot/config'),
          authFetch('/api/bot/status'),
          authFetch('/api/bot/training-logs'),
          authFetch('/api/bot/behavior'),
        ]);

        let latestCfg: BotConfigPayload | null = null;
        let latestRules: BotBehaviorRules | null = null;
        let latestStatus: LiveBotStatus | null = null;

        if (cfgRes.ok) {
          const serverCfg = (await cfgRes.json()) as BotConfigPayload;
          if (serverCfg?.profile) {
            latestCfg = {
              profile: { ...DEFAULT_BOT_CONFIG.profile, ...serverCfg.profile },
              plans: serverCfg.plans,
              doubts: serverCfg.doubts,
            };
            setConfig(latestCfg);
          }
        }
        if (statusRes.ok) {
          latestStatus = (await statusRes.json()) as LiveBotStatus;
          setBotStatus(latestStatus);
        }
        if (logsRes.ok) {
          const logsData = (await logsRes.json()) as { logs?: TrainingSessionLog[] };
          if (Array.isArray(logsData.logs)) {
            setTrainingLogs(logsData.logs);
          }
        }
        if (behaviorRes.ok) {
          const bData = (await behaviorRes.json()) as { rules?: BotBehaviorRules };
          if (bData.rules) {
            latestRules = { ...DEFAULT_BEHAVIOR_RULES, ...bData.rules };
            setBehaviorRules(latestRules);
          }
        }

        if (latestCfg && latestStatus?.syncedAt) {
          const existingSnap = loadStudioSnapshot();
          if (latestStatus.hasCustomScanner && !existingSnap?.customScannerDataUrl) {
            void authFetch('/api/bot/backup')
              .then(async (r) => (r.ok ? ((await r.json()) as { customScannerDataUrl?: string }) : null))
              .then(async (bk) => {
                const compact = bk?.customScannerDataUrl
                  ? await compressQrForCloud(bk.customScannerDataUrl)
                  : '';
                saveStudioSnapshot(latestCfg!, latestRules, compact);
              })
              .catch(() => {});
          } else {
            saveStudioSnapshot(latestCfg, latestRules);
          }
        }
      } catch {
        // default config remains active
      }
      await Promise.all([fetchRuntimeLeads(), fetchPayments()]);
    };
    void boot();
  }, [compressQrForCloud, fetchPayments, fetchRuntimeLeads, loadStudioSnapshot, saveStudioSnapshot, showToast]);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (nextUser) => {
      setUser(nextUser);
      setAuthReady(true);
      if (nextUser) {
        try {
          const workspace = await loadOwnerBotWorkspace(nextUser.uid);
          if (workspace.config) {
            let mergedConfig = workspace.config;
            if (mergedConfig.profile.paymentSupportAdminHandle === undefined) {
              try {
                const srvRes = await authFetch('/api/bot/config');
                if (srvRes.ok) {
                  const srvCfg = (await srvRes.json()) as BotConfigPayload;
                  if (srvCfg?.profile?.paymentSupportAdminHandle) {
                    mergedConfig = {
                      ...mergedConfig,
                      profile: {
                        ...mergedConfig.profile,
                        paymentSupportAdminHandle: srvCfg.profile.paymentSupportAdminHandle,
                      },
                    };
                  }
                }
              } catch {
                // ignore
              }
            }
            setConfig(mergedConfig);
            setHasUnsavedChanges(false);
            await authFetch('/api/bot/config', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify(mergedConfig),
            });
          } else {
            // Ensure botProfiles/{uid} exists on first sign-in so Telegram leads & settings sync to cloud immediately
            const cfgRes = await authFetch('/api/bot/config');
            if (cfgRes.ok) {
              const serverCfg = (await cfgRes.json()) as BotConfigPayload;
              if (serverCfg?.profile) {
                await saveOwnerBotConfig(nextUser.uid, serverCfg);
              }
            }
          }

          if (workspace.behaviorRules) {
            const mergedRules = { ...DEFAULT_BEHAVIOR_RULES, ...workspace.behaviorRules };
            setBehaviorRules(mergedRules);
            await authFetch('/api/bot/behavior', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify(mergedRules),
            }).catch(() => {});
          }

          if (workspace.customScannerDataUrl) {
            await authFetch('/api/bot/scanner', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ dataUrl: workspace.customScannerDataUrl }),
            }).catch(() => {});
            setScannerVersion((v) => v + 1);
          } else if (!workspace.behaviorRules) {
            // Save initial behavior rules + any active custom scanner into cloud settings/default
            let currentScanner = '';
            try {
              const bkRes = await authFetch('/api/bot/backup');
              if (bkRes.ok) {
                const bkData = (await bkRes.json()) as { customScannerDataUrl?: string };
                if (bkData.customScannerDataUrl) {
                  currentScanner = await compressQrForCloud(bkData.customScannerDataUrl);
                }
              }
            } catch {
              // ignore
            }
            await saveOwnerBotSettings(nextUser.uid, behaviorRulesRef.current, currentScanner).catch(() => {});
          }

          await fetchServerStatus();
          if (workspace.config) {
            saveStudioSnapshot(
              workspace.config,
              workspace.behaviorRules ?? behaviorRulesRef.current,
              workspace.customScannerDataUrl || undefined,
            );
          }

          if (workspace.leads.length > 0) {
            for (const l of workspace.leads) {
              syncedLeadSignaturesRef.current.set(
                l.id,
                `${l.status}|${l.messageCount}|${l.interestedPlan}|${l.lastMessage}|${l.updatedAt}`,
              );
            }
            // Restore cloud leads back into server runtime (so container restarts never lose leads or broadcast recipients)
            await authFetch('/api/bot/leads/hydrate', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ leads: workspace.leads }),
            }).catch(() => {});

            setLeads((prev) => {
              const byId = new Map<string, CustomerLead>();
              for (const item of prev) byId.set(item.id, item);
              for (const item of workspace.leads) {
                if (!byId.has(item.id)) byId.set(item.id, item);
              }
              return Array.from(byId.values()).sort((a, b) =>
                b.updatedAt.localeCompare(a.updatedAt),
              );
            });
          }

          // Re-fetch runtime leads so any new Telegram customers are synced back up to Firestore
          await fetchRuntimeLeads();
        } catch (err) {
          console.error('Workspace cloud load failed:', err);
        }
      }
    });
    return unsubscribe;
  }, [compressQrForCloud, fetchRuntimeLeads, fetchServerStatus, saveStudioSnapshot]);

  useEffect(() => {
    if (activeTab !== 'leads' && activeTab !== 'approvals' && activeTab !== 'broadcast') {
      return;
    }
    const timer = window.setInterval(() => {
      if (activeTab === 'leads' || activeTab === 'broadcast') {
        void fetchRuntimeLeads();
      }
      if (activeTab === 'approvals') {
        void fetchPayments();
      }
    }, 15000);
    return () => window.clearInterval(timer);
  }, [activeTab, fetchPayments, fetchRuntimeLeads]);

  const persistConfigToLiveAndCloud = useCallback(
    async (targetConfig: BotConfigPayload, successMessage?: string) => {
      setSyncing(true);
      try {
        const serverRes = await authFetch('/api/bot/config', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(targetConfig),
        });
        if (!serverRes.ok) {
          throw new Error('Could not update live bot server.');
        }

        const currentUser = userRef.current;
        if (currentUser) {
          await saveOwnerBotConfig(
            currentUser.uid,
            targetConfig,
            removedPlanIdsRef.current,
            removedDoubtIdsRef.current,
          );
          removedPlanIdsRef.current = [];
          removedDoubtIdsRef.current = [];
        }

        saveStudioSnapshot(targetConfig, behaviorRulesRef.current);
        setHasUnsavedChanges(false);
        setScannerVersion((v) => v + 1);
        await fetchServerStatus();
        showToast(
          successMessage ||
            (currentUser
              ? 'Settings saved to cloud & synced to live bot.'
              : 'Settings synced to live bot.'),
        );
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'Sync failed.');
      } finally {
        setSyncing(false);
      }
    },
    [fetchServerStatus, saveStudioSnapshot, showToast],
  );

  useEffect(() => {
    if (!hasUnsavedChanges) return;
    const timer = window.setTimeout(() => {
      void persistConfigToLiveAndCloud(config);
    }, 900);
    return () => window.clearTimeout(timer);
  }, [hasUnsavedChanges, config, persistConfigToLiveAndCloud]);

  async function handleSyncAndSave() {
    await persistConfigToLiveAndCloud(config);
  }

  async function handleUpdateBehaviorRules(patch: Partial<BotBehaviorRules>) {
    try {
      const res = await authFetch('/api/bot/behavior', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch),
      });
      const data = (await res.json()) as { ok?: boolean; rules?: BotBehaviorRules };
      if (!res.ok || !data.rules) {
        throw new Error('Could not update bot behavior rules.');
      }
      const nextRules = { ...DEFAULT_BEHAVIOR_RULES, ...data.rules };
      setBehaviorRules(nextRules);
      saveStudioSnapshot(config, nextRules);
      if (userRef.current) {
        void saveOwnerBotSettings(userRef.current.uid, nextRules).catch(() => {});
      }
      showToast('Live bot function rules updated & active!');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Behavior update failed.');
    }
  }

  async function handleAiTrainerApplied(result: BotModifierResult) {
    if (result.updatedConfig) {
      const nextIds = new Set(result.updatedConfig.plans.map((p) => p.id));
      for (const oldPlan of config.plans) {
        if (!nextIds.has(oldPlan.id)) {
          removedPlanIdsRef.current.push(oldPlan.id);
        }
      }
      setConfig(result.updatedConfig);
      if (userRef.current) {
        try {
          await saveOwnerBotConfig(
            userRef.current.uid,
            result.updatedConfig,
            removedPlanIdsRef.current,
            removedDoubtIdsRef.current,
          );
          removedPlanIdsRef.current = [];
          removedDoubtIdsRef.current = [];
        } catch (err) {
          console.error('Cloud save after AI training failed:', err);
        }
      }
    }

    if (result.updatedRules) {
      const nextRules = { ...DEFAULT_BEHAVIOR_RULES, ...result.updatedRules };
      setBehaviorRules(nextRules);
      if (userRef.current) {
        void saveOwnerBotSettings(userRef.current.uid, nextRules).catch(() => {});
      }
    }

    saveStudioSnapshot(
      result.updatedConfig ?? config,
      result.updatedRules ? { ...DEFAULT_BEHAVIOR_RULES, ...result.updatedRules } : behaviorRulesRef.current,
    );

    if (result.log) {
      setTrainingLogs((prev) => [result.log, ...prev.filter((l) => l.id !== result.log.id)]);
    }

    setHasUnsavedChanges(false);
    setScannerVersion((v) => v + 1);
    await fetchServerStatus();
    showToast(
      result.changesSummary.length > 0
        ? `${result.changesSummary.length} changes live bot me apply ho gaye!`
        : 'AI training live bot me apply ho gayi!',
    );
  }

  async function handleUploadScanner(dataUrl: string) {
    const res = await authFetch('/api/bot/scanner', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ dataUrl }),
    });
    const data = (await res.json()) as { ok?: boolean; error?: string };
    if (!res.ok) {
      showToast(data.error || 'Scanner upload failed.');
      return;
    }
    const compactQr = await compressQrForCloud(dataUrl);
    if (compactQr) {
      saveStudioSnapshot(config, behaviorRulesRef.current, compactQr);
    }
    if (userRef.current && compactQr) {
      void saveOwnerBotSettings(userRef.current.uid, behaviorRulesRef.current, compactQr).catch(() => {});
    }
    setScannerVersion((v) => v + 1);
    await fetchServerStatus();
    showToast('Custom UPI QR Scanner uploaded.');
  }

  async function handleResetScanner() {
    await authFetch('/api/bot/scanner', { method: 'DELETE' });
    saveStudioSnapshot(config, behaviorRulesRef.current, '');
    if (userRef.current) {
      void saveOwnerBotSettings(userRef.current.uid, behaviorRulesRef.current, '').catch(() => {});
    }
    setScannerVersion((v) => v + 1);
    await fetchServerStatus();
    showToast('Scanner reset to default UPI preview.');
  }

  function handleUpdateProfile(patch: Partial<BotProfile>) {
    setConfig((prev) => ({
      ...prev,
      profile: { ...prev.profile, ...patch },
    }));
    setHasUnsavedChanges(true);
  }

  function handleAddPlan(plan: PricingPlan) {
    const nextConfig: BotConfigPayload = {
      ...config,
      plans: [...config.plans, plan],
    };
    setConfig(nextConfig);
    void persistConfigToLiveAndCloud(nextConfig, `Plan "${plan.title}" added & synced live!`);
  }

  function handleUpdatePlan(id: string, patch: Partial<PricingPlan>) {
    const nextConfig: BotConfigPayload = {
      ...config,
      plans: config.plans.map((p) => (p.id === id ? { ...p, ...patch } : p)),
    };
    setConfig(nextConfig);
    void persistConfigToLiveAndCloud(nextConfig, 'Plan updated & synced live!');
  }

  function handleDeletePlan(id: string) {
    removedPlanIdsRef.current.push(id);
    const nextConfig: BotConfigPayload = {
      ...config,
      plans: config.plans.filter((p) => p.id !== id),
    };
    setConfig(nextConfig);
    void persistConfigToLiveAndCloud(nextConfig, 'Plan removed & synced live!');
  }

  function handleAddDoubt(doubt: CustomerDoubt) {
    const nextConfig: BotConfigPayload = {
      ...config,
      doubts: [doubt, ...config.doubts],
    };
    setConfig(nextConfig);
    void persistConfigToLiveAndCloud(nextConfig, 'Doubt answer added & synced live!');
  }

  function handleUpdateDoubt(id: string, patch: Partial<CustomerDoubt>) {
    const nextConfig: BotConfigPayload = {
      ...config,
      doubts: config.doubts.map((d) => (d.id === id ? { ...d, ...patch } : d)),
    };
    setConfig(nextConfig);
    void persistConfigToLiveAndCloud(nextConfig, 'Doubt updated & synced live!');
  }

  function handleDeleteDoubt(id: string) {
    removedDoubtIdsRef.current.push(id);
    const nextConfig: BotConfigPayload = {
      ...config,
      doubts: config.doubts.filter((d) => d.id !== id),
    };
    setConfig(nextConfig);
    void persistConfigToLiveAndCloud(nextConfig, 'Doubt removed & synced live!');
  }

  function handleLeadCaptured(lead: CustomerLead) {
    setLeads((prev) => [lead, ...prev.filter((l) => l.id !== lead.id)]);
    if (user) {
      void saveLeadToFirestore(user.uid, lead).catch(() => {});
    }
  }

  function handlePaymentCreated(req: PaymentApprovalRequest) {
    setPayments((prev) => [req, ...prev.filter((p) => p.id !== req.id)]);
    showToast('Payment screenshot received — awaiting your approval.');
  }

  async function handleReviewPayment(
    requestId: string,
    decision: 'approved' | 'rejected',
  ): Promise<{ deliveryTurn?: ChatTurn } | void> {
    const res = await authFetch(`/api/bot/payments/${encodeURIComponent(requestId)}/review`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ decision }),
    });
    const data = (await res.json()) as {
      request?: PaymentApprovalRequest;
      deliveryTurn?: ChatTurn;
      lead?: CustomerLead | null;
      error?: string;
    };
    if (!res.ok || !data.request) {
      showToast(data.error || 'Could not update payment request.');
      return;
    }

    setPayments((prev) =>
      prev.map((p) => (p.id === requestId ? data.request! : p)),
    );
    if (data.lead) {
      handleLeadCaptured(data.lead);
    }
    showToast(
      decision === 'approved'
        ? 'Approved! Predictor App customer ko send kar diya gaya.'
        : 'Rejected — customer ko screenshot dobara bhejne ko bol diya.',
    );
    return { deliveryTurn: data.deliveryTurn };
  }

  async function handleClearPaymentHistory() {
    try {
      const res = await authFetch('/api/bot/payments/clear-history', { method: 'POST' });
      const data = (await res.json()) as {
        ok?: boolean;
        removedCount?: number;
        payments?: PaymentApprovalRequest[];
        error?: string;
      };
      if (!res.ok) {
        showToast(data.error || 'History clear failed.');
        return;
      }
      if (Array.isArray(data.payments)) {
        setPayments(data.payments);
      }
      showToast(
        data.removedCount
          ? `${data.removedCount} completed request clear ho gayi (Pending safe hain).`
          : 'Koi completed history nahi thi.',
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'History clear failed.');
    }
  }

  async function handleUpdateLeadStatus(leadId: string, status: LeadStatus) {
    setLeads((prev) =>
      prev.map((l) =>
        l.id === leadId ? { ...l, status, updatedAt: new Date().toISOString() } : l,
      ),
    );
    await authFetch(`/api/bot/leads/${encodeURIComponent(leadId)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status }),
    }).catch(() => {});

    if (user) {
      void updateLeadStatusInFirestore(user.uid, leadId, status).catch(() => {});
    }
    showToast('Lead stage updated.');
  }

  async function handleSignIn() {
    try {
      await signInWithGoogle();
      showToast('Signed in — cloud backup active.');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Sign-in cancelled.');
    }
  }

  async function handleSignOut() {
    await signOutUser();
    showToast('Signed out.');
  }

  const pendingPayments = payments.filter((p) => p.status === 'pending');
  const scannerUrl = `/api/bot/scanner?v=${scannerVersion}`;

  const sidebarContent = (
    <div className="flex flex-col h-full bg-[#F1F5F9] border-r border-slate-200">
      <div className="h-16 px-5 border-b border-slate-200 flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <BotAvatar name={config.profile.botName} size="sm" />
          <span className="text-sm font-bold tracking-tight text-slate-900 whitespace-nowrap truncate">
            PredictorBot
          </span>
        </div>
        <button
          type="button"
          onClick={() => setMobileMenuOpen(false)}
          className="lg:hidden p-1.5 text-slate-500 hover:text-slate-900 rounded-md"
          aria-label="Close navigation"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <nav className="flex-1 px-3 py-4 space-y-1 overflow-y-auto" aria-label="Workspace navigation">
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const active = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                setActiveTab(item.id);
                setMobileMenuOpen(false);
              }}
              className={`w-full flex items-center justify-between gap-2.5 px-3 py-2.5 rounded-lg text-left transition-colors ${
                active
                  ? 'bg-white text-slate-900 border border-slate-200/90 font-semibold'
                  : 'text-slate-600 hover:text-slate-900 hover:bg-slate-200/50 font-medium border border-transparent'
              }`}
            >
              <span className="flex items-center gap-2.5 min-w-0">
                <Icon
                  className={`w-4 h-4 shrink-0 ${
                    active ? 'text-[#0284C7]' : 'text-slate-500'
                  }`}
                />
                <span className="text-sm truncate whitespace-nowrap">{item.label}</span>
              </span>
              {item.id === 'approvals' && pendingPayments.length > 0 && (
                <span className="text-xs font-semibold font-mono tabular-nums text-[#D97706]">
                  {pendingPayments.length}
                </span>
              )}
              {item.id === 'leads' && leads.length > 0 && (
                <span className="text-xs font-mono tabular-nums text-slate-500">
                  {leads.length}
                </span>
              )}
            </button>
          );
        })}
      </nav>

      <div className="p-4 border-t border-slate-200 space-y-3">
        <div className="text-xs text-slate-600 space-y-0.5">
          <p className="font-medium text-slate-800">
            {botStatus?.connected ? 'Telegram Bot Connected' : 'Human AI Seller Ready'}
          </p>
          <p className="text-[11px] text-slate-500 truncate">
            {botStatus?.connected
              ? botStatus.botUsername ?? 'Live polling active'
              : 'Zero menus · QR + Approval'}
          </p>
        </div>

        {authReady && (
          <div className="pt-2 border-t border-slate-200/80">
            {user ? (
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-xs font-medium text-slate-900 truncate">
                    {user.displayName || 'Owner Account'}
                  </p>
                  <p className="text-[11px] text-slate-500 truncate">{user.email}</p>
                </div>
                <button
                  type="button"
                  onClick={() => void handleSignOut()}
                  className="p-1.5 text-slate-500 hover:text-slate-900 hover:bg-slate-200/60 rounded-md shrink-0"
                  title="Sign out"
                  aria-label="Sign out"
                >
                  <LogOut className="w-4 h-4" />
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => void handleSignIn()}
                className="w-full inline-flex items-center justify-center gap-2 px-3 py-2 text-xs font-medium text-slate-700 bg-white hover:bg-slate-50 border border-slate-200 rounded-lg transition-colors whitespace-nowrap"
              >
                <LogIn className="w-3.5 h-3.5 text-[#0284C7]" />
                Sign In to Cloud Save
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-[#F8FAFC] flex">
      <aside className="hidden lg:block w-64 shrink-0 sticky top-0 h-screen">
        {sidebarContent}
      </aside>

      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-slate-900/40"
            onClick={() => setMobileMenuOpen(false)}
          />
          <div className="relative w-64 max-w-[82vw] h-full z-10">{sidebarContent}</div>
        </div>
      )}

      <div className="flex-1 min-w-0 flex flex-col">
        <header className="h-16 px-4 sm:px-6 lg:px-8 bg-white border-b border-slate-200 sticky top-0 z-30 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden p-2 -ml-2 text-slate-600 hover:text-slate-900 rounded-md"
              aria-label="Open menu"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="flex items-center gap-2 text-sm min-w-0">
              <span className="text-slate-500 hidden sm:inline whitespace-nowrap">
                {config.profile.productName}
              </span>
              <span className="text-slate-300 hidden sm:inline" aria-hidden="true">
                /
              </span>
              <h1 className="font-semibold text-slate-900 truncate whitespace-nowrap">
                {TAB_TITLES[activeTab]}
              </h1>
            </div>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={() => void handleSyncAndSave()}
              disabled={syncing}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-800 bg-white hover:bg-slate-50 border border-slate-200 rounded-lg transition-colors whitespace-nowrap shrink-0 disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${syncing ? 'animate-spin' : ''}`} />
              {syncing ? 'Syncing...' : hasUnsavedChanges ? 'Save & Sync Bot' : 'Sync Bot'}
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('deploy')}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-[#0284C7] hover:bg-[#0369A1] rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              <Code2 className="w-3.5 h-3.5" />
              Get Bot Code
            </button>
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-[1320px] w-full mx-auto">
          {activeTab === 'simulator' && (
            <SimulatorView
              config={config}
              pendingPayments={pendingPayments}
              onUpdateProfile={handleUpdateProfile}
              onLeadCaptured={handleLeadCaptured}
              onPaymentCreated={handlePaymentCreated}
              onReviewPayment={handleReviewPayment}
            />
          )}

          {activeTab === 'training' && (
            <TrainingView
              config={config}
              behaviorRules={behaviorRules}
              logs={trainingLogs}
              onUpdateProfile={handleUpdateProfile}
              onUpdateBehaviorRules={handleUpdateBehaviorRules}
              onAiTrainerApplied={handleAiTrainerApplied}
              onSaveRulesNow={handleSyncAndSave}
              onNotify={showToast}
            />
          )}

          {activeTab === 'broadcast' && (
            <BroadcastView
              leads={leads}
              ownerChatConfigured={Boolean(botStatus?.ownerChatConfigured)}
              onNotify={showToast}
            />
          )}

          {activeTab === 'approvals' && (
            <ApprovalsView
              payments={payments}
              loading={paymentsLoading}
              onRefresh={() => void fetchPayments()}
              onClearHistory={handleClearPaymentHistory}
              onReview={async (id, decision) => {
                await handleReviewPayment(id, decision);
              }}
              onGoToSimulator={() => setActiveTab('simulator')}
            />
          )}

          {activeTab === 'pricing' && (
            <PricingView
              profile={config.profile}
              plans={config.plans}
              scannerUrl={scannerUrl}
              hasCustomScanner={Boolean(botStatus?.hasCustomScanner)}
              onUpdateProfile={handleUpdateProfile}
              onAddPlan={handleAddPlan}
              onUpdatePlan={handleUpdatePlan}
              onDeletePlan={handleDeletePlan}
              onUploadScanner={handleUploadScanner}
              onResetScanner={handleResetScanner}
            />
          )}

          {activeTab === 'doubts' && (
            <DoubtsView
              profile={config.profile}
              doubts={config.doubts}
              onUpdateProfile={handleUpdateProfile}
              onAddDoubt={handleAddDoubt}
              onUpdateDoubt={handleUpdateDoubt}
              onDeleteDoubt={handleDeleteDoubt}
            />
          )}

          {activeTab === 'leads' && (
            <LeadsView
              leads={leads}
              loading={leadsLoading}
              onRefresh={() => void fetchRuntimeLeads()}
              onUpdateStatus={(id, st) => void handleUpdateLeadStatus(id, st)}
              onLeadUpdated={handleLeadCaptured}
              onNotify={showToast}
              onGoToSimulator={() => setActiveTab('simulator')}
            />
          )}

          {activeTab === 'deploy' && (
            <DeployCodeView
              config={config}
              status={botStatus}
              onRefreshStatus={() => void fetchServerStatus()}
              onNotify={showToast}
            />
          )}
        </main>
      </div>

      {toast && (
        <div
          role="status"
          className="fixed bottom-5 right-5 z-50 bg-[#0F172A] text-white text-xs font-medium px-4 py-2.5 rounded-lg shadow-lg flex items-center gap-2"
        >
          <Check className="w-3.5 h-3.5 text-[#16A34A]" />
          <span>{toast}</span>
        </div>
      )}
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <StudioWorkspace />
    </ErrorBoundary>
  );
}
