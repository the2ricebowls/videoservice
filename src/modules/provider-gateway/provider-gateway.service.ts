import { Injectable } from '@nestjs/common';

import { GcpStorageService } from '../storage/gcp-storage.service';
import { VeoExecutionRequest, VeoExecutionResult } from '../veo/veo-http.client';

type ProviderGatewayHttpResult = {
  httpStatus: number;
  body: VeoExecutionResult;
};

type OperationStatus =
  | 'MEDIA_GENERATION_STATUS_PENDING'
  | 'MEDIA_GENERATION_STATUS_ACTIVE'
  | 'MEDIA_GENERATION_STATUS_COMPLETED'
  | 'MEDIA_GENERATION_STATUS_SUCCESSFUL'
  | 'MEDIA_GENERATION_STATUS_FAILED'
  | 'COMPLETED';

type OperationResult = {
  operations?: Array<{
    status?: OperationStatus | string;
    sceneId?: string;
    error?: {
      message?: string;
    };
    operation?: {
      name?: string;
      status?: OperationStatus | string;
      error?: {
        message?: string;
      };
      response?: {
        video?: {
          videoUrl?: string;
          fifeUrl?: string;
        };
      };
      metadata?: {
        video?: {
          videoUrl?: string;
          fifeUrl?: string;
        };
      };
    };
  }>;
  error?: {
    message?: string;
    status?: string;
  };
  remainingCredits?: number;
};

type OperationEntry = NonNullable<OperationResult['operations']>[number];

type ProviderConfig = {
  apiAspect: 'VIDEO_ASPECT_RATIO_LANDSCAPE' | 'VIDEO_ASPECT_RATIO_PORTRAIT';
  projectId: string;
  sceneId: string;
  modelKey: string;
  seed: number;
};

type ImageGenerationConfig = {
  apiAspect: 'IMAGE_ASPECT_RATIO_LANDSCAPE' | 'IMAGE_ASPECT_RATIO_PORTRAIT';
  projectId: string;
  seed: number;
};

const GOOGLE_VEO = {
  apiBase: 'https://aisandbox-pa.googleapis.com/v1',
  imageProjectId:
    process.env.VEO_IMAGE_PROJECT_ID?.trim() || '41413d8c-dab1-4a1b-b426-61d2a559aae8',
  textToVideo: {
    landscape: {
      projectId:
        process.env.VEO_LANDSCAPE_PROJECT_ID?.trim() ||
        'be0dde8f-c8f2-4677-90ab-f07a18cdad49',
      sceneId:
        process.env.VEO_LANDSCAPE_SCENE_ID?.trim() ||
        '52866b5a-d0d9-4542-a796-0551fa1afcec',
      modelKey:
        process.env.VEO_MODEL_T2V_LANDSCAPE?.trim() || 'veo_3_1_t2v_fast_ultra',
      seed: 27500
    },
    portrait: {
      projectId:
        process.env.VEO_PORTRAIT_PROJECT_ID?.trim() ||
        '78fd0147-8f8c-4fb3-a507-d087a41316f4',
      sceneId:
        process.env.VEO_PORTRAIT_SCENE_ID?.trim() ||
        '8c870a5b-da23-46e3-af80-04c99d756993',
      modelKey:
        process.env.VEO_MODEL_T2V_PORTRAIT?.trim() ||
        'veo_3_1_t2v_fast_portrait_ultra_relaxed',
      seed: 1707
    }
  },
  imageToVideo: {
    landscape: {
      projectId:
        process.env.VEO_IMAGE_PROJECT_ID?.trim() || '41413d8c-dab1-4a1b-b426-61d2a559aae8',
      sceneId: '',
      modelKey:
        process.env.VEO_MODEL_I2V_LANDSCAPE?.trim() || 'veo_3_1_i2v_s_fast_ultra_relaxed',
      seed: 27500
    },
    landscapeWithEndImage: {
      projectId:
        process.env.VEO_IMAGE_PROJECT_ID?.trim() || '41413d8c-dab1-4a1b-b426-61d2a559aae8',
      sceneId: '',
      modelKey:
        process.env.VEO_MODEL_I2V_WITH_END_IMAGE?.trim() ||
        process.env.VEO_MODEL_I2V_LANDSCAPE_FL?.trim() ||
        'veo_3_1_interpolation_lite',
      seed: 27500
    },
    portrait: {
      projectId:
        process.env.VEO_IMAGE_PROJECT_ID?.trim() || '41413d8c-dab1-4a1b-b426-61d2a559aae8',
      sceneId: '',
      modelKey:
        process.env.VEO_MODEL_I2V_PORTRAIT?.trim() ||
        'veo_3_1_i2v_s_fast_portrait_ultra_relaxed',
      seed: 1707
    },
    portraitWithEndImage: {
      projectId:
        process.env.VEO_IMAGE_PROJECT_ID?.trim() || '41413d8c-dab1-4a1b-b426-61d2a559aae8',
      sceneId: '',
      modelKey:
        process.env.VEO_MODEL_I2V_WITH_END_IMAGE?.trim() ||
        process.env.VEO_MODEL_I2V_PORTRAIT_FL?.trim() ||
        'veo_3_1_interpolation_lite',
      seed: 1707
    }
  },
  textToImage: {
    landscape: {
      projectId:
        process.env.VEO_IMAGE_PROJECT_ID?.trim() || '41413d8c-dab1-4a1b-b426-61d2a559aae8',
      seed: 27500
    },
    portrait: {
      projectId:
        process.env.VEO_IMAGE_PROJECT_ID?.trim() || '41413d8c-dab1-4a1b-b426-61d2a559aae8',
      seed: 1707
    }
  }
} as const;

