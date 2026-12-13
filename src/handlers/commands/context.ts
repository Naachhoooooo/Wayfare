import { ActionsRepo } from "../../db/actions";
import { BudgetsRepo } from "../../db/budgets";
import { EventsRepo } from "../../db/events";
import { IousRepo } from "../../db/ious";
import { LedgerRepo } from "../../db/ledger";
import { MirrorsRepo } from "../../db/mirrors";
import { RemindersRepo } from "../../db/reminders";
import { SettlementsRepo } from "../../db/settlements";
import { UsersRepo } from "../../db/users";
import { WorkspaceRepo } from "../../db/workspace";
import { TelegramClient } from "../../services/telegram";
import { Env } from "../../types/env";
import { UserRecord, WorkspaceConfig } from "../../types/domain";
import { TelegramMessage } from "../../types/telegram";

export interface CommandRepos {
  users: UsersRepo;
  events: EventsRepo;
  ledger: LedgerRepo;
  settlements: SettlementsRepo;
  actions: ActionsRepo;
  reminders: RemindersRepo;
  mirrors: MirrorsRepo;
  budgets: BudgetsRepo;
  ious: IousRepo;
  wsRepo: WorkspaceRepo;
}

export interface OwnerCommandContext {
  msg: TelegramMessage;
  cmd: string;
  args: string[];
  threadId?: number;
  env: Env;
  tg: TelegramClient;
  ctx: ExecutionContext;
  ws: WorkspaceConfig;
  actor: UserRecord;
  actorLabel: string;
  repos: CommandRepos;
}
