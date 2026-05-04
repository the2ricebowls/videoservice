import { Inject, Injectable, OnModuleDestroy } from '@nestjs/common';
import { Pool, QueryResult, QueryResultRow } from 'pg';

export const PG_POOL = 'PG_POOL';

@Injectable()
export class DatabaseService implements OnModuleDestroy {
  constructor(
    @Inject(PG_POOL)
    private readonly pool: Pick<Pool, 'query' | 'end'>
  ) {}

  query<T extends QueryResultRow = QueryResultRow>(
    text: string,
    values: ReadonlyArray<unknown> = []
  ): Promise<QueryResult<T>> {
    return this.pool.query(text, [...values]) as Promise<QueryResult<T>>;
  }

  async callOne<T extends QueryResultRow = QueryResultRow>(
    text: string,
    values: ReadonlyArray<unknown> = []
  ): Promise<T | null> {
    const result = await this.query<T>(text, values);
    return result.rows[0] ?? null;
  }

  async onModuleDestroy() {
    if (typeof this.pool.end === 'function') {
      await this.pool.end();
    }
  }
}