const PROVIDER_UNUSUAL_ACTIVITY_RETRY_MS = 60000;
const TRANSIENT_PROVIDER_FETCH_MAX_ATTEMPTS = 3;
const TRANSIENT_PROVIDER_FETCH_BASE_DELAY_MS = 1000;

@Injectable()
export class ProviderGatewayService {
  constructor(private readonly storageService: GcpStorageService) {}

  async execute(input: VeoExecutionRequest): Promise<ProviderGatewayHttpResult> {
    try {
      if (input.operationCode === 'TEXT_TO_VIDEO') {
        return {
          httpStatus: 200,
          body: await this.executeTextToVideo(input)
        };
      }

      if (input.operationCode === 'TEXT_TO_IMAGE') {
        return {
          httpStatus: 200,
          body: await this.executeTextToImage(input)
        };
      }

      return {
        httpStatus: 200,
        body: await this.executeImageToVideo(input)
      };
    } catch (error) {
      if (error instanceof ProviderGatewayError) {
        return {
          httpStatus: error.httpStatus,
          body: error.body
        };
      }

      return {
        httpStatus: 503,
        body: {
          status: 'retryable_error',
          errorCode: 'PROVIDER_GATEWAY_INTERNAL_ERROR',
          message: error instanceof Error ? error.message : 'Unexpected provider gateway error.',
          retryAfterMs: 30000
        }
      };
    }
  }

  protected async sleep(milliseconds: number) {
    if (milliseconds <= 0) {
      return;
    }

    await new Promise((resolve) => setTimeout(resolve, milliseconds));
  }

  private async executeTextToVideo(input: VeoExecutionRequest): Promise<VeoExecutionResult> {
    const config = resolveTextToVideoConfig(input.aspectRatioCode);
    const response = await this.fetchWithTransientRetries(
      `${GOOGLE_VEO.apiBase}/video:batchAsyncGenerateVideoText`,
      {
        method: 'POST',
        headers: buildGoogleHeaders(input),
        body: JSON.stringify({
          mediaGenerationContext: {
            batchId: crypto.randomUUID(),
            audioFailurePreference: 'BLOCK_SILENCED_VIDEOS'
          },
          clientContext: {
            projectId: config.projectId,
            tool: 'PINHOLE',
            userPaygateTier: 'PAYGATE_TIER_TWO',
            sessionId: `;${Date.now()}`,
            recaptchaContext: {
              token: input.runtime.captchaToken ?? '',
              applicationType: 'RECAPTCHA_APPLICATION_TYPE_WEB'
            }
          },
          requests: [
            {
              aspectRatio: config.apiAspect,
              seed: config.seed,
              textInput: {
                structuredPrompt: {
                  parts: [{ text: input.promptText }]
                }
              },
              videoModelKey: config.modelKey,
              metadata: {
                sceneId: config.sceneId
              }
            }
          ],
          useV2ModelConfig: true
        })
      }
    );

    const result = await this.readOperationResult(response);
    const operation = readFirstOperation(result);
    const operationName = operation?.operation?.name;
    const operationStatus = readOperationStatus(operation);

    if (!operationName || !operationStatus) {
      throw fatalError(
        502,
        'PROVIDER_RESPONSE_INVALID',
        'Provider did not return a runnable operation.'
      );
    }

    return this.monitorVideoGeneration({
      input,
      operationName,
      sceneId: operation.sceneId ?? config.sceneId,
      initialStatus: operationStatus
    });
  }

