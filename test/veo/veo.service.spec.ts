import { Test } from '@nestjs/testing';

import {
  BROWSER_RUNTIME_BRIDGE,
  VEO_HTTP_CLIENT,
  VeoService
} from '../../src/modules/veo/veo.service';

describe('VeoService', () => {
  it('hydrates runtime material then delegates text-to-video execution', async () => {
    const getRuntimeMaterial = jest.fn().mockResolvedValue({
      accountCode: 'ACC00000001',
      cookieValue: 'SID=abc',
      accessToken: 'access-token',
      captchaToken: 'captcha-token',
      headers: {
        'x-browser-validation': 'ok'
      }
    });
    const execute = jest.fn().mockResolvedValue({
      status: 'completed',
      mediaUrl: 'https://provider.example.com/output.mp4',
      mimeType: 'video/mp4',
      fileName: 'result.mp4'
    });

    const moduleRef = await Test.createTestingModule({
      providers: [
        VeoService,
        {
          provide: BROWSER_RUNTIME_BRIDGE,
          useValue: {
            getRuntimeMaterial
          }
        },
        {
          provide: VEO_HTTP_CLIENT,
          useValue: {
            execute
          }
        }
      ]
    }).compile();

    const service = moduleRef.get(VeoService);
    const result = await service.executeJob({
      jobCode: 'JOB00000001',
      accountCode: 'ACC00000001',
      cookieValue: 'SID=abc',
      operationCode: 'TEXT_TO_VIDEO',
      promptText: 'A cinematic product reveal for a premium skincare bottle.',
      aspectRatioCode: '16:9',
      inputMediaUrls: []
    });

    expect(getRuntimeMaterial).toHaveBeenCalledWith({
      accountCode: 'ACC00000001',
      operationCode: 'TEXT_TO_VIDEO',
      cookieValue: 'SID=abc',
      runtimePrincipalTypeCode: null,
      runtimePrincipalValue: null
    });
    expect(execute).toHaveBeenCalledWith(
      expect.objectContaining({
        jobCode: 'JOB00000001',
        inputMediaUrls: [],
        runtime: expect.objectContaining({
          accessToken: 'access-token',
          captchaToken: 'captcha-token'
        })
      })
    );
    expect(result.status).toBe('completed');
  });

  it('passes prepared reference urls into image-to-video execution', async () => {
    const getRuntimeMaterial = jest.fn().mockResolvedValue({
      accountCode: 'ACC00000001',
      cookieValue: 'SID=abc',
      accessToken: 'access-token',
      captchaToken: 'captcha-token',
      headers: {}
    });
    const execute = jest.fn().mockResolvedValue({
      status: 'completed',
      mediaUrl: 'https://provider.example.com/output.mp4',
      mimeType: 'video/mp4',
      fileName: 'result.mp4'
    });

    const moduleRef = await Test.createTestingModule({
      providers: [
        VeoService,
        {
          provide: BROWSER_RUNTIME_BRIDGE,
          useValue: {
            getRuntimeMaterial
          }
        },
        {
          provide: VEO_HTTP_CLIENT,
          useValue: {
            execute
          }
        }
      ]
    }).compile();

    const service = moduleRef.get(VeoService);
    await service.executeJob({
      jobCode: 'JOB00000002',
      accountCode: 'ACC00000001',
      cookieValue: 'SID=abc',
      operationCode: 'IMAGE_TO_VIDEO',
      promptText: 'Turn the reference shot into a polished launch video.',
      aspectRatioCode: '16:9',
      inputMediaUrls: ['gs://media-bucket/execution/jobs/JOB00000002/input/reference-start.png']
    });

    expect(execute).toHaveBeenCalledWith(
      expect.objectContaining({
        operationCode: 'IMAGE_TO_VIDEO',
        inputMediaUrls: ['gs://media-bucket/execution/jobs/JOB00000002/input/reference-start.png']
      })
    );
  });

  it('invalidates the runtime lease when the provider rejects the captcha token', async () => {
    const getRuntimeMaterial = jest.fn().mockResolvedValue({
      accountCode: 'ACC00000001',
      cookieValue: 'SID=abc',
      accessToken: 'access-token',
      captchaToken: 'captcha-token',
      runtimeSourceKey: 'browser-a:11',
      browserId: 'browser-a',
      headers: {}
    });
    const invalidateRuntimeMaterial = jest.fn().mockResolvedValue(undefined);
    const execute = jest.fn().mockResolvedValue({
      status: 'retryable_error',
      errorCode: 'CAPTCHA_REJECTED',
      message: 'reCAPTCHA token was rejected by Google.',
      retryAfterMs: 5000,
      invalidateRuntime: true
    });

    const moduleRef = await Test.createTestingModule({
      providers: [
        VeoService,
        {
          provide: BROWSER_RUNTIME_BRIDGE,
          useValue: {
            getRuntimeMaterial,
            invalidateRuntimeMaterial
          }
        },
        {
          provide: VEO_HTTP_CLIENT,
          useValue: {
            execute
          }
        }
      ]
    }).compile();

    const service = moduleRef.get(VeoService);
    const result = await service.executeJob({
      jobCode: 'JOB00000003',
      accountCode: 'ACC00000001',
      cookieValue: 'SID=abc',
      operationCode: 'TEXT_TO_VIDEO',
      promptText: 'Retry after captcha rejection.',
      aspectRatioCode: '16:9',
      inputMediaUrls: []
    });

    expect(invalidateRuntimeMaterial).toHaveBeenCalledWith({
      runtimeSourceKey: 'browser-a:11',
      browserId: 'browser-a',
      captchaToken: 'captcha-token',
      reason: 'reCAPTCHA token was rejected by Google.',
      forceReload: true
    });
    expect(result).toMatchObject({
      status: 'retryable_error',
      errorCode: 'CAPTCHA_REJECTED'
    });
  });
});
