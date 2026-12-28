export type ReplyLanguage = 'hinglish' | 'hindi' | 'english';
export type SalesTone = 'friendly' | 'professional' | 'direct';
export type DoubtCategory = 'working' | 'accuracy' | 'payment' | 'setup' | 'trust';
export type LeadStatus =
  | 'new'
  | 'doubt_resolved'
  | 'ready_to_buy'
  | 'payment_pending'
  | 'approved'
  | 'closed';
export type LeadChannel = 'telegram' | 'simulator';
export type PaymentRequestStatus = 'pending' | 'approved' | 'rejected';
export type BroadcastAudience =
  | 'all'
  | 'approved'
  | 'unpaid'
  | 'qr_unpaid'
  | 'proof_askers'
  | 'pending';

export interface BotProfile {
  botName: string;
  productName: string;
  welcomeMessage: string;
  replyLanguage: ReplyLanguage;
  salesTone: SalesTone;
  ownerPersona: string;
  discountPolicy: string;
  upiId: string;
  backupUpiId?: string;
  useBackupUpi?: boolean;
  paymentInstructions: string;
  appDownloadUrl: string;
  appDeliveryMessage: string;
  ownerTelegramHandle: string;
  paymentSupportAdminHandle?: string;
  guardrails: string;
  trainingNotes: string;
}

export interface PricingPlan {
  id: string;
  title: string;
  targetAudience: string;
  duration: string;
  priceInr: number;
  features: string[];
  highlighted: boolean;
  active: boolean;
  sortOrder: number;
}

export interface CustomerDoubt {
  id: string;
  category: DoubtCategory;
  question: string;
  answer: string;
  active: boolean;
}

export interface GameProofLink {
  id: string;
  gameName: string;
  proofUrl: string;
  active: boolean;
}

export interface TrainingSessionLog {
  id: string;
  source: 'voice' | 'video' | 'screenshot' | 'ai_trainer' | 'command';
  createdAt: string;
  transcriptOrSummary: string;
  learnedStyle: string;
  extractedCount: number;
}

export interface BotBehaviorRules {
  singlePendingRequestOnly: boolean;
  requireUtrWithScreenshot: boolean;
  autoReadScreenshotUtr: boolean;
  utrDigitsRequired: number;
  trackApprovedCustomers: boolean;
  antiTimepassGuard: boolean;
  qrFollowUpEnabled: boolean;
  qrFollowUpDelayMinutes: number;
  maintenanceMode?: boolean;
  maintenanceMessage?: string;
  dailyReportEnabled?: boolean;
  dailyReportHourIst?: number;
  proofFollowUpEnabled?: boolean;
  proofFollowUpDelayMinutes?: number;
  postApprovalHostingGuide: string;
  postApprovalLicenseKeyGuide: string;
  customWorkflowRules: string[];
}

export interface OfferCode {
  id: string;
  code: string;
  discountInr: number;
  maxUses: number;
  usedCount: number;
  expiresAt: string;
  active: boolean;
  note: string;
  createdAt: string;
}

export interface DailyAnalyticsBucket {
  dateIst: string;
  newCustomers: number;
  totalMessages: number;
  proofRequestsCount: number;
  proofGames: Record<string, number>;
  approvedPayments: number;
  rejectedPayments: number;
  pendingSubmitted: number;
  revenueInr: number;
  duplicateFraudBlocked: number;
  failedPaymentsForwarded: number;
  proofFollowUpsSent: number;
}

export interface FraudLockEntry {
  firstLeadId: string;
  customerName: string;
  requestId: string;
  status: string;
  recordedAt: string;
}

export interface FraudLockRegistry {
  utrs: Record<string, FraudLockEntry>;
  imageHashes: Record<string, FraudLockEntry>;
}

export interface PendingProofFollowUp {
  leadId: string;
  telegramChatId: number | null;
  channel: LeadChannel;
  customerName: string;
  gameName: string;
  proofDeliveredAt: string;
  dueAtMs: number;
  sent: boolean;
  cancelled: boolean;
}

export interface BotModifierPlanChange {
  action: 'add' | 'update' | 'delete' | 'deactivate';
  title: string;
  duration?: string;
  priceInr?: number;
  targetAudience?: string;
  active?: boolean;
}

