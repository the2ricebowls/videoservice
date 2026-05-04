import { Injectable } from '@nestjs/common';

import { DatabaseService } from '../database/database.service';
import { GcpStorageError, GcpStorageService } from '../storage/gcp-storage.service';
import { BrowserRuntimeBridgeError } from '../veo/browser-runtime.bridge';
import { VeoOperationCode, VeoService } from '../veo/veo.service';

interface ClaimedJobRow {
  job_code: string;
  account_code: string;
  operation_code: VeoOperationCode;
  prompt_text: string;
  aspect_ratio_code: '16:9' | '9:16';
  retry_count: number;
}

interface JobDetailEventRow {
  event_type_code: string;
  event_data?: {
    reference_image_urls?: string[];
  } | null;
}

interface JobDetailMediaRow {
  media_role_code: string;
  media_url: string;
}

interface JobDetailRow {
  code: string;
  media_items?: JobDetailMediaRow[] | null;
  event_items?: JobDetailEventRow[] | null;
}

interface AccountRuntimeRow {
  code: string;
  runtime_principal_type_code: string | null;
  runtime_principal_value: string | null;
}

type ExecutionOutcome =
  | {
      status: 'idle';
    }
  | {
      status:
        | 'completed'
        | 'rate_limited'
        | 'retry_scheduled'
        | 'failed'
        | 'awaiting_cookie'
        | 'awaiting_account';
      jobCode: string;
    };

@Injectable()
export class ExecutionService {
  constructor(
    private readonly databaseService: DatabaseService,
    private readonly storageService: GcpStorageService,
    private readonly veoService: VeoService
  ) {}

