export type PaymentSource = "PERSONAL" | "KITTY";
export type PaymentMethod = "UPI" | "CASH" | "CARD";
export type KittyMethod = "UPI" | "CASH";
export type ApprovalStatus = "APPROVED" | "PENDING" | "REJECTED";
export type EventStatus = "ACTIVE" | "CLOSED" | "ARCHIVED";
export type ParticipantKind = "USER" | "VIRTUAL";
export type MirrorMode = "READ_ONLY" | "COLLAB";
export type ReceiptKind = "PHOTO" | "DOCUMENT";
export type SplitMode = "ALL" | "CUSTOM";
export type SettlementStatus = "OPEN" | "SETTLED" | "SUPERSEDED";
export type PendingActionType =
  | "CAP"
  | "WIPE"
  | "HARDWIPE"
  | "MIRROR_PAIR"
  | "RECEIPT_VERIFY"
  | "SHORTFALL"
  | "ADD_RETRO"
  | "UNDO_IOU_REPAY"
  | "UNDO_BUDGET"
  | "LEDGER_CREATE_PROMPT"
  | "LEDGER_BUDGET_PROMPT"
  | "LEDGER_ENTRY_PROMPT"
  | "LEDGER_IMPORT_CONFIRM"
  | "BAL_PROMPT"
  | "IOU_LENT_PROMPT"
  | "REM_MANUAL_PROMPT"
  | "TX_EDIT_PROMPT"
  | "TX_EDIT_APPROVE"
  | "AUDIT_UNDO";

export type Category =
  | "Food"
  | "Travel"
  | "Groceries"
  | "Stay"
  | "Bills"
  | "Health"
  | "Shopping"
  | "Leisure"
  | "General";

export type DraftScope = "PERSONAL" | "EVENT";
export type DraftStep = "AMOUNT" | "PURPOSE" | "METHOD";
export type ReminderCadenceHours = 0 | 24 | 72 | 168;

export interface TxDraftRecord {
  token: string;
  chat_id: string;
  thread_id: number;
  actor_telegram_id: number;
  scope: DraftScope;
  event_id: number | null;
  tracker_id?: number | null;
  step: DraftStep;
  amount_paise: number | null;
  purpose: string | null;
  category: Category | null;
  payment_source: PaymentSource;
  payment_method: PaymentMethod;
  already_paid?: number;
  draft_message_id: number | null;
  expires_at: number;
}

export interface WorkspaceConfig {
  id: number;
  supergroup_id: string | null;
  topic_dashboard: number | null;
  topic_personal: number | null;
  topic_receipts: number | null;
  topic_audit_log: number | null;
  topic_reminders: number | null;
  dashboard_message_id: number | null;
  dm_chat_id: string | null;
  dm_dashboard_message_id: number | null;
  bot_username: string | null;
  reminder_cadence_hours: ReminderCadenceHours;
  iou_reminders_enabled: number;
  reminders_settings_message_id: number | null;
}

export type TrackerStatus = "ACTIVE" | "ARCHIVED";
export type LedgerEntryKind = "EXPENSE" | "DEPOSIT" | "NOTE";
export type LedgerExpenseStatus = "PENDING" | "CLEARED";
export type LedgerEntryStatus = LedgerExpenseStatus | "DEPOSIT" | "NOTE";
export type LedgerEntryFilter = "ALL" | "PENDING" | "CLEARED" | "DEPOSIT";

export interface PersonalTrackerRecord {
  id: number;
  tag: string;
  name: string;
  thread_id: number | null;
  target_budget_paise: number;
  include_in_monthly: number;
  dashboard_message_id: number | null;
  status: TrackerStatus;
  created_at: string;
  updated_at: string;
}

export interface TrackerEntryRecord {
  id: string;
  expense_date: string;
  category: string;
  description: string;
  amount_paise: number;
  payment_method: string;
  has_receipt: boolean;
  kind?: LedgerEntryKind;
  ledger_status?: LedgerEntryStatus;
}

export interface TrackerSummary {
  tracker: PersonalTrackerRecord;
  totalPaise: number;
  thisMonthPaise: number;
  entryCount: number;
  firstDate: string | null;
  lastDate: string | null;
  recentEntries: TrackerEntryRecord[];
  clearedPaise?: number;
  clearedCount?: number;
  pendingPaise?: number;
  pendingCount?: number;
  depositedPaise?: number;
  depositCount?: number;
  noteCount?: number;
  netBalancePaise?: number;
  pendingVsDepositPaise?: number;
}

export type TrackerOverviewItem = PersonalTrackerRecord & {
  total_paise: number;
  entry_count: number;
  last_entry_date: string | null;
  deposited_paise?: number;
  pending_paise?: number;
  cleared_paise?: number;
};

