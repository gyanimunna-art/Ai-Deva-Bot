import { initializeApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  signInWithPopup,
  signOut,
  type User,
} from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocFromServer,
  getDocs,
  getFirestore,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
  type Timestamp,
} from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';
import { DEFAULT_BOT_CONFIG } from '../data/defaultBotConfig.ts';
import type {
  BotBehaviorRules,
  BotConfigPayload,
  BotProfile,
  CustomerDoubt,
  CustomerLead,
  LeadStatus,
  PricingPlan,
} from '../types/bot.ts';

const app = initializeApp(firebaseConfig);
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
export const auth = getAuth(app);
const googleProvider = new GoogleAuthProvider();

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null,
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

async function testConnection() {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
  }
}

void testConnection();

export async function signInWithGoogle(): Promise<User> {
  const result = await signInWithPopup(auth, googleProvider);
  return result.user;
}

export async function signOutUser(): Promise<void> {
  await signOut(auth);
}

function clampString(value: string, maxLen: number, fallback = ''): string {
  const trimmed = (value ?? '').trim();
  if (!trimmed) return fallback;
  return trimmed.slice(0, maxLen);
}

function sanitizeId(raw: string): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 100);
  return cleaned || `id_${Date.now()}`;
}

function formatTimestamp(ts: unknown): string {
  if (ts && typeof ts === 'object' && 'toDate' in ts && typeof (ts as Timestamp).toDate === 'function') {
    return (ts as Timestamp).toDate().toISOString();
  }
  if (typeof ts === 'string') return ts;
  return new Date().toISOString();
}