  private async executeTextToImage(input: VeoExecutionRequest): Promise<VeoExecutionResult> {
    const config = resolveTextToImageConfig(input.aspectRatioCode);
    const uploadedReferenceMediaIds = await Promise.all(
      input.inputMediaUrls.map((mediaUrl) => this.uploadInputImage(input, mediaUrl))
    );

    const response = await this.fetchWithTransientRetries(
      `${GOOGLE_VEO.apiBase}/projects/${config.projectId}/flowMedia:batchGenerateImages`,
      {
        method: 'POST',
        headers: buildGoogleHeaders(input),
        body: JSON.stringify({
          clientContext: {
            projectId: config.projectId,
            tool: 'PINHOLE',
            sessionId: `;${Date.now()}`,
            recaptchaContext: {
              token: input.runtime.captchaToken ?? '',
              applicationType: 'RECAPTCHA_APPLICATION_TYPE_WEB'
            }
          },
          mediaGenerationContext: {
            batchId: crypto.randomUUID()
          },
          useNewMedia: true,
          requests: [
            {
              clientContext: {
                projectId: config.projectId,
                tool: 'PINHOLE',
                sessionId: `;${Date.now()}`,
                recaptchaContext: {
                  token: input.runtime.captchaToken ?? '',
                  applicationType: 'RECAPTCHA_APPLICATION_TYPE_WEB'
                }
              },
              imageModelName: 'GEM_PIX_2',
              imageAspectRatio: config.apiAspect,
              structuredPrompt: {
                parts: [{ text: input.promptText }]
              },
              seed: config.seed,
              imageInputs: uploadedReferenceMediaIds.map((mediaId) => ({
                imageInputType: 'IMAGE_INPUT_TYPE_REFERENCE',
                name: mediaId
              }))
            }
          ]
        })
      }
    );

    const result = await this.readImageGenerationResult(response);
    const generatedImage = readGeneratedImage(result);

    if (!generatedImage.mediaUrl && !generatedImage.mediaBase64) {
      throw retryableError(
        503,
        'PROVIDER_IMAGE_MISSING',
        'Provider image generation finished without a downloadable image payload.',
        30000
      );
    }

    return {
      status: 'completed',
      mediaUrl: generatedImage.mediaUrl ?? undefined,
      mediaBase64: generatedImage.mediaBase64 ?? undefined,
      mimeType: generatedImage.mimeType,
      fileName: generatedImage.fileName
    };
  }

  private async executeImageToVideo(input: VeoExecutionRequest): Promise<VeoExecutionResult> {
    if (input.inputMediaUrls.length < 1 || input.inputMediaUrls.length > 2) {
      throw fatalError(
        400,
        'UNSUPPORTED_INPUT_MEDIA_COUNT',
        'IMAGE_TO_VIDEO currently supports one or two input images.'
      );
    }

    const hasEndImage = input.inputMediaUrls.length === 2;
    const config = resolveImageToVideoConfig(input.aspectRatioCode, hasEndImage);
    const uploadedStartMediaId = await this.uploadInputImage(input, input.inputMediaUrls[0]!);
    const uploadedEndMediaId = hasEndImage
      ? await this.uploadInputImage(input, input.inputMediaUrls[1]!)
      : null;
    const endpoint = hasEndImage
      ? 'batchAsyncGenerateVideoStartAndEndImage'
      : 'batchAsyncGenerateVideoStartImage';

    const requestPayload: Record<string, unknown> = {
      aspectRatio: config.apiAspect,
      seed: config.seed,
      textInput: {
        structuredPrompt: {
          parts: [{ text: input.promptText }]
        }
      },
      videoModelKey: config.modelKey,
      startImage: {
        mediaId: uploadedStartMediaId
      },
      metadata: {}
    };

    if (uploadedEndMediaId) {
      requestPayload.endImage = {
        mediaId: uploadedEndMediaId
      };
    }

    const response = await this.fetchWithTransientRetries(`${GOOGLE_VEO.apiBase}/video:${endpoint}`, {
      method: 'POST',
      headers: buildGoogleHeaders(input),
      body: JSON.stringify({
        mediaGenerationContext: {
          batchId: crypto.randomUUID(),
          audioFailurePreference: 'BLOCK_SILENCED_VIDEOS'
        },
        clientContext: {
          projectId: config.projectId,
          tool: 'PINHOLE',
          userPaygateTier: 'PAYGATE_TIER_TWO',
          sessionId: `;${Date.now()}`,
          recaptchaContext: {
            token: input.runtime.captchaToken ?? '',
            applicationType: 'RECAPTCHA_APPLICATION_TYPE_WEB'
          }
        },
        requests: [
          requestPayload
        ],
        useV2ModelConfig: true
      })
    });

    const result = await this.readOperationResult(response);
    const operation = readFirstOperation(result);
    const operationName = operation?.operation?.name;
    const operationStatus = readOperationStatus(operation);

    if (!operationName || !operationStatus) {
      throw fatalError(
        502,
        'PROVIDER_RESPONSE_INVALID',
        'Provider did not return a runnable image-to-video operation.'
      );
    }

    return this.monitorVideoGeneration({
      input,
      operationName,
      sceneId: operation.sceneId ?? config.sceneId,
      initialStatus: operationStatus
    });
  }

