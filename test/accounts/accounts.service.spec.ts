import { Test } from '@nestjs/testing';

import { DatabaseService } from '../../src/modules/database/database.service';
import { AccountsService } from '../../src/modules/accounts/accounts.service';

describe('AccountsService', () => {
  it('upserts an account through the SQL function layer', async () => {
    const callOne = jest.fn().mockResolvedValue({
      code: 'ACC00000001',
      label: 'Primary Veo',
      status_code: 'ACTIVE',
      cookie_status_code: 'MISSING'
    });

    const moduleRef = await Test.createTestingModule({
      providers: [
        AccountsService,
        {
          provide: DatabaseService,
          useValue: {
            callOne
          }
        }
      ]
    }).compile();

    const service = moduleRef.get(AccountsService);
    const result = await service.upsertAccount({
      label: 'Primary Veo',
      cookieValue: 'SID=abc',
      cookieStatusCode: 'READY'
    });

    expect(callOne).toHaveBeenCalledWith(
      expect.stringContaining('from app.fn_account_upsert('),
      [
        'Primary Veo',
        null,
        'VEO',
        'VEO_3',
        'ACTIVE',
        null,
        null,
        null,
        'MISSING',
        1
      ]
    );
    expect(result?.code).toBe('ACC00000001');
  });

  it('lists account capacity rows from the SQL view', async () => {
    const query = jest.fn().mockResolvedValue({
      rows: [{ code: 'ACC00000001', available_video_slots: 3 }],
      rowCount: 1
    });

    const moduleRef = await Test.createTestingModule({
      providers: [
        AccountsService,
        {
          provide: DatabaseService,
          useValue: {
            query
          }
        }
      ]
    }).compile();

    const service = moduleRef.get(AccountsService);
    const result = await service.listAccounts();

    expect(query).toHaveBeenCalledWith(
      expect.stringContaining('from app.v_account_capacity'),
      []
    );
    expect(result[0]?.code).toBe('ACC00000001');
  });
});