export async function loadOwnerBotWorkspace(uid: string): Promise<{
  config: BotConfigPayload | null;
  leads: CustomerLead[];
  behaviorRules: BotBehaviorRules | null;
  customScannerDataUrl: string;
}> {
  const profilePath = `botProfiles/${uid}`;
  try {
    const profileSnap = await getDoc(doc(db, 'botProfiles', uid));
    if (!profileSnap.exists()) {
      return { config: null, leads: [], behaviorRules: null, customScannerDataUrl: '' };
    }

    const pData = profileSnap.data();
    const def = DEFAULT_BOT_CONFIG.profile;
    const profile: BotProfile = {
      botName: String(pData.botName ?? def.botName),
      productName: String(pData.productName ?? def.productName),
      welcomeMessage: String(pData.welcomeMessage ?? def.welcomeMessage),
      replyLanguage: (pData.replyLanguage as BotProfile['replyLanguage']) || 'hinglish',
      salesTone: (pData.salesTone as BotProfile['salesTone']) || 'friendly',
      ownerPersona: String(pData.ownerPersona ?? def.ownerPersona),
      discountPolicy: String(pData.discountPolicy ?? def.discountPolicy),
      upiId: String(pData.upiId ?? def.upiId),
      paymentInstructions: String(pData.paymentInstructions ?? def.paymentInstructions),
      appDownloadUrl: String(pData.appDownloadUrl ?? def.appDownloadUrl),
      appDeliveryMessage: String(pData.appDeliveryMessage ?? def.appDeliveryMessage),
      ownerTelegramHandle: String(pData.ownerTelegramHandle ?? def.ownerTelegramHandle),
      guardrails: String(pData.guardrails ?? def.guardrails),
      trainingNotes: String(pData.trainingNotes ?? def.trainingNotes),
    };

    const plansQuery = query(
      collection(db, 'botProfiles', uid, 'plans'),
      where('ownerId', '==', uid),
      orderBy('sortOrder', 'asc'),
      limit(30),
    );
    const plansSnap = await getDocs(plansQuery);
    const plans: PricingPlan[] = plansSnap.docs.map((d) => {
      const data = d.data();
      return {
        id: d.id,
        title: String(data.title ?? ''),
        targetAudience: String(data.targetAudience ?? ''),
        duration: String(data.duration ?? ''),
        priceInr: Number(data.priceInr ?? 0),
        features: Array.isArray(data.features) ? data.features.map(String) : [],
        highlighted: Boolean(data.highlighted),
        active: Boolean(data.active),
        sortOrder: Number(data.sortOrder ?? 0),
      };
    });

    const doubtsQuery = query(
      collection(db, 'botProfiles', uid, 'doubts'),
      where('ownerId', '==', uid),
      limit(60),
    );
    const doubtsSnap = await getDocs(doubtsQuery);
    const doubts: CustomerDoubt[] = doubtsSnap.docs.map((d) => {
      const data = d.data();
      return {
        id: d.id,
        category: (data.category as CustomerDoubt['category']) || 'working',
        question: String(data.question ?? ''),
        answer: String(data.answer ?? ''),
        active: Boolean(data.active),
      };
    });

    const leadsQuery = query(
      collection(db, 'botProfiles', uid, 'leads'),
      where('ownerId', '==', uid),
      orderBy('updatedAt', 'desc'),
      limit(500),
    );
    const leadsSnap = await getDocs(leadsQuery);
    const leads: CustomerLead[] = leadsSnap.docs.map((d) => {
      const data = d.data();
      return {
        id: d.id,
        customerName: String(data.customerName ?? 'Customer'),
        customerHandle: String(data.customerHandle ?? '@customer'),
        channel: (data.channel as CustomerLead['channel']) || 'simulator',
        interestedPlan: String(data.interestedPlan ?? ''),
        status: (data.status as LeadStatus) || 'new',
        lastMessage: String(data.lastMessage ?? ''),
        messageCount: Number(data.messageCount ?? 1),
        updatedAt: formatTimestamp(data.updatedAt),
        transcript: [],
      };
    });

    let loadedRules: BotBehaviorRules | null = null;
    let customScannerDataUrl = '';
    try {
      const settingsSnap = await getDoc(doc(db, 'botProfiles', uid, 'settings', 'default'));
      if (settingsSnap.exists()) {
        const sData = settingsSnap.data();
        loadedRules = {
          singlePendingRequestOnly: Boolean(sData.singlePendingRequestOnly ?? true),
          requireUtrWithScreenshot: Boolean(sData.requireUtrWithScreenshot ?? true),
          autoReadScreenshotUtr: Boolean(sData.autoReadScreenshotUtr ?? true),
          utrDigitsRequired: Math.max(8, Math.min(20, Math.trunc(Number(sData.utrDigitsRequired ?? 12)))),
          trackApprovedCustomers: Boolean(sData.trackApprovedCustomers ?? true),
          antiTimepassGuard: Boolean(sData.antiTimepassGuard ?? true),
          qrFollowUpEnabled: Boolean(sData.qrFollowUpEnabled ?? true),
          qrFollowUpDelayMinutes: Math.max(1, Math.min(1440, Math.trunc(Number(sData.qrFollowUpDelayMinutes ?? 30)))),
          postApprovalHostingGuide: String(sData.postApprovalHostingGuide ?? ''),
          postApprovalLicenseKeyGuide: String(sData.postApprovalLicenseKeyGuide ?? ''),
          customWorkflowRules: Array.isArray(sData.customWorkflowRules)
            ? sData.customWorkflowRules.map(String)
            : [],
        };
        if (typeof sData.customScannerDataUrl === 'string' && sData.customScannerDataUrl.startsWith('data:image/')) {
          customScannerDataUrl = sData.customScannerDataUrl;
        }
      }
    } catch {
      // ignore if settings doc not yet created
    }

    return {
      config: { profile, plans, doubts },
      leads,
      behaviorRules: loadedRules,
      customScannerDataUrl,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, profilePath);
  }
}