  private async uploadInputImage(input: VeoExecutionRequest, mediaUrl: string) {
    const media = await this.storageService.readMedia(mediaUrl);
    const response = await this.fetchWithTransientRetries(`${GOOGLE_VEO.apiBase}/flow/uploadImage`, {
      method: 'POST',
      headers: buildGoogleHeaders(input),
      body: JSON.stringify({
        clientContext: {
          projectId: GOOGLE_VEO.imageProjectId,
          sessionId: `;${Date.now()}`,
          tool: 'PINHOLE'
        },
        imageBytes: media.content.toString('base64'),
        isUserUploaded: true,
        isHidden: false,
        mimeType: media.mimeType,
        fileName: media.fileName
      })
    });

    const payload = await this.readUploadResponse(response);
    const mediaId = findMediaId(payload);
    if (!mediaId) {
      throw retryableError(
        503,
        'UPLOAD_RESPONSE_INVALID',
        'Provider upload response did not include a media id.',
        30000
      );
    }

    return mediaId;
  }

  private async monitorVideoGeneration(input: {
    input: VeoExecutionRequest;
    operationName: string;
    sceneId: string;
    initialStatus: string;
  }): Promise<VeoExecutionResult> {
    const startedAt = Date.now();
    const maxDurationMs = 10 * 60 * 1000;
    let currentStatus = input.initialStatus;
    let checkCount = 0;
    let intervalMs = 10000;

    while (Date.now() - startedAt <= maxDurationMs) {
      if (checkCount > 0) {
        await this.sleep(intervalMs);
      }

      const response = await this.fetchWithTransientRetries(
        `${GOOGLE_VEO.apiBase}/video:batchCheckAsyncVideoGenerationStatus`,
        {
          method: 'POST',
          headers: buildGoogleHeaders(input.input, {
            contentType: 'application/json'
          }),
          body: JSON.stringify({
            operations: [
              {
                operation: {
                  name: input.operationName
                },
                sceneId: input.sceneId,
                status: currentStatus
              }
            ]
          })
        }
      );

      const result = await this.readOperationResult(response);
      const operation = readFirstOperation(result);
      const nextStatus = readOperationStatus(operation);

      if (!operation || !nextStatus) {
        throw retryableError(
          503,
          'PROVIDER_STATUS_INVALID',
          'Provider status payload is missing operation state.',
          15000
        );
      }

      if (isCompletedStatus(nextStatus)) {
        const videoUrl = readVideoUrl(operation);
        if (!videoUrl) {
          throw retryableError(
            503,
            'PROVIDER_VIDEO_URL_MISSING',
            'Provider completed the job but did not return a video url.',
            30000
          );
        }

        return {
          status: 'completed',
          mediaUrl: videoUrl,
          mimeType: 'video/mp4',
          fileName: deriveFileNameFromUrl(videoUrl)
        };
      }

      if (nextStatus === 'MEDIA_GENERATION_STATUS_FAILED') {
        const errorMessage = readOperationErrorMessage(result, operation);
        if (isUnusualActivityMessage(errorMessage)) {
          throw retryableError(
            503,
            'PROVIDER_UNUSUAL_ACTIVITY',
            errorMessage,
            PROVIDER_UNUSUAL_ACTIVITY_RETRY_MS
          );
        }

        if (isHighTrafficMessage(errorMessage)) {
          throw retryableError(503, 'PROVIDER_HIGH_TRAFFIC', errorMessage, 30000);
        }

        throw fatalError(400, 'PROVIDER_GENERATION_FAILED', errorMessage);
      }

      currentStatus = nextStatus;
      checkCount += 1;
      intervalMs = nextPollInterval(checkCount, intervalMs);
    }

    throw retryableError(503, 'PROVIDER_TIMEOUT', 'Provider video generation timed out.', 60000);
  }

