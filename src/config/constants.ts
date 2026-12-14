export const CONFIRM_TTL_SECONDS = 60;
export const MIRROR_PAIR_TTL_SECONDS = 120;
export const DRAFT_TTL_SECONDS = 1800;            // 30m
export const RECEIPT_VERIFY_TTL_SECONDS = 86_400; // 24h
export const UNDO_TTL_SECONDS = 86_400;           // 24h
export const SHORTFALL_TTL_SECONDS = 3_600;       // 1h
export const REMINDER_COOLDOWN_HOURS = 72;
export const MIRROR_RECEIPT_DEDUP_SECONDS = 60;
export const LOW_KITTY_BURN_THRESHOLD = 0.8;
export const PROCESSED_UPDATE_RETENTION_HOURS = 48;
export const AUDIT_LOG_RETENTION_DAYS = 90;
export const DEFAULT_ALLOWED_PARITY_PAISE = 100; // ₹1.00 small rounding parity tolerance
export const SETTLEMENTS_PAGE_SIZE = 5;
export const IOU_PAGE_SIZE = 5;

// Telegram createForumTopic fixed allowed RGB icon colors
export const TOPIC_COLORS = {
  BLUE: 7322096,
  YELLOW: 16766590,
  VIOLET: 13338331,
  GREEN: 9367192,
  ROSE: 16749490,
  RED: 16478047,
} as const;

// High-signal audit actions that trigger sounded notifications in Audit Log
export const SOUNDED_AUDIT_ACTIONS = new Set<string>([
  "TX_UNDO",
  "TX_RESTORE",
  "TX_APPROVE",
  "TX_REJECT",
  "DEPOSIT",
  "DEPOSIT_UNDO",
  "DEPOSIT_RESTORE",
  "KITTY_SWAP",
  "KITTY_SWAP_UNDO",
  "KITTY_SWAP_RESTORE",
  "POOL_SWAP",
  "POOL_SWAP_UNDO",
  "CAP_CHANGE",
  "BUDGET_CHANGE",
  "CAP_UNDO",
  "BUDGET_UNDO",
  "CAP_RESTORE",
  "MEMBER_REMOVE",
  "MEMBER_MERGE",
  "MEMBER_RETRO_SPLIT",
  "SETTLE_PAID",
  "SETTLE_UNDO",
  "SOFT_WIPE",
  "WIPE_RESTORE",
  "HARD_WIPE",
  "MIRROR_LINK",
  "MIRROR_MODE",
  "MIRROR_UNLINK",
  "SHORTFALL_SPLIT",
  "BUDGET_ALERT",
  "LOW_KITTY_ALERT",
  "IOU_ADD",
  "IOU_REPAY",
  "IOU_REPAY_UNDO",
  "IOU_UNDO",
  "IOU_RESTORE",
  "BAL_ADD",
  "BAL_UNDO",
  "BAL_RESTORE",
  "POCKET_CHANGE",
  "MIRROR_PAUSE",
  "TX_EDIT_APPROVE",
  "TX_EDIT_REJECT",
  "TRACKER_DETACH",
  "TRACKER_DELETE",
  "TRACKER_IMPORT",
  "TRACKER_ENTRY_DEL",
]);

