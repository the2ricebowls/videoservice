import { Test } from '@nestjs/testing';

import { DatabaseService, PG_POOL } from '../../src/modules/database/database.service';

describe('DatabaseService', () => {
  it('delegates query execution to the pg pool', async () => {
    const query = jest.fn().mockResolvedValue({
      rows: [{ code: 'JOB00000001' }],
      rowCount: 1
    });

    const moduleRef = await Test.createTestingModule({
      providers: [
        DatabaseService,
        {
          provide: PG_POOL,
          useValue: {
            query
          }
        }
      ]
    }).compile();

    const service = moduleRef.get(DatabaseService);
    const result = await service.query<{ code: string }>(
      'select code from app.execution_job where code = $1',
      ['JOB00000001']
    );

    expect(query).toHaveBeenCalledWith(
      'select code from app.execution_job where code = $1',
      ['JOB00000001']
    );
    expect(result.rows[0]?.code).toBe('JOB00000001');
  });

  it('returns the first row when calling a SQL function expected to emit one row', async () => {
    const query = jest.fn().mockResolvedValue({
      rows: [{ job_code: 'JOB00000001', status_code: 'QUEUED' }],
      rowCount: 1
    });

    const moduleRef = await Test.createTestingModule({
      providers: [
        DatabaseService,
        {
          provide: PG_POOL,
          useValue: {
            query
          }
        }
      ]
    }).compile();

    const service = moduleRef.get(DatabaseService);
    const result = await service.callOne<{ job_code: string; status_code: string }>(
      'select * from app.fn_job_create($1, $2, $3, $4, $5, $6)',
      ['VEO', 'VEO_3', 'TEXT_TO_VIDEO', 'Prompt text long enough', '16:9', new Date('2026-04-17T07:00:00.000Z')]
    );

    expect(result?.job_code).toBe('JOB00000001');
    expect(result?.status_code).toBe('QUEUED');
  });
});