  private async readOperationResult(response: Response) {
    if (!response.ok) {
      throw await classifyProviderHttpError(response);
    }

    return (await response.json()) as OperationResult;
  }

  private async readUploadResponse(response: Response) {
    if (!response.ok) {
      throw await classifyProviderHttpError(response);
    }

    const responseText = await response.text();
    try {
      return JSON.parse(responseText) as Record<string, unknown>;
    } catch {
      throw retryableError(
        503,
        'UPLOAD_RESPONSE_INVALID',
        'Provider upload response is not valid JSON.',
        30000
      );
    }
  }

  private async readImageGenerationResult(response: Response) {
    if (!response.ok) {
      throw await classifyProviderHttpError(response);
    }

    return (await response.json()) as Record<string, unknown>;
  }

  private async fetchWithTransientRetries(url: string, init: RequestInit) {
    let lastError: unknown;

    for (let attempt = 1; attempt <= TRANSIENT_PROVIDER_FETCH_MAX_ATTEMPTS; attempt += 1) {
      try {
        const response = await fetch(url, init);
        if (
          response.ok ||
          !isTransientProviderHttpStatus(response.status) ||
          attempt === TRANSIENT_PROVIDER_FETCH_MAX_ATTEMPTS
        ) {
          return response;
        }
      } catch (error) {
        lastError = error;
        if (attempt === TRANSIENT_PROVIDER_FETCH_MAX_ATTEMPTS) {
          break;
        }
      }

      await this.sleep(attempt * TRANSIENT_PROVIDER_FETCH_BASE_DELAY_MS);
    }

    if (lastError instanceof Error) {
      throw lastError;
    }

    throw new Error(`Provider request failed after ${TRANSIENT_PROVIDER_FETCH_MAX_ATTEMPTS} attempts.`);
  }
}

class ProviderGatewayError extends Error {
  constructor(
    public readonly httpStatus: number,
    public readonly body: Extract<
      VeoExecutionResult,
      | { status: 'rate_limited' }
      | { status: 'retryable_error' }
      | { status: 'fatal_error' }
    >
  ) {
    super(body.message);
    this.name = 'ProviderGatewayError';
  }
}

function fatalError(httpStatus: number, errorCode: string, message: string) {
  return new ProviderGatewayError(httpStatus, {
    status: 'fatal_error',
    errorCode,
    message
  });
}

function retryableError(
  httpStatus: number,
  errorCode: string,
  message: string,
  retryAfterMs: number
) {
  return new ProviderGatewayError(httpStatus, {
    status: 'retryable_error',
    errorCode,
    message,
    retryAfterMs
  });
}

function rateLimitedError(message: string, retryAfterMs?: number) {
  return new ProviderGatewayError(429, {
    status: 'rate_limited',
    errorCode: 'RATE_LIMITED',
    message,
    retryAfterMs
  });
}

async function classifyProviderHttpError(response: Response) {
  const rawText = await response.text();
  const payload = tryParseJson(rawText);
  const message =
    (readErrorMessage(payload) ?? rawText.trim()) ||
    `Provider request failed with status ${response.status}.`;
  const errorCode = readErrorCode(payload);
  const evidence = `${message}\n${rawText}`;

  if (response.status === 429) {
    return rateLimitedError(message, readRetryAfterMs(response.headers) ?? 120000);
  }

  if (isUnusualActivityError(response.status, errorCode, evidence)) {
    return retryableError(
      503,
      'PROVIDER_UNUSUAL_ACTIVITY',
      message,
      PROVIDER_UNUSUAL_ACTIVITY_RETRY_MS
    );
  }

  if (isCaptchaRejected(response.status, errorCode, message)) {
    return retryableError(403, 'CAPTCHA_REJECTED', message, 5000);
  }

  if (response.status === 502 || response.status === 503 || response.status === 504) {
    return retryableError(
      response.status,
      errorCode ?? 'PROVIDER_TEMPORARY_ERROR',
      message,
      readRetryAfterMs(response.headers) ?? 30000
    );
  }

  if (response.status >= 500) {
    return retryableError(
      503,
      errorCode ?? 'PROVIDER_TEMPORARY_ERROR',
      message,
      readRetryAfterMs(response.headers) ?? 30000
    );
  }

  return fatalError(response.status, errorCode ?? 'PROVIDER_FATAL_ERROR', message);
}