  async processNextJob(now = new Date()): Promise<ExecutionOutcome> {
    const claimedJob = await this.databaseService.callOne<ClaimedJobRow>(
      `
        select *
        from app.fn_job_claim_next($1, $2)
      `,
      ['VEO', 'VEO_3']
    );

    if (!claimedJob) {
      return this.reclassifyBlockedQueue();
    }

    try {
      const jobDetail = await this.databaseService.callOne<JobDetailRow>(
        `
          select *
          from app.v_job_detail
          where code = $1
        `,
        [claimedJob.job_code]
      );

      const accountRuntime = await this.databaseService.callOne<AccountRuntimeRow>(
        `
          select code, runtime_principal_type_code, runtime_principal_value
          from app.provider_account
          where code = $1
        `,
        [claimedJob.account_code]
      );

      const inputMediaUrls = await this.materializeReferenceInputs(
        claimedJob.job_code,
        jobDetail?.media_items ?? [],
        jobDetail?.event_items ?? []
      );

      if (claimedJob.operation_code === 'IMAGE_TO_VIDEO' && inputMediaUrls.length === 0) {
        await this.markFailed(
          claimedJob.job_code,
          claimedJob.account_code,
          'INPUT_REFERENCE_REQUIRED',
          'Image-to-video jobs require at least one reference image.'
        );

        return {
          status: 'failed',
          jobCode: claimedJob.job_code
        };
      }

      const executionResult = await this.veoService.executeJob({
        jobCode: claimedJob.job_code,
        accountCode: claimedJob.account_code,
        runtimePrincipalTypeCode: accountRuntime?.runtime_principal_type_code ?? null,
        runtimePrincipalValue: accountRuntime?.runtime_principal_value ?? null,
        operationCode: claimedJob.operation_code,
        promptText: claimedJob.prompt_text,
        aspectRatioCode: claimedJob.aspect_ratio_code,
        inputMediaUrls
      });

      if (executionResult.status === 'completed') {
        const persistedOutput = await this.persistOutputMedia(claimedJob.job_code, executionResult);

        await this.databaseService.callOne(
          `
            select *
            from app.fn_job_add_media($1, $2, $3, $4, $5, $6, $7, $8, $9)
          `,
          [
            claimedJob.job_code,
            claimedJob.operation_code === 'TEXT_TO_IMAGE' ? 'OUTPUT_IMAGE' : 'OUTPUT_VIDEO',
            persistedOutput.bucketName,
            persistedOutput.objectName,
            persistedOutput.mediaUrl,
            persistedOutput.mimeType,
            persistedOutput.byteSize,
            persistedOutput.checksumSha256,
            'ACTIVE'
          ]
        );

        await this.databaseService.callOne(
          `
            select *
            from app.fn_job_mark_completed($1, $2, $3)
          `,
          [claimedJob.job_code, claimedJob.account_code, 'Job completed successfully']
        );

        return {
          status: 'completed',
          jobCode: claimedJob.job_code
        };
      }

      if (executionResult.status === 'rate_limited') {
        await this.databaseService.callOne(
          `
            select *
            from app.fn_job_mark_rate_limited($1, $2, $3, $4)
          `,
          [
            claimedJob.job_code,
            claimedJob.account_code,
            executionResult.message,
            new Date(now.getTime() + (executionResult.retryAfterMs ?? 120000))
          ]
        );

        return {
          status: 'rate_limited',
          jobCode: claimedJob.job_code
        };
      }

      if (executionResult.status === 'retryable_error') {
        await this.markFailed(
          claimedJob.job_code,
          claimedJob.account_code,
          executionResult.errorCode,
          executionResult.message,
          new Date(now.getTime() + executionResult.retryAfterMs)
        );

        return {
          status: 'retry_scheduled',
          jobCode: claimedJob.job_code
        };
      }

      await this.markFailed(
        claimedJob.job_code,
        claimedJob.account_code,
        executionResult.errorCode,
        executionResult.message
      );

      return {
        status: 'failed',
        jobCode: claimedJob.job_code
      };
    } catch (error) {
      if (error instanceof GcpStorageError) {
        if (error.retryable) {
          await this.markFailed(
            claimedJob.job_code,
            claimedJob.account_code,
            error.code,
            error.message,
            new Date(now.getTime() + 60000)
          );

          return {
            status: 'retry_scheduled',
            jobCode: claimedJob.job_code
          };
        }

        await this.markFailed(
          claimedJob.job_code,
          claimedJob.account_code,
          error.code,
          error.message
        );

        return {
          status: 'failed',
          jobCode: claimedJob.job_code
        };
      }

      if (error instanceof BrowserRuntimeBridgeError) {
        return this.handleBrowserRuntimeError(claimedJob.job_code, claimedJob.account_code, error);
      }

      await this.markFailed(
        claimedJob.job_code,
        claimedJob.account_code,
        'EXECUTION_RUNTIME_ERROR',
        error instanceof Error ? error.message : 'Unexpected execution runtime error',
        new Date(now.getTime() + 60000)
      );

      return {
        status: 'retry_scheduled',
        jobCode: claimedJob.job_code
      };
    }
  }

  private async reclassifyBlockedQueue(): Promise<ExecutionOutcome> {
    const blockedJob = await this.databaseService.callOne<{
      job_code: string;
      status_code: 'AWAITING_ACCOUNT' | 'AWAITING_COOKIE';
      reason_code: string;
    }>(
      `
        select *
        from app.fn_job_block_next_if_unrunnable($1, $2)
      `,
      ['VEO', 'VEO_3']
    );

    if (!blockedJob) {
      return {
        status: 'idle'
      };
    }

    return {
      status:
        blockedJob.status_code === 'AWAITING_COOKIE'
          ? 'awaiting_cookie'
          : 'awaiting_account',
      jobCode: blockedJob.job_code
    };
  }