// All callback_data prefixes strictly <= 64 bytes when combined with 8-char IDs
export const CB = {
  // Dashboard, Personal Views, Two-Tier Help, Re-check & Budget Undo
  DASH_REF: "d:ref",
  DASH_MONTH: "d:mo",
  DASH_TRIPS: "d:tr",
  DASH_OWED: "d:ow",
  DASH_CSV: "d:csv",
  VIEW_TODAY: "v:td",
  VIEW_WEEK: "v:wk",
  VIEW_MONTH: "v:mo",
  OPEN_HELP: "nv:hlp",
  OPEN_HELP_FULL: "nv:hlf",
  NAV_HOME: "nv:hm",
  BAL_HUB: "bl:hb",
  BAL_SET_POCKET: "bl:pk",
  BAL_ADD_CREDIT: "bl:ad",
  BAL_SET_BUDGET: "bl:bg",
  BAL_SET_CAT: "bl:ct",
  PROMPT_CANCEL: "pr:cn:",
  AUD_UNDO: "au:un:",
  CFG_RECHECK: "cfg:ck:",
  CFG_VIEW: "cfg:vw",
  CFG_VERIFY: "cfg:vf",
  CFG_REPIN: "cfg:rp",
  CFG_NUDGE: "cfg:nd",
  CFG_REMINDERS: "cfg:rm",
  CFG_RELINK: "cfg:rl",
  BUDGET_UNDO: "bg:un:",

  // Transaction inline controls (Owner private vault)
  TX_CAT_OPEN: "tx:co:",       // tx:co:TX-XXXXXXXX (17B)
  TX_CAT_SET: "tx:cs:",        // tx:cs:TX-XXXXXXXX:Food (22-27B)
  TX_CAT_BACK: "tx:cb:",       // tx:cb:TX-XXXXXXXX
  TX_METHOD: "tx:mt:",         // tx:mt:TX-XXXXXXXX
  TX_PAYER_CYC: "tx:pc:",      // tx:pc:TX-XXXXXXXX
  TX_PAYER_SET: "tx:ps:",      // tx:ps:TX-XXXXXXXX:<pid>
  TX_SOURCE: "tx:sr:",         // tx:sr:TX-XXXXXXXX
  TX_SPLIT: "tx:sp:",          // tx:sp:TX-XXXXXXXX
  TX_UNDO: "tx:un:",           // tx:un:TX-XXXXXXXX
  TX_RESTORE: "tx:re:",        // tx:re:TX-XXXXXXXX
  TX_APPROVE: "tx:ap:",        // tx:ap:TX-XXXXXXXX
  TX_REJECT: "tx:rj:",         // tx:rj:TX-XXXXXXXX
  TX_TRK_OPEN: "tx:lo:",       // tx:lo:TX-XXXXXXXX (Open Ledger routing picker on personal slip)
  TX_TRK_SET: "tx:ls:",        // tx:ls:TX-XXXXXXXX:<trackerId|0> (Assign or unlink ledger)
  TX_TRK_BACK: "tx:lb:",       // tx:lb:TX-XXXXXXXX (Return from Ledger routing picker)
  TX_PAID_TOGGLE: "tx:pd:",    // tx:pd:TX-XXXXXXXX (Toggle Already Paid on personal slip)
  TX_EDIT_OPEN: "tx:eo:",      // tx:eo:TX-XXXXXXXX (Open edit menu on event slip)
  TX_EDIT_FIELD: "tx:ef:",     // tx:ef:TX-XXXXXXXX:<A|N|C> (Edit Amount/Note/Category)
  TX_EDIT_CAT: "tx:ec:",       // tx:ec:TX-XXXXXXXX:<Cat> (Apply/request category edit)
  TX_EDIT_APPROVE: "tx:ea:",   // tx:ea:<token> (Approve member edit request)
  TX_EDIT_REJECT: "tx:er:",    // tx:er:<token> (Decline member edit request)
  TX_EDIT_CANCEL: "tx:ex:",    // tx:ex:<token> (Cancel pending member edit request)

  // Kitty Deposits & Swaps
  DEP_METHOD: "dp:mt:",        // dp:mt:DEP-XXXXXXXX
  DEP_UNDO: "dp:un:",          // dp:un:DEP-XXXXXXXX
  DEP_RESTORE: "dp:re:",       // dp:re:DEP-XXXXXXXX
  SWP_UNDO: "sw:un:",          // sw:un:SWP-XXXXXXXX
  SWP_RESTORE: "sw:re:",       // sw:re:SWP-XXXXXXXX

  // Budget Cap Adjustments
  ADJ_UNDO: "aj:un:",          // aj:un:ADJ-XXXXXXXX
  ADJ_RESTORE: "aj:re:",       // aj:re:ADJ-XXXXXXXX

  // Shortfall resolution (M36)
  SF_SPLIT: "sf:sp:",          // sf:sp:<token>:<pid>
  SF_PICK: "sf:pk:",           // sf:pk:<token>
  SF_DEP_PICK: "sf:dp:",       // sf:dp:<token>
  SF_DEP_EXEC: "sf:de:",       // sf:de:<token>:<pid>
  SF_KEEP: "sf:kp:",           // sf:kp:<token>

  // 3-Level Event Navigation & Per-Transfer Settlement Cards
  NAV_POOL: "nv:pl:",          // nv:pl:<eventId>
  NAV_MEMBERS: "nv:mb:",       // nv:mb:<eventId>
  NAV_SETTLE: "nv:st:",        // nv:st:<eventId>
  NAV_SPLIT: "nv:dt:",         // nv:dt:SET-XXXXXXXX
  REF_POOL: "rf:pl:",          // rf:pl:<eventId>
  REF_SETTLE: "rf:st:",        // rf:st:<eventId>
  TRIP_REPORT: "tr:rp:",       // tr:rp:<eventId>
  TRIP_CSV: "tr:csv:",         // tr:csv:<eventId>
  SET_LIST: "st:ls:",          // st:ls:<eventId>:<page> (paginated pending settlements)
  SET_VIEW: "st:vw:",          // st:vw:SET-XXXXXXXX:<page> (open settlement card in place)
  SET_PAGE_NOOP: "st:pg",      // non-responsive page number indicator button
  SET_MUTE: "st:mt:",          // st:mt:SET-XXXXXXXX[:<page>] (toggle per-settlement mute)
  PAY: "st:py:",               // st:py:SET-XXXXXXXX[:<page>] (OWNER ONLY)
  UNDO_SET: "st:un:",          // st:un:SET-XXXXXXXX[:<page>] (OWNER ONLY)
  REMIND_SET: "st:rm:",        // st:rm:SET-XXXXXXXX

  // Members panel & retroactive split prompt
  MEM_REF: "mb:rf:",           // mb:rf:<eventId>
  MEM_RETRO_YES: "mb:ry:",     // mb:ry:<token>
  MEM_RETRO_NO: "mb:rn:",      // mb:rn:<token>

  // Mirror & Event Group
  MIR_HUB: "mr:hb",            // Mirror Manager hub (all events)
  MIR_VIEW: "mr:vw:",          // mr:vw:<eventId> (Open event mirror control panel)
  MIR_LINK_START: "mr:lk:",    // mr:lk:<eventId> (Start link flow for unlinked event)
  MIR_PAUSE: "mr:pz:",         // mr:pz:<eventId> (Pause / Resume live mirroring)
  MIR_UNLINK_CONFIRM: "mr:uc:",// mr:uc:<eventId> (Confirm unlink & leave group)
  MIR_PMODE: "mr:pm:",         // mr:pm:MIR-XXXXXXXX (Pre-link mode toggle on M37)
  MIR_MODE: "mr:md:",          // mr:md:<eventId>    (Post-link mode toggle on M37B)
  MIR_POST: "mr:ps:",          // mr:ps:<eventId>    (Post live summary)
  MIR_TEST: "mr:ts:",          // mr:ts:<eventId>    (Test live Event Group connection)
  MIR_UNLINK: "mr:ul:",        // mr:ul:<eventId>    (Unlink & leave group)

  // Receipts
  RCPT_SHOW: "rc:sh:",         // rc:sh:TX-XXXXXXXX  (Event Group smart receipt)
  RCPT_CLOSE: "rc:cl",         // rc:cl              (Close Event Group pop-up)
  RCPT_APPROVE: "rc:ap:",      // rc:ap:<token>      (M41 Approve)
  RCPT_REJECT: "rc:rj:",       // rc:rj:<token>      (M41 Reject)

  // Confirm / Cancel / Topic / Reminders
  CONFIRM: "cf:",              // cf:<token>
  CANCEL: "cn:",               // cn:<token>
  UNDO_WIPE: "wp:re:",         // wp:re:<eventId>
  EVT_JOIN: "ev:jn:",          // ev:jn:<threadId>
  EVT_CAP: "ev:cp:",           // ev:cp:<threadId>:<paise>
  EVT_AS_TRACKER: "ev:tr:",    // ev:tr:<threadId> (Switch #Topic to Solo Personal Tracker)
  EVT_UNTRACK: "ev:un:",       // ev:un:<threadId>
  OPT_OFF: "op:off",
  OPT_ON: "op:on",
  REM_CLEAR: "rm:cl:",         // rm:cl:<remId>
  REM_SNOOZE: "rm:sn:",        // rm:sn:<remId> | rm:sn:I:<iouId>
  REM_IOU_PAID: "rm:ip:",      // rm:ip:<remId>:<iouId>
  REM_CADENCE: "rm:cd:",       // rm:cd:<0|24|72|168>
  REM_TOGGLE_SPLIT: "rm:ts",   // Toggle split nudges in Reminders Settings
  REM_TOGGLE_IOU: "rm:ti",     // Toggle periodic IOU reminders in Reminders Settings
  REM_PIN_SETTINGS: "rm:pn",   // Pin Reminders Settings panel inside #Reminders topic
  REM_RUN_NOW: "rm:rn",        // Trigger immediate check of due periodic reminders
  REM_NEW_MANUAL: "rm:nw",     // Start interactive manual reminder prompt

  // Personal IOUs ("Owed to You" — Person-first + Individual detail)
  IOU_NEW: "io:nw",            // Start interactive Record Lent prompt
  IOU_LIST: "io:ls:",          // io:ls:<page>
  IOU_PERSON: "io:pr:",        // io:pr:<personKey>:<page>
  IOU_PERSON_PAID: "io:pp:",   // io:pp:<personKey>:<page>
  IOU_PERSON_REMIND: "io:pm:", // io:pm:<personKey>
  IOU_VIEW: "io:vw:",          // io:vw:IOU-XXXXXXXX:<page>
  IOU_PAID: "io:pd:",          // io:pd:IOU-XXXXXXXX[:<page>]
  IOU_UNPAID: "io:up:",        // io:up:IOU-XXXXXXXX[:<page>]
  IOU_METHOD: "io:mt:",        // io:mt:IOU-XXXXXXXX
  IOU_UNDO: "io:un:",          // io:un:IOU-XXXXXXXX
  IOU_RESTORE: "io:re:",       // io:re:IOU-XXXXXXXX
  IOU_REMIND: "io:rm:",        // io:rm:IOU-XXXXXXXX
  IOU_REPAY_UNDO: "io:ur:",    // io:ur:ACT-XXXXXXXX
  IOU_PAGE_NOOP: "io:pg",      // non-responsive page number indicator

  // Personal Balance Credits (/addbal)
  BAL_METHOD: "bl:mt:",        // bl:mt:BAL-XXXXXXXX (18B)
  BAL_UNDO: "bl:un:",          // bl:un:BAL-XXXXXXXX (18B)
  BAL_RESTORE: "bl:re:",       // bl:re:BAL-XXXXXXXX (18B)

  // Long-Term Ledgers (/ledger & solo topics)
  TRK_LIST: "tk:ls",           // Open Long-Term Ledgers overview
  TRK_NEW: "tk:nw",            // Start interactive New Ledger prompt
  TRK_VIEW: "tk:vw:",          // tk:vw:<trackerId>
  TRK_REF: "tk:rf:",           // tk:rf:<trackerId>
  TRK_HIST: "tk:hs:",          // tk:hs:<trackerId>:<page> (Paginated lifetime history)
  TRK_HIST_NOOP: "tk:hp",      // Non-responsive history page indicator
  TRK_BUDGET_OPEN: "tk:bo:",   // tk:bo:<trackerId> (Open Ledger Budget sub-menu)
  TRK_BUDGET_SET: "tk:bs:",    // tk:bs:<trackerId>:<paise> (Preset or clear budget)
  TRK_BUDGET_CUSTOM: "tk:bc:", // tk:bc:<trackerId> (Start Custom Budget reply prompt)
  TRK_MONTHLY: "tk:mo:",       // tk:mo:<trackerId> (Toggle include in monthly spend)
  TRK_CSV: "tk:cv:",           // tk:cv:<trackerId> (Export lifetime ledger CSV)
  TRK_ARCH_CONFIRM: "tk:ac:",  // tk:ac:<trackerId> (Archive confirmation prompt)
  TRK_ARCHIVE: "tk:ar:",       // tk:ar:<trackerId> (Execute archive ledger)
  TRK_ARCH_LIST: "tk:al",      // Open Archived Ledgers overview
  TRK_ARCH_VIEW: "tk:av:",     // tk:av:<trackerId> (View archived ledger detail)
  TRK_RESTORE: "tk:rs:",       // tk:rs:<trackerId> (Restore archived ledger to ACTIVE)
  TRK_MANAGE: "tk:mg:",        // tk:mg:<trackerId> (Open Ledger Manage sub-menu)
  TRK_DETACH_CONFIRM: "tk:dc:",// tk:dc:<trackerId> (Confirm soft detach)
  TRK_DETACH: "tk:dt:",        // tk:dt:<trackerId> (Execute soft detach -> keep entries as Personal)
  TRK_DEL_CONFIRM: "tk:xc:",   // tk:xc:<trackerId> (Confirm permanent delete)
  TRK_DEL_KEEP: "tk:xk:",      // tk:xk:<trackerId> (Delete ledger, keep entries as Personal)
  TRK_DEL_ALL: "tk:xa:",       // tk:xa:<trackerId> (Delete ledger and archive its entries)
  TRK_PROMPT_CANCEL: "tk:px:", // tk:px:<token> (Cancel active create/budget/entry prompt)
  TRK_ADD_EXP: "tk:ae:",       // tk:ae:<trackerId> (Prompt to add expense(s) to ledger)
  TRK_ADD_DEP: "tk:ad:",       // tk:ad:<trackerId> (Prompt to add deposit to ledger)
  TRK_ADD_NOTE: "tk:an:",      // tk:an:<trackerId> (Prompt to add milestone note or paste multi-line)
  TRK_ENTRY_VIEW: "tk:ev:",    // tk:ev:<trackerId>:<entryId>:<page>:<filter> (Inspect individual entry)
  TRK_ENTRY_TOGGLE: "tk:et:",  // tk:et:<trackerId>:<txId>:<page>:<filter> (Toggle Pending <-> Cleared)
  TRK_ENTRY_DEL: "tk:ed:",     // tk:ed:<trackerId>:<entryId>:<page>:<filter> (Soft-delete entry)
  TRK_IMPORT_OK: "tk:io:",     // tk:io:<token> (Confirm multi-line ledger batch import)
  TRK_IMPORT_NO: "tk:ix:",     // tk:ix:<token> (Cancel multi-line ledger batch import)

  // Interactive 3-Step Transaction Wizard (Amount -> Purpose -> Payment Method)
  REC_START: "rc:go:",         // rc:go:P | rc:go:E:<eventId> | rc:go:T:<trackerId>
  DFT_CAT: "df:ct:",           // df:ct:DFT-XXXXXXXX:<Category> (23-28B)
  DFT_SAVE: "df:sv:",          // df:sv:DFT-XXXXXXXX:<PU|PC|PD|KU|KC> (21B)
  DFT_PAID_TOGGLE: "df:pd:",   // df:pd:DFT-XXXXXXXX (Toggle Already Paid on Step 3)
  DFT_BACK: "df:bk:",          // df:bk:DFT-XXXXXXXX (18B)
  DFT_CANCEL: "df:cn:",        // df:cn:DFT-XXXXXXXX (18B)
  DFT_TRK_OPEN: "df:lo:",      // df:lo:DFT-XXXXXXXX (Open Ledger picker on Step 3)
  DFT_TRK_SET: "df:ls:",       // df:ls:DFT-XXXXXXXX:<trackerId|0> (Select/unlink Ledger on Step 3)
  DFT_TRK_BACK: "df:lb:",      // df:lb:DFT-XXXXXXXX (Return from Step 3 Ledger picker)
} as const;

export const LEDGER_HISTORY_PAGE_SIZE = 6;
export const LEDGER_PROMPT_TTL_SECONDS = 600;
