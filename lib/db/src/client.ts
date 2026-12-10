import postgres from "postgres";

export type Sql = postgres.Sql;

export interface DbOptions {
  /** Max pooled connections. Keep small: Supabase's session pooler limits clients. */
  max?: number;
}

export function createDb(databaseUrl: string, options: DbOptions = {}): Sql {
  return postgres(databaseUrl, {
    max: options.max ?? 5,
    idle_timeout: 30,
    connect_timeout: 10,
    // Supabase's transaction pooler (port 6543) cannot use prepared statements.
    prepare: !databaseUrl.includes(":6543"),
    onnotice: () => {},
  });
}
