import { VeoHttpClientService } from '../../src/modules/veo/veo-http.client';

describe('VeoHttpClientService', () => {
  const originalEnv = process.env;

  beforeEach(() => {
    process.env = {
      ...originalEnv
    };
    jest.restoreAllMocks();
  });

  afterAll(() => {
    process.env = originalEnv;
  });

  it('posts execution jobs to the provider gateway and returns a completed result', async () => {
    process.env.VEO_PROVIDER_GATEWAY_URL = 'http://127.0.0.1:4001';

    const fetchSpy = jest.spyOn(global, 'fetch').mockResolvedValue({
      ok: true,
      status: 200,
      headers: new Headers(),
      json: async () => ({
        status: 'completed',
        mediaUrl: 'https://provider.example.com/result.mp4',
        mimeType: 'video/mp4',
        fileName: 'result.mp4'
      })
    } as Response);

    const client = new VeoHttpClientService();
    const result = await client.execute({
      jobCode: 'JOB00000001',
      accountCode: 'ACC00000001',
      operationCode: 'TEXT_TO_VIDEO',
      promptText: 'A cinematic product reveal for a premium skincare bottle.',
      aspectRatioCode: '16:9',
      inputMediaUrls: [],
      runtime: {
        accountCode: 'ACC00000001',
        cookieValue: 'SID=abc',
        accessToken: 'access-token',
        captchaToken: 'captcha-token',
        headers: {
          'x-browser-validation': 'ok'
        }
      }
    });

    expect(fetchSpy).toHaveBeenCalledWith(
      'http://127.0.0.1:4001/v1/executions',
      expect.objectContaining({
        method: 'POST'
      })
    );
    const requestBody = JSON.parse(String(fetchSpy.mock.calls[0]?.[1]?.body));
    expect(requestBody).not.toHaveProperty('cookieValue');
    expect(result).toEqual({
      status: 'completed',
      mediaUrl: 'https://provider.example.com/result.mp4',
      mimeType: 'video/mp4',
      fileName: 'result.mp4'
    });
  });

  it('decodes mediaBase64 returned by the provider gateway for completed image jobs', async () => {
    process.env.VEO_PROVIDER_GATEWAY_URL = 'http://127.0.0.1:4001';

    jest.spyOn(global, 'fetch').mockResolvedValue({
      ok: true,
      status: 200,
      headers: new Headers(),
      json: async () => ({
        status: 'completed',
        mediaBase64: Buffer.from('generated-image-bytes').toString('base64'),
        mimeType: 'image/png',
        fileName: 'generated-key-visual.png'
      })
    } as Response);

    const client = new VeoHttpClientService();
    const result = await client.execute({
      jobCode: 'JOB00000040',
      accountCode: 'ACC00000001',
      operationCode: 'TEXT_TO_IMAGE',
      promptText: 'Generate a glossy product key visual.',
      aspectRatioCode: '16:9',
      inputMediaUrls: [],
      runtime: {
        accountCode: 'ACC00000001',
        cookieValue: 'SID=abc',
        accessToken: 'access-token',
        captchaToken: 'captcha-token',
        headers: {}
      }
    });

    expect(result).toEqual({
      status: 'completed',
      mediaBuffer: Buffer.from('generated-image-bytes'),
      mimeType: 'image/png',
      fileName: 'generated-key-visual.png'
    });
  });

  it('classifies 429 responses as rate limits', async () => {
    process.env.VEO_PROVIDER_GATEWAY_URL = 'http://127.0.0.1:4001';

    jest.spyOn(global, 'fetch').mockResolvedValue({
      ok: false,
      status: 429,
      headers: new Headers({
        'retry-after': '120'
      }),
      json: async () => ({
        errorCode: 'RATE_LIMITED',
        message: 'Provider asked the account to cool down.'
      })
    } as Response);

    const client = new VeoHttpClientService();
    const result = await client.execute({
      jobCode: 'JOB00000001',
      accountCode: 'ACC00000001',
      operationCode: 'TEXT_TO_VIDEO',
      promptText: 'A cinematic product reveal for a premium skincare bottle.',
      aspectRatioCode: '16:9',
      inputMediaUrls: [],
      runtime: {
        accountCode: 'ACC00000001',
        cookieValue: 'SID=abc',
        accessToken: 'access-token',
        captchaToken: 'captcha-token',
        headers: {}
      }
    });

    expect(result).toEqual({
      status: 'rate_limited',
      errorCode: 'RATE_LIMITED',
      message: 'Provider asked the account to cool down.',
      retryAfterMs: 120000
    });
  });

  it('treats 503 gateway responses as retryable provider errors', async () => {
    process.env.VEO_PROVIDER_GATEWAY_URL = 'http://127.0.0.1:4001';

    jest.spyOn(global, 'fetch').mockResolvedValue({
      ok: false,
      status: 503,
      headers: new Headers({
        'retry-after': '15'
      }),
      json: async () => ({
        errorCode: 'PROVIDER_TEMPORARY_ERROR',
        message: 'Gateway is restarting.'
      })
    } as Response);

    const client = new VeoHttpClientService();
    const result = await client.execute({
      jobCode: 'JOB00000001',
      accountCode: 'ACC00000001',
      operationCode: 'TEXT_TO_VIDEO',
      promptText: 'A cinematic product reveal for a premium skincare bottle.',
      aspectRatioCode: '16:9',
      inputMediaUrls: [],
      runtime: {
        accountCode: 'ACC00000001',
        cookieValue: 'SID=abc',
        accessToken: 'access-token',
        captchaToken: 'captcha-token',
        headers: {}
      }
    });

    expect(result).toEqual({
      status: 'retryable_error',
      errorCode: 'PROVIDER_TEMPORARY_ERROR',
      message: 'Gateway is restarting.',
      retryAfterMs: 15000
    });
  });

  it('classifies captcha rejection responses as retryable runtime invalidations', async () => {
    process.env.VEO_PROVIDER_GATEWAY_URL = 'http://127.0.0.1:4001';

    jest.spyOn(global, 'fetch').mockResolvedValue({
      ok: false,
      status: 403,
      headers: new Headers(),
      json: async () => ({
        errorCode: 'CAPTCHA_REJECTED',
        message: 'reCAPTCHA token was rejected by Google.'
      })
    } as Response);

    const client = new VeoHttpClientService();
    const result = await client.execute({
      jobCode: 'JOB00000001',
      accountCode: 'ACC00000001',
      operationCode: 'TEXT_TO_VIDEO',
      promptText: 'A cinematic product reveal for a premium skincare bottle.',
      aspectRatioCode: '16:9',
      inputMediaUrls: [],
      runtime: {
        accountCode: 'ACC00000001',
        cookieValue: 'SID=abc',
        accessToken: 'access-token',
        captchaToken: 'captcha-token',
        headers: {}
      }
    });

    expect(result).toEqual({
      status: 'retryable_error',
      errorCode: 'CAPTCHA_REJECTED',
      message: 'reCAPTCHA token was rejected by Google.',
      retryAfterMs: 5000,
      invalidateRuntime: true
    });
  });
});