function resolveTextToVideoConfig(aspectRatioCode: VeoExecutionRequest['aspectRatioCode']): ProviderConfig {
  if (aspectRatioCode === '9:16') {
    return {
      apiAspect: 'VIDEO_ASPECT_RATIO_PORTRAIT',
      ...GOOGLE_VEO.textToVideo.portrait
    };
  }

  return {
    apiAspect: 'VIDEO_ASPECT_RATIO_LANDSCAPE',
    ...GOOGLE_VEO.textToVideo.landscape
  };
}

function resolveTextToImageConfig(
  aspectRatioCode: VeoExecutionRequest['aspectRatioCode']
): ImageGenerationConfig {
  if (aspectRatioCode === '9:16') {
    return {
      apiAspect: 'IMAGE_ASPECT_RATIO_PORTRAIT',
      ...GOOGLE_VEO.textToImage.portrait
    };
  }

  return {
    apiAspect: 'IMAGE_ASPECT_RATIO_LANDSCAPE',
    ...GOOGLE_VEO.textToImage.landscape
  };
}

function resolveImageToVideoConfig(
  aspectRatioCode: VeoExecutionRequest['aspectRatioCode'],
  hasEndImage: boolean
): ProviderConfig {
  if (aspectRatioCode === '9:16') {
    return {
      apiAspect: 'VIDEO_ASPECT_RATIO_PORTRAIT',
      ...(hasEndImage
        ? GOOGLE_VEO.imageToVideo.portraitWithEndImage
        : GOOGLE_VEO.imageToVideo.portrait)
    };
  }

  return {
    apiAspect: 'VIDEO_ASPECT_RATIO_LANDSCAPE',
    ...(hasEndImage
      ? GOOGLE_VEO.imageToVideo.landscapeWithEndImage
      : GOOGLE_VEO.imageToVideo.landscape)
  };
}

function buildGoogleHeaders(
  input: VeoExecutionRequest,
  options: {
    contentType?: string;
  } = {}
) {
  const headers = new Headers({
    accept: '*/*',
    'accept-language': 'en-US,en;q=0.9',
    origin: 'https://labs.google',
    referer: 'https://labs.google/',
    priority: 'u=1, i',
    'sec-fetch-dest': 'empty',
    'sec-fetch-mode': 'cors',
    'sec-fetch-site': 'cross-site',
    'sec-ch-ua': '"Google Chrome";v="147", "Not.A/Brand";v="8", "Chromium";v="147"',
    'sec-ch-ua-mobile': '?0',
    'sec-ch-ua-platform': '"Windows"',
    'user-agent':
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/147.0.0.0 Safari/537.36',
    'x-browser-channel': 'stable',
    'x-browser-copyright': 'Copyright 2026 Google LLC. All Rights Reserved.',
    'x-browser-year': '2026',
    'content-type': options.contentType ?? 'text/plain;charset=UTF-8'
  });

  for (const [headerName, headerValue] of Object.entries(input.runtime.headers ?? {})) {
    if (typeof headerValue === 'string' && headerValue.trim()) {
      headers.set(headerName, headerValue.trim());
    }
  }

  const cookieValue = input.runtime.cookieValue;
  if (cookieValue) {
    headers.set('cookie', cookieValue);
  }

  if (input.runtime.accessToken) {
    headers.set('authorization', `Bearer ${input.runtime.accessToken}`);
  }

  return headers;
}

function readFirstOperation(result: OperationResult | null) {
  return result?.operations?.[0] ?? null;
}

function readOperationStatus(operation: OperationEntry | null) {
  return operation?.status ?? operation?.operation?.status ?? null;
}

