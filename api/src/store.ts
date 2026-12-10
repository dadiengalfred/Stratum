import type { Sql } from "@repo/db";
import {
  type AlertBody,
  AlertBodySchema,
  type AlertScore,
  AlertScoreSchema,
  type CaseStudy,
  CaseStudySchema,
  CoverageSchema,
  type SimulationParams,
  SimulationParamsSchema,
  type SnapshotBody,
  SnapshotBodySchema,
  type SnapshotCoverage,
  type Validation,
  ValidationSchema,
} from "@stratum/core";
import { z } from "zod";

const isoDate = z.union([z.date(), z.string()]).transform((v) => new Date(v).toISOString());

export const SnapshotRow = z.object({
  id: z.uuid(),
  created_at: isoDate,
  model: z.string(),
  hash: z.string(),
  body: SnapshotBodySchema,
  coverage: CoverageSchema,
  validation: ValidationSchema.nullable(),
});
export type SnapshotRow = z.infer<typeof SnapshotRow>;

const SnapshotSummaryRow = SnapshotRow.pick({
  id: true,
  created_at: true,
  model: true,
  hash: true,
  coverage: true,
});
export type SnapshotSummaryRow = z.infer<typeof SnapshotSummaryRow>;

export const ReportRow = z.object({
  id: z.uuid(),
  created_at: isoDate,
  snapshot_id: z.uuid(),
  params: SimulationParamsSchema,
  result_hash: z.string(),
  summary: z.record(z.string(), z.unknown()),
});
export type ReportRow = z.infer<typeof ReportRow>;

export const CaseRow = z.object({
  id: z.string(),
  created_at: isoDate,
  body: CaseStudySchema,
  hash: z.string(),
});
export type CaseRow = z.infer<typeof CaseRow>;

export const AlertRow = z.object({
  id: z.uuid(),
  created_at: isoDate,
  at: isoDate,
  signature: z.string(),
  mint: z.string(),
  wallet: z.string(),
  body: AlertBodySchema,
  score: AlertScoreSchema.nullable(),
  scored_at: isoDate.nullable(),
});
export type AlertRow = z.infer<typeof AlertRow>;

export interface AlertStoreLike {
  /** Null when this transaction already raised an alert for this token. */
  insertAlert(a: {
    at: string;
    signature: string;
    mint: string;
    wallet: string;
    body: AlertBody;
  }): Promise<AlertRow | null>;
  listAlerts(limit: number): Promise<AlertRow[]>;
  getAlert(id: string): Promise<AlertRow | null>;
  /** Unscored alerts raised at or before `before`, oldest first. */
  dueForScoring(before: string, limit: number): Promise<AlertRow[]>;
  setAlertScore(id: string, score: AlertScore): Promise<void>;
  allScores(): Promise<(AlertScore | null)[]>;
}

export interface StratumStoreLike {
  insertSnapshot(s: {
    model: string;
    hash: string;
    body: SnapshotBody;
    coverage: SnapshotCoverage;
  }): Promise<SnapshotRow>;
  setValidation(id: string, validation: Validation): Promise<void>;
  latestSnapshot(): Promise<SnapshotRow | null>;
  getSnapshot(id: string): Promise<SnapshotRow | null>;
  listSnapshots(limit: number): Promise<SnapshotSummaryRow[]>;
  insertReport(r: {
    snapshotId: string;
    params: SimulationParams;
    resultHash: string;
    summary: Record<string, unknown>;
  }): Promise<ReportRow>;
  getReport(id: string): Promise<ReportRow | null>;
  saveCase(c: { body: CaseStudy; hash: string }): Promise<void>;
  listCases(): Promise<CaseRow[]>;
  getCase(id: string): Promise<CaseRow | null>;
}

type Json = Parameters<Sql["json"]>[0];
const json = (sql: Sql, value: unknown) => sql.json(value as Json);

export class StratumStore implements StratumStoreLike, AlertStoreLike {
  readonly #sql: Sql;

  constructor(sql: Sql) {
    this.#sql = sql;
  }

  async insertSnapshot(s: {
    model: string;
    hash: string;
    body: SnapshotBody;
    coverage: SnapshotCoverage;
  }): Promise<SnapshotRow> {
    const sql = this.#sql;
    // The same observations sealed twice keep one row: the hash is the identity.
    const rows = await sql`
      insert into stratum_snapshots (model, hash, body, coverage)
      values (${s.model}, ${s.hash}, ${json(sql, s.body)}, ${json(sql, s.coverage)})
      on conflict (hash) do update set hash = excluded.hash
      returning *`;
    return SnapshotRow.parse(rows[0]);
  }