  private async materializeReferenceInputs(
    jobCode: string,
    mediaItems: JobDetailMediaRow[],
    eventItems: JobDetailEventRow[]
  ) {
    const existingInputUrls = mediaItems
      .filter((mediaItem) => mediaItem.media_role_code.startsWith('INPUT_'))
      .map((mediaItem) => mediaItem.media_url);

    if (existingInputUrls.length > 0) {
      return existingInputUrls;
    }

    const requestedReferenceUrls = this.readRequestedReferenceUrls(eventItems);
    if (requestedReferenceUrls.length === 0) {
      return [];
    }

    const persistedUrls: string[] = [];

    for (const referenceUrl of requestedReferenceUrls) {
      const uploadedReference = await this.storageService.importUrlToJobMedia({
        jobCode,
        category: 'input',
        sourceUrl: referenceUrl,
        fileName: deriveFileNameFromUrl(referenceUrl)
      });

      await this.databaseService.callOne(
        `
          select *
          from app.fn_job_add_media($1, $2, $3, $4, $5, $6, $7, $8, $9)
        `,
        [
          jobCode,
          'INPUT_REFERENCE',
          uploadedReference.bucketName,
          uploadedReference.objectName,
          uploadedReference.mediaUrl,
          uploadedReference.mimeType,
          uploadedReference.byteSize,
          uploadedReference.checksumSha256,
          'ACTIVE'
        ]
      );

      persistedUrls.push(uploadedReference.mediaUrl);
    }

    return persistedUrls;
  }

  private readRequestedReferenceUrls(eventItems: JobDetailEventRow[]) {
    const latestRegistrationEvent = [...eventItems]
      .reverse()
      .find((eventItem) => eventItem.event_type_code === 'JOB_REFERENCE_INPUTS_REGISTERED');

    return latestRegistrationEvent?.event_data?.reference_image_urls ?? [];
  }

  private async persistOutputMedia(
    jobCode: string,
    executionResult: Extract<
      Awaited<ReturnType<VeoService['executeJob']>>,
      {
        status: 'completed';
      }
    >
  ) {
    if (executionResult.mediaBuffer) {
      return this.storageService.uploadJobMedia({
        jobCode,
        category: 'output',
        fileName: executionResult.fileName,
        mimeType: executionResult.mimeType,
        content: executionResult.mediaBuffer
      });
    }

    if (!executionResult.mediaUrl) {
      throw new Error('Completed executions must provide either mediaBuffer or mediaUrl.');
    }

    return this.storageService.importUrlToJobMedia({
      jobCode,
      category: 'output',
      sourceUrl: executionResult.mediaUrl,
      fileName: executionResult.fileName
    });
  }

  private async markFailed(
    jobCode: string,
    accountCode: string,
    errorCode: string,
    errorMessage: string,
    retryAt: Date | null = null
  ) {
    await this.databaseService.callOne(
      `
        select *
        from app.fn_job_mark_failed(
          p_job_code := $1,
          p_error_message := $2,
          p_account_code := $3,
          p_error_code := $4,
          p_retry_at := $5
        )
      `,
      [jobCode, errorMessage, accountCode, errorCode, retryAt]
    );
  }

  private async handleBrowserRuntimeError(
    jobCode: string,
    accountCode: string,
    error: BrowserRuntimeBridgeError
  ): Promise<ExecutionOutcome> {
    if (
      error.code === 'COOKIE_INVALID' ||
      error.code === 'COOKIE_MISSING' ||
      error.code === 'RUNTIME_SNAPSHOT_STALE' ||
      error.code === 'BROWSER_PAGE_INVALID' ||
      error.code === 'EMAIL_MISMATCH'
    ) {
      if (error.code === 'COOKIE_INVALID' || error.code === 'COOKIE_MISSING') {
        await this.databaseService.callOne(
          `
            select *
            from app.fn_account_mark_cookie_invalid($1, $2)
          `,
          [accountCode, error.message]
        );
      }

      await this.databaseService.callOne(
        `
          select *
          from app.fn_job_mark_awaiting_cookie($1, $2, $3, $4)
        `,
        [jobCode, accountCode, error.code, error.message]
      );

      return {
        status: 'awaiting_cookie',
        jobCode
      };
    }

    await this.markFailed(
      jobCode,
      accountCode,
      error.code,
      error.message,
      new Date(Date.now() + (error.retryAfterMs ?? 60000))
    );

    return {
      status: 'retry_scheduled',
      jobCode
    };
  }
}

function deriveFileNameFromUrl(sourceUrl: string) {
  try {
    const parsedUrl = new URL(sourceUrl);
    return decodeURIComponent(parsedUrl.pathname.split('/').filter(Boolean).pop() ?? 'reference.bin');
  } catch {
    return 'reference.bin';
  }
}