export async function saveOwnerBotSettings(
  uid: string,
  rules: BotBehaviorRules,
  customScannerDataUrl?: string | null,
): Promise<void> {
  const settingsPath = `botProfiles/${uid}/settings/default`;
  try {
    const profileSnap = await getDoc(doc(db, 'botProfiles', uid));
    if (!profileSnap.exists()) return;

    const settingsRef = doc(db, 'botProfiles', uid, 'settings', 'default');
    const existingSnap = await getDoc(settingsRef);

    let nextScanner = existingSnap.exists()
      ? String(existingSnap.data().customScannerDataUrl ?? '')
      : '';
    if (typeof customScannerDataUrl === 'string') {
      if (customScannerDataUrl === '') {
        nextScanner = '';
      } else if (customScannerDataUrl.startsWith('data:image/') && customScannerDataUrl.length <= 440000) {
        nextScanner = customScannerDataUrl;
      }
    }

    const cleanCustomRules = (rules.customWorkflowRules ?? [])
      .map((r) => clampString(String(r), 300))
      .filter(Boolean)
      .slice(0, 25);

    const payload = {
      singlePendingRequestOnly: Boolean(rules.singlePendingRequestOnly),
      requireUtrWithScreenshot: Boolean(rules.requireUtrWithScreenshot),
      autoReadScreenshotUtr: Boolean(rules.autoReadScreenshotUtr),
      utrDigitsRequired: Math.max(8, Math.min(20, Math.trunc(Number(rules.utrDigitsRequired) || 12))),
      trackApprovedCustomers: Boolean(rules.trackApprovedCustomers),
      antiTimepassGuard: Boolean(rules.antiTimepassGuard),
      qrFollowUpEnabled: Boolean(rules.qrFollowUpEnabled),
      qrFollowUpDelayMinutes: Math.max(
        1,
        Math.min(1440, Math.trunc(Number(rules.qrFollowUpDelayMinutes) || 30)),
      ),
      postApprovalHostingGuide: clampString(rules.postApprovalHostingGuide ?? '', 2000, ''),
      postApprovalLicenseKeyGuide: clampString(rules.postApprovalLicenseKeyGuide ?? '', 2000, ''),
      customWorkflowRules: cleanCustomRules,
      customScannerDataUrl: nextScanner,
      updatedAt: serverTimestamp(),
    };

    if (existingSnap.exists()) {
      await updateDoc(settingsRef, payload);
    } else {
      await setDoc(settingsRef, {
        ownerId: uid,
        ...payload,
        createdAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, settingsPath);
  }
}

export async function saveOwnerBotConfig(
  uid: string,
  config: BotConfigPayload,
  removedPlanIds: string[] = [],
  removedDoubtIds: string[] = [],
): Promise<void> {
  const profilePath = `botProfiles/${uid}`;
  try {
    const profileRef = doc(db, 'botProfiles', uid);
    const existingProfile = await getDoc(profileRef);

    const profilePayload = {
      botName: clampString(config.profile.botName, 80, 'PredictorBot'),
      productName: clampString(config.profile.productName, 100, 'Predictor'),
      welcomeMessage: clampString(config.profile.welcomeMessage, 1000, 'Haan bhai bolo?'),
      replyLanguage: config.profile.replyLanguage,
      salesTone: config.profile.salesTone,
      ownerPersona: clampString(config.profile.ownerPersona, 800, ''),
      discountPolicy: clampString(config.profile.discountPolicy, 500, ''),
      upiId: clampString(config.profile.upiId, 100, ''),
      paymentInstructions: clampString(config.profile.paymentInstructions, 800, 'Scanner par pay karke screenshot bhej do.'),
      appDownloadUrl: clampString(config.profile.appDownloadUrl, 300, ''),
      appDeliveryMessage: clampString(config.profile.appDeliveryMessage, 1000, 'Payment approve ho gayi! Ye raha aapka app.'),
      ownerTelegramHandle: clampString(config.profile.ownerTelegramHandle, 64, '@support'),
      guardrails: clampString(config.profile.guardrails, 800, ''),
      trainingNotes: clampString(config.profile.trainingNotes, 2000, ''),
      updatedAt: serverTimestamp(),
    };

    if (existingProfile.exists()) {
      await updateDoc(profileRef, profilePayload);
    } else {
      await setDoc(profileRef, {
        ownerId: uid,
        ...profilePayload,
        createdAt: serverTimestamp(),
      });
    }

    const batch = writeBatch(db);

    for (const planId of removedPlanIds) {
      batch.delete(doc(db, 'botProfiles', uid, 'plans', sanitizeId(planId)));
    }
    for (const doubtId of removedDoubtIds) {
      batch.delete(doc(db, 'botProfiles', uid, 'doubts', sanitizeId(doubtId)));
    }

    const existingPlansSnap = await getDocs(
      query(collection(db, 'botProfiles', uid, 'plans'), where('ownerId', '==', uid), limit(50)),
    );
    const existingPlanIds = new Set(existingPlansSnap.docs.map((d) => d.id));

    for (let i = 0; i < config.plans.length; i++) {
      const plan = config.plans[i];
      const safePlanId = sanitizeId(plan.id);
      const ref = doc(db, 'botProfiles', uid, 'plans', safePlanId);
      const cleanFeatures = plan.features
        .map((f) => clampString(f, 140))
        .filter(Boolean)
        .slice(0, 8);

      const fields = {
        title: clampString(plan.title, 80, 'Plan'),
        targetAudience: clampString(plan.targetAudience, 100, 'All users'),
        duration: clampString(plan.duration, 40, '30 Days'),
        priceInr: Math.max(0, Math.min(10000000, Number(plan.priceInr) || 0)),
        features: cleanFeatures,
        highlighted: Boolean(plan.highlighted),
        active: Boolean(plan.active),
        sortOrder: Math.max(0, Math.min(1000, Math.trunc(plan.sortOrder ?? i + 1))),
        updatedAt: serverTimestamp(),
      };

      if (existingPlanIds.has(safePlanId)) {
        batch.update(ref, fields);
      } else {
        batch.set(ref, {
          ownerId: uid,
          ...fields,
          createdAt: serverTimestamp(),
        });
      }
    }

    const existingDoubtsSnap = await getDocs(
      query(collection(db, 'botProfiles', uid, 'doubts'), where('ownerId', '==', uid), limit(80)),
    );
    const existingDoubtIds = new Set(existingDoubtsSnap.docs.map((d) => d.id));

    for (const doubt of config.doubts) {
      const safeDoubtId = sanitizeId(doubt.id);
      const ref = doc(db, 'botProfiles', uid, 'doubts', safeDoubtId);
      const fields = {
        category: doubt.category,
        question: clampString(doubt.question, 240, 'Question'),
        answer: clampString(doubt.answer, 1200, 'Answer'),
        active: Boolean(doubt.active),
        updatedAt: serverTimestamp(),
      };

      if (existingDoubtIds.has(safeDoubtId)) {
        batch.update(ref, fields);
      } else {
        batch.set(ref, {
          ownerId: uid,
          ...fields,
          createdAt: serverTimestamp(),
        });
      }
    }

    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, profilePath);
  }
}

export async function saveLeadToFirestore(uid: string, lead: CustomerLead): Promise<void> {
  const safeLeadId = sanitizeId(lead.id);
  const path = `botProfiles/${uid}/leads/${safeLeadId}`;
  try {
    const profileRef = doc(db, 'botProfiles', uid);
    const profileSnap = await getDoc(profileRef);
    if (!profileSnap.exists()) return;

    const leadRef = doc(db, 'botProfiles', uid, 'leads', safeLeadId);
    const existingSnap = await getDoc(leadRef);

    if (existingSnap.exists()) {
      if (existingSnap.data().status === 'closed') return;
      await updateDoc(leadRef, {
        interestedPlan: clampString(lead.interestedPlan, 80, ''),
        status: lead.status,
        lastMessage: clampString(lead.lastMessage, 600, 'Message'),
        messageCount: Math.max(1, Math.min(10000, Math.trunc(lead.messageCount || 1))),
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(leadRef, {
        ownerId: uid,
        customerName: clampString(lead.customerName, 80, 'Customer'),
        customerHandle: clampString(lead.customerHandle, 80, '@customer'),
        channel: lead.channel,
        interestedPlan: clampString(lead.interestedPlan, 80, ''),
        status: lead.status,
        lastMessage: clampString(lead.lastMessage, 600, 'Message'),
        messageCount: Math.max(1, Math.min(10000, Math.trunc(lead.messageCount || 1))),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function updateLeadStatusInFirestore(
  uid: string,
  leadId: string,
  status: LeadStatus,
): Promise<void> {
  const safeLeadId = sanitizeId(leadId);
  const path = `botProfiles/${uid}/leads/${safeLeadId}`;
  try {
    await updateDoc(doc(db, 'botProfiles', uid, 'leads', safeLeadId), {
      status,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteLeadFromFirestore(uid: string, leadId: string): Promise<void> {
  const safeLeadId = sanitizeId(leadId);
  const path = `botProfiles/${uid}/leads/${safeLeadId}`;
  try {
    await deleteDoc(doc(db, 'botProfiles', uid, 'leads', safeLeadId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}
