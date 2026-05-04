import { Injectable } from '@nestjs/common';

import { DatabaseService } from '../database/database.service';
import { UpsertAccountDto } from './dto/upsert-account.dto';

@Injectable()
export class AccountsService {
  constructor(private readonly databaseService: DatabaseService) {}

  upsertAccount(payload: UpsertAccountDto) {
    return this.databaseService.callOne<{
      code: string;
      label: string;
      status_code: string;
      cookie_status_code: string;
    }>(
      `
        select *
        from app.fn_account_upsert(
          p_label := $1,
          p_code := $2,
          p_provider_code := $3,
          p_model_code := $4,
          p_status_code := $5,
          p_cookie_value := $6,
          p_runtime_principal_type_code := $7,
          p_runtime_principal_value := $8,
          p_cookie_status_code := $9,
          p_max_video_concurrency := $10
        )
      `,
      [
        payload.label,
        payload.code ?? null,
        payload.providerCode ?? 'VEO',
        payload.modelCode ?? 'VEO_3',
        payload.statusCode ?? 'ACTIVE',
        null,
        payload.runtimePrincipalTypeCode ?? null,
        payload.runtimePrincipalValue ?? null,
        'MISSING',
        payload.maxVideoConcurrency ?? 1
      ]
    );
  }

  async listAccounts() {
    const result = await this.databaseService.query<{
      code: string;
      available_video_slots: number;
    }>(
      `
        select *
        from app.v_account_capacity
        order by code asc
      `,
      []
    );

    return result.rows;
  }
}