export interface TrackerHistoryPage {
  tracker: PersonalTrackerRecord;
  entries: TrackerEntryRecord[];
  totalCount: number;
  totalPaise: number;
  page: number;
  totalPages: number;
  filter?: LedgerEntryFilter;
  depositedPaise?: number;
  clearedPaise?: number;
  pendingPaise?: number;
}

export interface UserRecord {
  id: number;
  telegram_id: number;
  username: string | null;
  first_name: string;
  reminder_opt_in: number;
}

export interface EventRecord {
  id: number;
  tag: string;
  name: string;
  thread_id: number;
  custodian_participant_id: number | null;
  target_budget_paise: number;
  ledger_version: number;
  status: EventStatus;
  last_kitty_alert_at: string | null;
  dashboard_message_id?: number | null;
}

export interface ParticipantRecord {
  id: number;
  event_id: number;
  kind: ParticipantKind;
  user_id: number | null;
  display_name: string;
  alias: string;
  mute_reminders: number;
  last_reminded_at: string | null;
  is_active: number;
}

export interface UnmappedGroupMember {
  user_id: number;
  telegram_id: number;
  username: string | null;
  first_name: string;
  seen_in_current_event: boolean;
  seen_in_event_tag: string | null;
}

export interface EventMirrorRecord {
  id: number;
  event_id: number;
  mirror_chat_id: string;
  mirror_title: string;
  mode: MirrorMode;
  is_active: number;
  is_paused?: number;
  last_notice_msg_id: number | null;
  last_notice_at: string | null;
  dashboard_message_id?: number | null;
}

export interface ParsedExpense {
  amountPaise: number;
  description: string;
  category: Category;
  tag?: string;
  payerAlias?: string;
  targetAliases: string[];
  excludePayer: boolean;
  paymentSource: PaymentSource;
  paymentMethod: PaymentMethod;
  alreadyPaid?: boolean;
  expenseDate: string;
  isExpenseCandidate: boolean;
  isAmbiguous: boolean;
}

export interface SplitAllocation {
  participantId: number;
  amountPaise: number;
}

export interface ParticipantNet {
  participantId: number;
  userId: number | null;
  kind: ParticipantKind;
  label: string;
  paidOutOfPocket: number;
  kittyDeposited: number;
  kittyHeldNet: number;
  totalShare: number;
  settledDelta: number;
  balance: number; // positive = creditor (owed), negative = debtor (owes)
}

export interface DebtTransfer {
  fromParticipantId: number;
  fromLabel: string;
  toParticipantId: number;
  toLabel: string;
  amountPaise: number;
}

export interface SettlementRecord {
  id: string;
  event_id: number;
  event_tag: string;
  from_participant_id: number;
  from_label: string;
  to_participant_id: number;
  to_label: string;
  amount_paise: number;
  status: SettlementStatus;
  is_muted: number;
  ledger_version: number;
  settled_at: string | null;
  created_at: string;
}

export interface PoolSummary {
  eventId: number;
  tag: string;
  custodianName: string;
  memberNames: string[];
  targetBudget: number;
  totalDeposited: number;
  depositedUpi: number;
  depositedCash: number;
  totalSpent: number;
  kittySpent: number;
  kittySpentUpi: number;
  kittySpentCash: number;
  upiLeft: number;
  cashLeft: number;
  remainingLiquidity: number;
  ledgerVersion: number;
}

export interface EventStats {
  txCount: number;
  txTotalPaise: number;
  depositCount: number;
  swapCount: number;
  settlementCount: number;
}

export interface PendingActionRecord {
  token: string;
  action_type: PendingActionType;
  actor_telegram_id: number;
  payload_json: string;
  expires_at: number;
}

export interface MonthlyBudgetRecord {
  year_month: string;
  pocket_paise: number;
  spend_cap_paise: number;
}

export interface CategoryBudgetRecord {
  year_month: string;
  category: Category;
  cap_paise: number;
  warned_80: number;
  warned_100: number;
}

export type IouStatus = "OPEN" | "SETTLED" | "VOID";

export interface PersonalIouRecord {
  id: string;
  person_key: string;
  person_label: string;
  amount_paise: number;
  paid_paise: number;
  payment_method: PaymentMethod;
  note: string;
  lent_date: string;
  status: IouStatus;
  settled_at: string | null;
  source_chat_id?: string | null;
  source_message_id?: number | null;
  created_at: string;
}

export interface IouPersonSummary {
  personKey: string;
  personLabel: string;
  remainingPaise: number;
  openCount: number;
}

export interface IouRepaymentSnapshot {
  id: string;
  paid_paise: number;
  status: IouStatus;
  settled_at: string | null;
}

export interface BalanceCreditRecord {
  id: string;
  year_month: string;
  amount_paise: number;
  payment_method: PaymentMethod;
  note: string;
  credit_date: string;
  is_active: number;
  source_chat_id: string | null;
  source_message_id: number | null;
  created_at: string;
}
