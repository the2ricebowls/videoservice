import { Global, Module } from '@nestjs/common';
import { Pool } from 'pg';

import { DatabaseService, PG_POOL } from './database.service';

@Global()
@Module({
  providers: [
    {
      provide: PG_POOL,
      useFactory: () =>
        new Pool({
          connectionString: process.env.DATABASE_URL,
          max: process.env.DATABASE_POOL_MAX ? Number(process.env.DATABASE_POOL_MAX) : 10,
          ssl: process.env.DATABASE_SSL === 'false' ? false : { rejectUnauthorized: false }
        })
    },
    DatabaseService
  ],
  exports: [DatabaseService, PG_POOL]
})
export class DatabaseModule {}