function isCompletedStatus(status: string) {
  return (
    status === 'COMPLETED' ||
    status === 'MEDIA_GENERATION_STATUS_COMPLETED' ||
    status === 'MEDIA_GENERATION_STATUS_SUCCESSFUL'
  );
}

function readVideoUrl(operation: OperationEntry) {
  return (
    operation.operation?.response?.video?.videoUrl ??
    operation.operation?.response?.video?.fifeUrl ??
    operation.operation?.metadata?.video?.videoUrl ??
    operation.operation?.metadata?.video?.fifeUrl ??
    null
  );
}

function readOperationErrorMessage(
  result: OperationResult | null,
  operation: OperationEntry
) {
  return (
    operation.operation?.error?.message ??
    operation.error?.message ??
    readErrorMessage(result) ??
    'Provider video generation failed.'
  );
}

function isHighTrafficMessage(message: string) {
  const normalized = message.toLowerCase();
  return normalized.includes('high_traffic') || normalized.includes('public_error_high_traffic');
}

function isUnusualActivityMessage(message: string) {
  const normalized = message.toLowerCase();
  return (
    normalized.includes('unusual_activity') ||
    normalized.includes('public_error_unusual_activity')
  );
}

function nextPollInterval(checkCount: number, currentInterval: number) {
  if (checkCount <= 1) {
    return 10000;
  }

  if (checkCount === 2) {
    return 15000;
  }

  if (checkCount === 3) {
    return 20000;
  }

  if (checkCount <= 5) {
    return 30000;
  }

  return Math.min(60000, currentInterval + 5000);
}

function findMediaId(payload: Record<string, unknown>) {
  const directMedia = payload.media;
  if (directMedia && typeof directMedia === 'object') {
    const directMediaRecord = directMedia as Record<string, unknown>;
    if (typeof directMediaRecord.name === 'string' && isUuidLike(directMediaRecord.name)) {
      return directMediaRecord.name;
    }

    for (const key of ['mediaId', 'id', 'mediaGenerationId', 'imageId', 'assetId', 'resourceId']) {
      if (typeof directMediaRecord[key] === 'string') {
        return directMediaRecord[key] as string;
      }
    }
  }

  return findUuid(payload);
}

function readGeneratedImage(payload: Record<string, unknown>) {
  const candidates = extractGeneratedImageCandidates(payload);
  const firstImage = candidates[0];

  if (!firstImage) {
    return {
      mediaUrl: null,
      mediaBase64: null,
      mimeType: 'image/png',
      fileName: 'generated-image.png'
    };
  }

  const mediaUrl =
    readString(firstImage.imageUrl) ??
    readString(firstImage.fifeUrl) ??
    readString(firstImage.url) ??
    null;
  const mediaBase64 =
    readString(firstImage.encodedImage) ??
    readString(firstImage.base64) ??
    null;

  return {
    mediaUrl,
    mediaBase64,
    mimeType: 'image/png',
    fileName: deriveImageFileName(mediaUrl)
  };
}

function extractGeneratedImageCandidates(payload: Record<string, unknown>) {
  const media = payload.media;
  if (Array.isArray(media)) {
    const generated = media
      .map((entry) => {
        if (!entry || typeof entry !== 'object') {
          return null;
        }

        const image = (entry as Record<string, unknown>).image;
        if (!image || typeof image !== 'object') {
          return null;
        }

        const generatedImage = (image as Record<string, unknown>).generatedImage;
        return generatedImage && typeof generatedImage === 'object'
          ? (generatedImage as Record<string, unknown>)
          : null;
      })
      .filter((entry): entry is Record<string, unknown> => Boolean(entry));

    if (generated.length > 0) {
      return generated;
    }
  }

  const imagePanels = payload.imagePanels;
  if (Array.isArray(imagePanels) && imagePanels.length > 0) {
    const generated = imagePanels.flatMap((panel) => {
      if (!panel || typeof panel !== 'object') {
        return [];
      }

      const generatedImages = (panel as Record<string, unknown>).generatedImages;
      return Array.isArray(generatedImages)
        ? generatedImages.filter(
            (entry): entry is Record<string, unknown> => Boolean(entry) && typeof entry === 'object'
          )
        : [];
    });

    if (generated.length > 0) {
      return generated;
    }
  }

  const generatedImages = payload.generatedImages;
  if (Array.isArray(generatedImages) && generatedImages.length > 0) {
    return generatedImages.filter(
      (entry): entry is Record<string, unknown> => Boolean(entry) && typeof entry === 'object'
    );
  }

  const images = payload.images;
  if (Array.isArray(images) && images.length > 0) {
    return images.filter(
      (entry): entry is Record<string, unknown> => Boolean(entry) && typeof entry === 'object'
    );
  }

  return [];
}

