import { Injectable } from '@nestjs/common';

import { DatabaseService } from '../database/database.service';
import { CreateJobDto } from './dto/create-job.dto';

@Injectable()
export class JobsService {
  constructor(private readonly databaseService: DatabaseService) {}

  async createJob(payload: CreateJobDto) {
    const job = await this.databaseService.callOne<{
      job_id: string;
      job_code: string;
      status_code: string;
      next_run_at: string;
    }>(
      `
        select *
        from app.fn_job_create(
          p_operation_code := $1,
          p_prompt_text := $2,
          p_provider_code := $3,
          p_model_code := $4,
          p_aspect_ratio_code := $5,
          p_next_run_at := $6
        )
      `,
      [
        payload.operationCode,
        payload.promptText,
        payload.providerCode ?? 'VEO',
        payload.modelCode ?? 'VEO_3',
        payload.aspectRatioCode ?? '16:9',
        new Date()
      ]
    );

    if (job?.job_code && payload.referenceImageUrls?.length) {
      await this.databaseService.callOne(
        `
          select *
          from app.fn_job_add_event($1, $2, $3, $4::jsonb)
        `,
        [
          job.job_code,
          'JOB_REFERENCE_INPUTS_REGISTERED',
          'Reference image inputs registered',
          JSON.stringify({
            reference_image_urls: payload.referenceImageUrls
          })
        ]
      );
    }

    return job;
  }

  getJobDetail(jobCode: string) {
    return this.databaseService.callOne<{
      code: string;
      status_code: string;
      media_items: unknown[];
    }>(
      `
        select *
        from app.v_job_detail
        where code = $1
      `,
      [jobCode]
    );
  }

  retryJob(jobCode: string) {
    return this.databaseService.callOne<{
      job_code: string;
      status_code: string;
      next_run_at: string;
    }>(
      `
        select *
        from app.fn_job_retry($1, $2)
      `,
      [jobCode, 'Job re-queued via API']
    );
  }

  cancelJob(jobCode: string) {
    return this.databaseService.callOne<{
      job_code: string;
      status_code: string;
      cancelled_at: string;
    }>(
      `
        select *
        from app.fn_job_cancel($1, $2)
      `,
      [jobCode, 'Job cancelled via API']
    );
  }
}
