import { Inject, Injectable } from '@nestjs/common';

import {
  BrowserRuntimeBridge,
  BrowserRuntimeBridgeService,
  VeoOperationCode,
  VeoRuntimeMaterial
} from './browser-runtime.bridge';
import {
  VeoExecutionRequest,
  VeoExecutionResult,
  VeoHttpClient,
  VeoHttpClientService
} from './veo-http.client';

export const BROWSER_RUNTIME_BRIDGE = 'BROWSER_RUNTIME_BRIDGE';
export const VEO_HTTP_CLIENT = 'VEO_HTTP_CLIENT';

export interface VeoJobExecutionInput
  extends Omit<VeoExecutionRequest, 'runtime' | 'aspectRatioCode'> {
  aspectRatioCode: '16:9' | '9:16';
  runtimePrincipalTypeCode?: string | null;
  runtimePrincipalValue?: string | null;
}

@Injectable()
export class VeoService {
  constructor(
    @Inject(BROWSER_RUNTIME_BRIDGE)
    private readonly browserRuntimeBridge: BrowserRuntimeBridge,
    @Inject(VEO_HTTP_CLIENT)
    private readonly veoHttpClient: VeoHttpClient
  ) {}

  async executeJob(input: VeoJobExecutionInput): Promise<VeoExecutionResult> {
    const runtime = await this.browserRuntimeBridge.getRuntimeMaterial({
      accountCode: input.accountCode,
      operationCode: input.operationCode,
      cookieValue: input.cookieValue ?? null,
      runtimePrincipalTypeCode: input.runtimePrincipalTypeCode ?? null,
      runtimePrincipalValue: input.runtimePrincipalValue ?? null
    });

    const executionResult = await this.veoHttpClient.execute({
      ...input,
      runtime
    });

    if (executionResult.status === 'retryable_error' && executionResult.invalidateRuntime) {
      try {
        await this.browserRuntimeBridge.invalidateRuntimeMaterial({
          runtimeSourceKey: runtime.runtimeSourceKey ?? null,
          browserId: runtime.browserId ?? null,
          captchaToken: runtime.captchaToken ?? null,
          reason: executionResult.message,
          forceReload: true
        });
      } catch {
        // Invalidation failure should not mask the original provider error.
      }
    }

    return executionResult;
  }
}

export { BrowserRuntimeBridgeService, VeoHttpClientService };
export type { VeoExecutionRequest, VeoExecutionResult, VeoOperationCode, VeoRuntimeMaterial };