function findUuid(value: unknown): string | null {
  if (!value || typeof value !== 'object') {
    return null;
  }

  for (const nestedValue of Object.values(value as Record<string, unknown>)) {
    if (typeof nestedValue === 'string' && isUuidLike(nestedValue)) {
      return nestedValue;
    }

    if (nestedValue && typeof nestedValue === 'object') {
      const found = findUuid(nestedValue);
      if (found) {
        return found;
      }
    }
  }

  return null;
}

function isUuidLike(value: string) {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
}

function deriveFileNameFromUrl(mediaUrl: string) {
  try {
    const parsedUrl = new URL(mediaUrl);
    return decodeURIComponent(parsedUrl.pathname.split('/').filter(Boolean).pop() ?? 'result.mp4');
  } catch {
    return 'result.mp4';
  }
}

function deriveImageFileName(mediaUrl: string | null) {
  if (!mediaUrl) {
    return 'generated-image.png';
  }

  try {
    const parsedUrl = new URL(mediaUrl);
    const lastSegment = decodeURIComponent(
      parsedUrl.pathname.split('/').filter(Boolean).pop() ?? 'generated-image.png'
    );
    return lastSegment.includes('.') ? lastSegment : `${lastSegment}.png`;
  } catch {
    return 'generated-image.png';
  }
}

function readString(value: unknown) {
  return typeof value === 'string' && value.trim() ? value : null;
}

function tryParseJson(rawText: string) {
  if (!rawText.trim()) {
    return null;
  }

  try {
    return JSON.parse(rawText) as Record<string, unknown>;
  } catch {
    return null;
  }
}

function readErrorMessage(payload: unknown): string | null {
  if (!payload || typeof payload !== 'object') {
    return null;
  }

  const record = payload as Record<string, unknown>;

  if (typeof record.message === 'string' && record.message.trim()) {
    return record.message;
  }

  const error = record.error;
  if (error && typeof error === 'object') {
    const errorRecord = error as Record<string, unknown>;
    if (typeof errorRecord.message === 'string' && errorRecord.message.trim()) {
      return errorRecord.message;
    }
  }

  return null;
}

function readErrorCode(payload: unknown): string | null {
  if (!payload || typeof payload !== 'object') {
    return null;
  }

  const record = payload as Record<string, unknown>;
  if (typeof record.errorCode === 'string' && record.errorCode.trim()) {
    return record.errorCode.trim().toUpperCase();
  }

  const error = record.error;
  if (error && typeof error === 'object') {
    const errorRecord = error as Record<string, unknown>;
    if (typeof errorRecord.status === 'string' && errorRecord.status.trim()) {
      return errorRecord.status.trim().toUpperCase();
    }
  }

  return null;
}

function isCaptchaRejected(status: number, errorCode: string | null, message: string) {
  if (status !== 400 && status !== 403) {
    return false;
  }

  const normalizedMessage = message.toLowerCase();
  const normalizedCode = errorCode?.toUpperCase() ?? '';

  return (
    normalizedCode.includes('CAPTCHA') ||
    normalizedCode.includes('RECAPTCHA') ||
    normalizedCode === 'PERMISSION_DENIED' ||
    normalizedMessage.includes('captcha') ||
    normalizedMessage.includes('recaptcha') ||
    normalizedMessage.includes('permission_denied')
  );
}

function isUnusualActivityError(status: number, errorCode: string | null, evidence: string) {
  if (status !== 400 && status !== 403) {
    return false;
  }

  const normalizedCode = errorCode?.toUpperCase() ?? '';
  const normalizedEvidence = evidence.toLowerCase();

  if (
    normalizedEvidence.includes('unusual_activity') ||
    normalizedEvidence.includes('public_error_unusual_activity')
  ) {
    return true;
  }

  return normalizedCode === 'PUBLIC_ERROR_UNUSUAL_ACTIVITY';
}

function isTransientProviderHttpStatus(status: number) {
  return status === 408 || status === 502 || status === 503 || status === 504;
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

export type { ProviderGatewayHttpResult };
