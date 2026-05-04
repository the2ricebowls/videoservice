import {
  BrowserRuntimeBridgeError,
  BrowserRuntimeBridgeService
} from '../../src/modules/veo/browser-runtime.bridge';

describe('BrowserRuntimeBridgeService', () => {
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

  it('loads runtime credentials from the external browser runtime service', async () => {
    process.env.VEO_BROWSER_RUNTIME_URL = 'http://127.0.0.1:3000';

    const fetchSpy = jest.spyOn(global, 'fetch').mockResolvedValue({
      ok: true,
      json: async () => ({
        accountCode: 'ACC00000001',
        cookieValue: 'SID=refreshed',
        accessToken: 'access-token',
        captchaToken: 'captcha-token',
        headers: {
          'x-browser-validation': 'ok'
        },
        browserId: 'browser-1',
        requestedEmail: 'worker@example.com',
        resolvedEmail: 'worker@example.com'
      })
    } as Response);

    const service = new BrowserRuntimeBridgeService();
    const result = await service.getRuntimeMaterial({
      accountCode: 'ACC00000001',
      operationCode: 'TEXT_TO_VIDEO',
      cookieValue: 'SID=abc',
      runtimePrincipalTypeCode: 'GOOGLE_EMAIL',
      runtimePrincipalValue: 'worker@example.com'
    });

    expect(fetchSpy).toHaveBeenCalledWith('http://127.0.0.1:3000/v1/runtime-material', {
      method: 'POST',
      headers: {
        'content-type': 'application/json'
      },
      body: JSON.stringify({
        accountCode: 'ACC00000001',
        operationCode: 'TEXT_TO_VIDEO',
        cookieValue: 'SID=abc',
        runtimePrincipalTypeCode: 'GOOGLE_EMAIL',
        runtimePrincipalValue: 'worker@example.com'
      })
    });
    expect(result.accessToken).toBe('access-token');
    expect(result.captchaToken).toBe('captcha-token');
    expect(result.headers['x-browser-validation']).toBe('ok');
    expect(result.browserId).toBe('browser-1');
  });

  it('raises a cookie invalid error when the runtime service rejects the session', async () => {
    process.env.VEO_BROWSER_RUNTIME_URL = 'http://127.0.0.1:3000';

    jest.spyOn(global, 'fetch').mockResolvedValue({
      ok: false,
      status: 409,
      headers: new Headers(),
      json: async () => ({
        errorCode: 'COOKIE_INVALID',
        message: 'Cookie expired in the browser runtime.'
      })
    } as Response);

    const service = new BrowserRuntimeBridgeService();

    await expect(
      service.getRuntimeMaterial({
        accountCode: 'ACC00000001',
        operationCode: 'TEXT_TO_VIDEO',
        cookieValue: 'SID=abc'
      })
    ).rejects.toMatchObject<Partial<BrowserRuntimeBridgeError>>({
      code: 'COOKIE_INVALID',
      message: 'Cookie expired in the browser runtime.'
    });
  });

  it('surfaces runtime unavailability with retry metadata', async () => {
    process.env.VEO_BROWSER_RUNTIME_URL = 'http://127.0.0.1:3000';

    jest.spyOn(global, 'fetch').mockResolvedValue({
      ok: false,
      status: 503,
      headers: new Headers({
        'retry-after': '30'
      }),
      json: async () => ({
        errorCode: 'BROWSER_RUNTIME_UNAVAILABLE',
        message: 'Browser pool is temporarily offline.'
      })
    } as Response);

    const service = new BrowserRuntimeBridgeService();

    await expect(
      service.getRuntimeMaterial({
        accountCode: 'ACC00000001',
        operationCode: 'TEXT_TO_VIDEO',
        cookieValue: 'SID=abc'
      })
    ).rejects.toMatchObject<Partial<BrowserRuntimeBridgeError>>({
      code: 'BROWSER_RUNTIME_UNAVAILABLE',
      retryAfterMs: 30000
    });
  });

  it('treats a runtime response without cookie material as a missing-cookie state', async () => {
    process.env.VEO_BROWSER_RUNTIME_URL = 'http://127.0.0.1:3000';

    jest.spyOn(global, 'fetch').mockResolvedValue({
      ok: true,
      status: 200,
      headers: new Headers(),
      json: async () => ({
        accountCode: 'ACC00000001',
        accessToken: 'access-token',
        captchaToken: 'captcha-token',
        headers: {}
      })
    } as Response);

    const service = new BrowserRuntimeBridgeService();

    await expect(
      service.getRuntimeMaterial({
        accountCode: 'ACC00000001',
        operationCode: 'TEXT_TO_VIDEO',
        cookieValue: null
      })
    ).rejects.toMatchObject<Partial<BrowserRuntimeBridgeError>>({
      code: 'COOKIE_MISSING',
      message: 'Browser runtime response must include a non-empty cookieValue.'
    });
  });

  it('reports captcha rejection back to the broker so the owning runtime can be invalidated', async () => {
    process.env.VEO_BROWSER_RUNTIME_URL = 'http://127.0.0.1:3000';

    const fetchSpy = jest.spyOn(global, 'fetch').mockResolvedValue({
      ok: true,
      status: 204,
      headers: new Headers()
    } as Response);

    const service = new BrowserRuntimeBridgeService();
    await service.invalidateRuntimeMaterial({
      runtimeSourceKey: 'browser-a:11',
      browserId: 'browser-a',
      captchaToken: 'captcha-token',
      reason: 'captcha rejected by provider',
      forceReload: true
    });

    expect(fetchSpy).toHaveBeenCalledWith(
      'http://127.0.0.1:3000/v1/runtime-material/invalidate',
      expect.objectContaining({
        method: 'POST',
        headers: {
          'content-type': 'application/json'
        },
        body: JSON.stringify({
          runtimeSourceKey: 'browser-a:11',
          browserId: 'browser-a',
          captchaToken: 'captcha-token',
          reason: 'captcha rejected by provider',
          forceReload: true
        })
      })
    );
  });
});