export interface BotModifierResult {
  summary: string;
  transcriptOrSummary: string;
  learnedStyle: string;
  replaceTrainingNotes?: string;
  cleanStalePricesFromDoubts?: boolean;
  profilePatch: Partial<BotProfile>;
  behaviorPatch: Partial<BotBehaviorRules>;
  addedWorkflowRules: string[];
  replaceWorkflowRules?: string[];
  planChanges: BotModifierPlanChange[];
  extractedDoubts: Array<{
    category: DoubtCategory;
    question: string;
    answer: string;
  }>;
  changesSummary: string[];
  log: TrainingSessionLog;
  updatedConfig?: BotConfigPayload;
  updatedRules?: BotBehaviorRules;
}

export interface ChatTurn {
  id: string;
  role: 'customer' | 'bot';
  text: string;
  timestamp: string;
  imageUrl?: string;
  imageCaption?: string;
  attachmentType?: 'scanner' | 'payment_screenshot' | 'app_delivery' | 'voice_note';
  voiceTranscript?: string;
  paymentButton?: {
    label: string;
    url: string;
    upiUri: string;
    amount?: number;
    planTitle?: string;
  };
}

export interface PaymentApprovalRequest {
  id: string;
  leadId: string;
  telegramChatId: number | null;
  customerName: string;
  customerHandle: string;
  channel: LeadChannel;
  planTitle: string;
  amountInr: number | null;
  screenshotUrl: string;
  utrNumber: string;
  aiDetectedAmount?: string;
  aiPaymentDateTime?: string;
  aiPaymentApp?: string;
  aiPaymentVerified?: boolean;
  aiVerificationNote?: string;
  customerNote: string;
  status: PaymentRequestStatus;
  createdAt: string;
  reviewedAt: string | null;
}

export interface CustomerLead {
  id: string;
  customerName: string;
  customerHandle: string;
  channel: LeadChannel;
  telegramChatId?: number | null;
  interestedPlan: string;
  status: LeadStatus;
  lastMessage: string;
  messageCount: number;
  updatedAt: string;
  approvedAt?: string | null;
  scannerSentAt?: string | null;
  followUpCount?: number;
  spamWarnings?: number;
  isBlocked?: boolean;
  blockedUntil?: string | null;
  blockReason?: 'timepass' | 'payment_rejected_twice' | 'owner' | null;
  paymentRejections?: number;
  rejectionResetAt?: string | null;
  lastProofGame?: string;
  lastProofRequestedAt?: string | null;
  appliedOfferCode?: string;
  appliedDiscountInr?: number;
  banNote?: string;
  transcript: ChatTurn[];
}

export interface BroadcastLog {
  id: string;
  audience: BroadcastAudience;
  text: string;
  linkUrl: string;
  linkLabel: string;
  hasImage: boolean;
  recipientCount: number;
  sentCount: number;
  failedCount: number;
  testOnly: boolean;
  createdAt: string;
}

export interface BotConfigPayload {
  profile: BotProfile;
  plans: PricingPlan[];
  doubts: CustomerDoubt[];
}

export interface LiveBotStatus {
  tokenConfigured: boolean;
  ownerChatConfigured: boolean;
  connected: boolean;
  botUsername: string | null;
  botFirstName: string | null;
  lastError: string | null;
  handledTelegramMessages: number;
  handledVoiceMessages: number;
  syncedAt: string | null;
  hasCustomScanner: boolean;
  scannerUrl: string;
  webhookEnabled?: boolean;
  webhookUrl?: string | null;
  lastPollAt?: string | null;
  remotePersistenceEnabled?: boolean;
  lastCloudSaveAt?: string | null;
  lastCloudSaveError?: string | null;
  persistentDiskConfigured?: boolean;
  geminiKeyCount?: number;
  geminiActiveKeysCount?: number;
  geminiKeyVarNames?: string[];
  geminiKeySummary?: Array<{
    slot: number;
    varName: string;
    state: 'ready' | 'cooldown' | 'auth_error';
    note: string;
  }>;
}

export type ActiveTab =
  | 'simulator'
  | 'training'
  | 'broadcast'
  | 'approvals'
  | 'pricing'
  | 'doubts'
  | 'leads'
  | 'deploy';
