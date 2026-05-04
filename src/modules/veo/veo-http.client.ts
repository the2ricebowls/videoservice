import { VeoOperationCode, VeoRuntimeMaterial } from './browser-runtime.bridge';

export interface VeoExecutionRequest {
  jobCode: string;
  accountCode: string;
  cookieValue?: string | null;
  operationCode: VeoOperationCode;
  promptText: string;
  aspectRatioCode: '16:9' | '9:16';
  inputMediaUrls: string[];
  runtime: VeoRuntimeMaterial;
}

export type VeoExecutionResult =
  | {
      status: 'completed';
      mediaUrl?: string;
      mediaBuffer?: Buffer;
      mediaBase64?: string;
      mimeType: string;
      fileName: string;
    }
  | {
      status: 'rate_limited';
      errorCode: 'RATE_LIMITED';
      message: string;
      retryAfterMs?: number;
    }
  | {
      status: 'retryable_error';
      errorCode: string;
      message: string;
      retryAfterMs: number;
      invalidateRuntime?: boolean;
    }
  | {
      status: 'fatal_error';
      errorCode: string;
      message: string;
    };

export interface VeoHttpClient {
  execute(input: VeoExecutionRequest): Promise<VeoExecutionResult>;
}

export class VeoHttpClientService implements VeoHttpClient {
  async execute(input: VeoExecutionRequest): Promise<VeoExecutionResult> {
    const gatewayUrl = process.env.VEO_PROVIDER_GATEWAY_URL?.trim();
    if (!gatewayUrl) {
      return {
        status: 'fatal_error',
        errorCode: 'VEO_PROVIDER_NOT_CONFIGURED',
        message: 'VEO_PROVIDER_GATEWAY_URL is not configured.'
      };
    }

    let response: Response;
    try {
      response = await fetch(`${gatewayUrl.replace(/\/+$/, '')}/v1/executions`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json'
        },
        body: JSON.stringify({
          jobCode: input.jobCode,
          accountCode: input.accountCode,
          operationCode: input.operationCode,
          promptText: input.promptText,
          aspectRatioCode: input.aspectRatioCode,
          inputMediaUrls: input.inputMediaUrls,
          runtime: input.runtime
        })
      });
    } catch (error) {
      return {
        status: 'retryable_error',
        errorCode: 'PROVIDER_GATEWAY_UNAVAILABLE',
        message: error instanceof Error ? error.message : 'Provider gateway request failed.',
        retryAfterMs: 30000
      };
    }

    const payload = await readJsonSafely(response);
    if (!response.ok) {
      return classifyFailedGatewayResponse(response, payload);
    }

    if (payload?.status === 'completed') {
      return {
        status: 'completed',
        mediaUrl: payload.mediaUrl,
        mediaBuffer:
          typeof payload.mediaBase64 === 'string' && payload.mediaBase64.trim()
            ? Buffer.from(payload.mediaBase64, 'base64')
            : undefined,
        mimeType: payload.mimeType ?? 'video/mp4',
        fileName: payload.fileName ?? 'result.mp4'
      };
    }

    if (payload?.status === 'rate_limited') {
      return {
        status: 'rate_limited',
        errorCode: 'RATE_LIMITED',
        message: payload.message ?? 'Provider asked the account to cool down.',
        retryAfterMs: payload.retryAfterMs ?? readRetryAfterMs(response.headers) ?? undefined
      };
    }

    if (payload?.status === 'retryable_error') {
      return {
        status: 'retryable_error',
        errorCode: payload.errorCode ?? 'PROVIDER_TEMPORARY_ERROR',
        message: payload.message ?? 'Provider gateway reported a retryable error.',
        retryAfterMs: payload.retryAfterMs ?? 30000
      };
    }

    if (payload?.status === 'fatal_error') {
      return {
        status: 'fatal_error',
        errorCode: payload.errorCode ?? 'PROVIDER_FATAL_ERROR',
        message: payload.message ?? 'Provider gateway reported a fatal error.'
      };
    }

    return {
      status: 'fatal_error',
      errorCode: 'PROVIDER_GATEWAY_INVALID_RESPONSE',
      message: 'Provider gateway returned an invalid response payload.'
    };
  }
}

function classifyFailedGatewayResponse(
  response: Response,
  payload: GatewayPayload | null
): VeoExecutionResult {
  if (isCaptchaRejected(response, payload)) {
    return {
      status: 'retryable_error',
      errorCode: payload?.errorCode ?? 'CAPTCHA_REJECTED',
      message: payload?.message ?? `Provider rejected the captcha token with status ${response.status}.`,
      retryAfterMs: payload?.retryAfterMs ?? 5000,
      invalidateRuntime: true
    };
  }

  if (response.status === 429) {
    return {
      status: 'rate_limited',
      errorCode: 'RATE_LIMITED',
      message: payload?.message ?? 'Provider asked the account to cool down.',
      retryAfterMs: payload?.retryAfterMs ?? readRetryAfterMs(response.headers) ?? undefined
    };
  }

  if (response.status === 503 || response.status === 502 || response.status === 504) {
    return {
      status: 'retryable_error',
      errorCode: payload?.errorCode ?? 'PROVIDER_TEMPORARY_ERROR',
      message: payload?.message ?? `Provider gateway failed with status ${response.status}.`,
      retryAfterMs: payload?.retryAfterMs ?? readRetryAfterMs(response.headers) ?? 30000
    };
  }

  if (response.status >= 500) {
    return {
      status: 'retryable_error',
      errorCode: payload?.errorCode ?? 'PROVIDER_TEMPORARY_ERROR',
      message: payload?.message ?? `Provider gateway failed with status ${response.status}.`,
      retryAfterMs: payload?.retryAfterMs ?? 30000
    };
  }

  return {
    status: 'fatal_error',
    errorCode: payload?.errorCode ?? 'PROVIDER_FATAL_ERROR',
    message: payload?.message ?? `Provider gateway rejected the request with status ${response.status}.`
  };
}

function isCaptchaRejected(response: Response, payload: GatewayPayload | null) {
  const errorCode = payload?.errorCode?.trim().toUpperCase() ?? '';
  const message = payload?.message?.toLowerCase() ?? '';

  if (
    errorCode.includes('CAPTCHA') ||
    errorCode.includes('RECAPTCHA') ||
    errorCode === 'PERMISSION_DENIED'
  ) {
    return response.status === 400 || response.status === 403;
  }

  if (response.status !== 400 && response.status !== 403) {
    return false;
  }

  return (
    message.includes('captcha') ||
    message.includes('recaptcha') ||
    message.includes('permission_denied')
  );
}

function readRetryAfterMs(headers: Headers) {
  const retryAfter = headers.get('retry-after');
  if (!retryAfter) {
    return null;
  }

  const seconds = Number(retryAfter);
  if (Number.isFinite(seconds) && seconds > 0) {
    return seconds * 1000;
  }

  return null;
}

type GatewayPayload = {
  status?: 'completed' | 'rate_limited' | 'retryable_error' | 'fatal_error';
  mediaUrl?: string;
  mediaBase64?: string;
  mimeType?: string;
  fileName?: string;
  errorCode?: string;
  message?: string;
  retryAfterMs?: number;
};

async function readJsonSafely(response: Response): Promise<GatewayPayload | null> {
  try {
    return (await response.json()) as GatewayPayload;
  } catch {
    return null;
  }
}
