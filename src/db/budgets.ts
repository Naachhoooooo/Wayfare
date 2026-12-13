import { Category, CategoryBudgetRecord, MonthlyBudgetRecord } from "../types/domain";

export class BudgetsRepo {
  constructor(private db: D1Database) {}

  // Auto-inherits the latest prior month's budget targets if current month has no explicit row yet
  async getMonthlyBudget(yearMonth: string): Promise<MonthlyBudgetRecord> {
    const exact = await this.db
      .prepare("SELECT year_month, pocket_paise, spend_cap_paise FROM monthly_budgets WHERE year_month = ?")
      .bind(yearMonth)
      .first<MonthlyBudgetRecord>();
    if (exact) return exact;

    const latest = await this.db
      .prepare(
        "SELECT year_month, pocket_paise, spend_cap_paise FROM monthly_budgets WHERE year_month < ? ORDER BY year_month DESC LIMIT 1"
      )
      .bind(yearMonth)
      .first<MonthlyBudgetRecord>();

    return {
      year_month: yearMonth,
      pocket_paise: latest?.pocket_paise ?? 0,
      spend_cap_paise: latest?.spend_cap_paise ?? 0,
    };
  }

  async setPocket(yearMonth: string, pocketPaise: number): Promise<MonthlyBudgetRecord> {
    const curr = await this.getMonthlyBudget(yearMonth);
    await this.db
      .prepare(
        `INSERT INTO monthly_budgets (year_month, pocket_paise, spend_cap_paise, updated_at)
         VALUES (?, ?, ?, CURRENT_TIMESTAMP)
         ON CONFLICT(year_month) DO UPDATE SET
           pocket_paise = excluded.pocket_paise,
           updated_at = CURRENT_TIMESTAMP`
      )
      .bind(yearMonth, pocketPaise, curr.spend_cap_paise)
      .run();
    return { year_month: yearMonth, pocket_paise: pocketPaise, spend_cap_paise: curr.spend_cap_paise };
  }

  async adjustPocket(yearMonth: string, deltaPaise: number): Promise<MonthlyBudgetRecord> {
    const curr = await this.getMonthlyBudget(yearMonth);
    const nextPocket = Math.max(0, curr.pocket_paise + deltaPaise);
    return this.setPocket(yearMonth, nextPocket);
  }

  async setSpendCap(yearMonth: string, spendCapPaise: number): Promise<MonthlyBudgetRecord> {
    const curr = await this.getMonthlyBudget(yearMonth);
    await this.db
      .prepare(
        `INSERT INTO monthly_budgets (year_month, pocket_paise, spend_cap_paise, updated_at)
         VALUES (?, ?, ?, CURRENT_TIMESTAMP)
         ON CONFLICT(year_month) DO UPDATE SET
           spend_cap_paise = excluded.spend_cap_paise,
           updated_at = CURRENT_TIMESTAMP`
      )
      .bind(yearMonth, curr.pocket_paise, spendCapPaise)
      .run();
    return { year_month: yearMonth, pocket_paise: curr.pocket_paise, spend_cap_paise: spendCapPaise };
  }

  async setCategoryCap(yearMonth: string, category: Category, capPaise: number): Promise<void> {
    await this.db
      .prepare(
        `INSERT INTO category_budgets (year_month, category, cap_paise, warned_80, warned_100)
         VALUES (?, ?, ?, 0, 0)
         ON CONFLICT(year_month, category) DO UPDATE SET
           cap_paise = excluded.cap_paise,
           warned_80 = 0,
           warned_100 = 0`
      )
      .bind(yearMonth, category, capPaise)
      .run();
  }

  async listCategoryBudgets(yearMonth: string): Promise<CategoryBudgetRecord[]> {
    const { results } = await this.db
      .prepare("SELECT * FROM category_budgets WHERE year_month = ?")
      .bind(yearMonth)
      .all<CategoryBudgetRecord>();
    return results;
  }

  async getCategoryBudget(yearMonth: string, category: Category): Promise<CategoryBudgetRecord | null> {
    return this.db
      .prepare("SELECT * FROM category_budgets WHERE year_month = ? AND category = ?")
      .bind(yearMonth, category)
      .first<CategoryBudgetRecord>();
  }

  async markCategoryWarned(yearMonth: string, category: Category, level: 80 | 100): Promise<void> {
    const col = level === 100 ? "warned_100" : "warned_80";
    await this.db
      .prepare(`UPDATE category_budgets SET ${col} = 1 WHERE year_month = ? AND category = ?`)
      .bind(yearMonth, category)
      .run();
  }

  async restoreMonthlyBudget(
    yearMonth: string,
    pocketPaise: number,
    spendCapPaise: number
  ): Promise<MonthlyBudgetRecord> {
    await this.db
      .prepare(
        `INSERT INTO monthly_budgets (year_month, pocket_paise, spend_cap_paise, updated_at)
         VALUES (?, ?, ?, CURRENT_TIMESTAMP)
         ON CONFLICT(year_month) DO UPDATE SET
           pocket_paise = excluded.pocket_paise,
           spend_cap_paise = excluded.spend_cap_paise,
           updated_at = CURRENT_TIMESTAMP`
      )
      .bind(yearMonth, pocketPaise, spendCapPaise)
      .run();
    return { year_month: yearMonth, pocket_paise: pocketPaise, spend_cap_paise: spendCapPaise };
  }

  async deleteCategoryCap(yearMonth: string, category: Category): Promise<void> {
    await this.db
      .prepare("DELETE FROM category_budgets WHERE year_month = ? AND category = ?")
      .bind(yearMonth, category)
      .run();
  }
}