  async setValidation(id: string, validation: Validation): Promise<void> {
    const sql = this.#sql;
    await sql`update stratum_snapshots set validation = ${json(sql, validation)} where id = ${id}`;
  }

  async latestSnapshot(): Promise<SnapshotRow | null> {
    const rows = await this.#sql`
      select * from stratum_snapshots order by created_at desc limit 1`;
    return rows[0] ? SnapshotRow.parse(rows[0]) : null;
  }

  async getSnapshot(id: string): Promise<SnapshotRow | null> {
    const rows = await this.#sql`select * from stratum_snapshots where id = ${id}`;
    return rows[0] ? SnapshotRow.parse(rows[0]) : null;
  }

  async listSnapshots(limit: number): Promise<SnapshotSummaryRow[]> {
    const rows = await this.#sql`
      select id, created_at, model, hash, coverage from stratum_snapshots
      order by created_at desc limit ${limit}`;
    return rows.map((r) => SnapshotSummaryRow.parse(r));
  }

  async insertReport(r: {
    snapshotId: string;
    params: SimulationParams;
    resultHash: string;
    summary: Record<string, unknown>;
  }): Promise<ReportRow> {
    const sql = this.#sql;
    const rows = await sql`
      insert into stratum_reports (snapshot_id, params, result_hash, summary)
      values (${r.snapshotId}, ${json(sql, r.params)}, ${r.resultHash}, ${json(sql, r.summary)})
      returning *`;
    return ReportRow.parse(rows[0]);
  }

  async getReport(id: string): Promise<ReportRow | null> {
    const rows = await this.#sql`select * from stratum_reports where id = ${id}`;
    return rows[0] ? ReportRow.parse(rows[0]) : null;
  }

  async saveCase(c: { body: CaseStudy; hash: string }): Promise<void> {
    const sql = this.#sql;
    // A published case is never rewritten; a later collection of the same event is ignored.
    await sql`
      insert into stratum_cases (id, body, hash)
      values (${c.body.id}, ${json(sql, c.body)}, ${c.hash})
      on conflict (id) do nothing`;
  }

  async listCases(): Promise<CaseRow[]> {
    const rows = await this.#sql`select * from stratum_cases order by created_at desc`;
    return rows.map((r) => CaseRow.parse(r));
  }

  async getCase(id: string): Promise<CaseRow | null> {
    const rows = await this.#sql`select * from stratum_cases where id = ${id}`;
    return rows[0] ? CaseRow.parse(rows[0]) : null;
  }

  async insertAlert(a: {
    at: string;
    signature: string;
    mint: string;
    wallet: string;
    body: AlertBody;
  }): Promise<AlertRow | null> {
    const sql = this.#sql;
    const rows = await sql`
      insert into stratum_alerts (at, signature, mint, wallet, body)
      values (${a.at}, ${a.signature}, ${a.mint}, ${a.wallet}, ${json(sql, a.body)})
      on conflict (signature, mint) do nothing
      returning *`;
    return rows[0] ? AlertRow.parse(rows[0]) : null;
  }

  async listAlerts(limit: number): Promise<AlertRow[]> {
    const rows = await this.#sql`select * from stratum_alerts order by at desc limit ${limit}`;
    return rows.map((r) => AlertRow.parse(r));
  }

  async getAlert(id: string): Promise<AlertRow | null> {
    const rows = await this.#sql`select * from stratum_alerts where id = ${id}`;
    return rows[0] ? AlertRow.parse(rows[0]) : null;
  }

  async dueForScoring(before: string, limit: number): Promise<AlertRow[]> {
    const rows = await this.#sql`
      select * from stratum_alerts where score is null and at <= ${before}
      order by at limit ${limit}`;
    return rows.map((r) => AlertRow.parse(r));
  }

  async setAlertScore(id: string, score: AlertScore): Promise<void> {
    const sql = this.#sql;
    // Written once: a score is never revised after the fact.
    await sql`
      update stratum_alerts set score = ${json(sql, score)}, scored_at = now()
      where id = ${id} and score is null`;
  }

  async allScores(): Promise<(AlertScore | null)[]> {
    const rows = await this.#sql`select score from stratum_alerts`;
    return rows.map((r) => AlertScoreSchema.nullable().parse(r.score));
  }
}
