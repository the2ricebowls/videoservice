import { Test } from '@nestjs/testing';

import { GcpStorageService } from '../../src/modules/storage/gcp-storage.service';
import { ProviderGatewayService } from '../../src/modules/provider-gateway/provider-gateway.service';

describe('ProviderGatewayService', () => {
  beforeEach(() => {
    jest.restoreAllMocks();
  });

  it('executes text-to-video against Google Labs and returns a completed video url', async () => {
    const fetchSpy = jest
      .spyOn(global, 'fetch')
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        headers: new Headers(),
        json: async () => ({
          operations: [
            {
              status: 'MEDIA_GENERATION_STATUS_PENDING',
              sceneId: 'scene-landscape',
              operation: {
                name: 'operations/text-1',
                status: 'MEDIA_GENERATION_STATUS_PENDING'
              }
            }
          ]
        })
      } as Response)
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        headers: new Headers(),
        json: async () => ({
          operations: [
            {
              status: 'MEDIA_GENERATION_STATUS_COMPLETED',
              operation: {
                status: 'MEDIA_GENERATION_STATUS_COMPLETED',
                response: {
                  video: {
                    videoUrl: 'https://video.example.com/result.mp4'
                  }
                }
              }
            }
          ]
        })
      } as Response);

    const moduleRef = await Test.createTestingModule({
      providers: [
        ProviderGatewayService,
        {
          provide: GcpStorageService,
          useValue: {
            readMedia: jest.fn()
          }
        }
      ]
    }).compile();

    const service = moduleRef.get(ProviderGatewayService);
    jest.spyOn(service as any, 'sleep').mockResolvedValue(undefined);

    const result = await service.execute({
      jobCode: 'JOB00000021',
      accountCode: 'ACC00000013',
      cookieValue: 'SID=abc',
      operationCode: 'TEXT_TO_VIDEO',
      promptText: 'A cinematic silver robot walking through neon rain at night.',
      aspectRatioCode: '16:9',
      inputMediaUrls: [],
      runtime: {
        accountCode: 'ACC00000013',
        cookieValue: 'SID=abc',
        accessToken: 'access-token',
        captchaToken: 'captcha-token',
        headers: {
          'x-browser-validation': 'validator',
          'x-client-data': 'client-data'
        }
      }
    });

    const firstCall = fetchSpy.mock.calls[0];
    expect(firstCall?.[0]).toBe(
      'https://aisandbox-pa.googleapis.com/v1/video:batchAsyncGenerateVideoText'
    );

    const firstBody = JSON.parse(String(firstCall?.[1]?.body));
    const firstHeaders = new Headers(firstCall?.[1]?.headers as HeadersInit);

    expect(firstHeaders.get('authorization')).toBe('Bearer access-token');
    expect(firstHeaders.get('cookie')).toBe('SID=abc');
    expect(firstHeaders.get('x-browser-validation')).toBe('validator');
    expect(firstBody.clientContext.recaptchaContext.token).toBe('captcha-token');
    expect(firstBody.mediaGenerationContext.audioFailurePreference).toBe(
      'BLOCK_SILENCED_VIDEOS'
    );
    expect(firstBody.requests[0].textInput.structuredPrompt.parts[0].text).toBe(
      'A cinematic silver robot walking through neon rain at night.'
    );
    expect(firstBody.requests[0].aspectRatio).toBe('VIDEO_ASPECT_RATIO_LANDSCAPE');

    expect(result).toEqual({
      httpStatus: 200,
      body: {
        status: 'completed',
        mediaUrl: 'https://video.example.com/result.mp4',
        mimeType: 'video/mp4',
        fileName: 'result.mp4'
      }
    });
  });

  it('executes image-to-video by reading gs media, uploading it, and starting generation', async () => {
    const readMedia = jest.fn().mockResolvedValue({
      mediaUrl: 'gs://media-bucket/execution/jobs/JOB00000022/input/reference-start.png',
      fileName: 'reference-start.png',
      mimeType: 'image/png',
      byteSize: 18,
      content: Buffer.from('reference-bytes')
    });

    const fetchSpy = jest
      .spyOn(global, 'fetch')
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        headers: new Headers(),
        text: async () =>
          JSON.stringify({
            media: {
              name: '5e6bead3-8ec4-49a9-8f25-64a8746aa001'
            }
          })
      } as Response)
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        headers: new Headers(),
        json: async () => ({
          operations: [
            {
              status: 'MEDIA_GENERATION_STATUS_PENDING',
              sceneId: 'scene-image',
              operation: {
                name: 'operations/image-1',
                status: 'MEDIA_GENERATION_STATUS_PENDING'
              }
            }
          ]
        })
      } as Response)
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        headers: new Headers(),
        json: async () => ({
          operations: [
            {
              status: 'MEDIA_GENERATION_STATUS_COMPLETED',
              operation: {
                status: 'MEDIA_GENERATION_STATUS_COMPLETED',
                metadata: {
                  video: {
                    fifeUrl: 'https://video.example.com/image-result.mp4'
                  }
                }
              }
            }
          ]
        })
      } as Response);

    const moduleRef = await Test.createTestingModule({
      providers: [
        ProviderGatewayService,
        {
          provide: GcpStorageService,
          useValue: {
            readMedia
          }
        }
      ]
    }).compile();

    const service = moduleRef.get(ProviderGatewayService);
    jest.spyOn(service as any, 'sleep').mockResolvedValue(undefined);

    const result = await service.execute({
      jobCode: 'JOB00000022',
      accountCode: 'ACC00000013',
      cookieValue: 'SID=abc',
      operationCode: 'IMAGE_TO_VIDEO',
      promptText: 'Turn the still frame into a polished product reel.',
      aspectRatioCode: '9:16',
      inputMediaUrls: ['gs://media-bucket/execution/jobs/JOB00000022/input/reference-start.png'],
      runtime: {
        accountCode: 'ACC00000013',
        cookieValue: 'SID=abc',
        accessToken: 'access-token',
        captchaToken: 'captcha-token',
        headers: {}
      }
    });

    expect(readMedia).toHaveBeenCalledWith(
      'gs://media-bucket/execution/jobs/JOB00000022/input/reference-start.png'
    );

    const uploadCall = fetchSpy.mock.calls[0];
    expect(uploadCall?.[0]).toBe('https://aisandbox-pa.googleapis.com/v1/flow/uploadImage');
    const uploadBody = JSON.parse(String(uploadCall?.[1]?.body));
    expect(uploadBody.fileName).toBe('reference-start.png');
    expect(uploadBody.mimeType).toBe('image/png');
    expect(uploadBody.isUserUploaded).toBe(true);
    expect(uploadBody.isHidden).toBe(false);

    const generateCall = fetchSpy.mock.calls[1];
    expect(generateCall?.[0]).toBe(
      'https://aisandbox-pa.googleapis.com/v1/video:batchAsyncGenerateVideoStartImage'
    );
    const generateBody = JSON.parse(String(generateCall?.[1]?.body));
    expect(generateBody.mediaGenerationContext.audioFailurePreference).toBe(
      'BLOCK_SILENCED_VIDEOS'
    );
    expect(generateBody.requests[0].startImage.mediaId).toBe(
      '5e6bead3-8ec4-49a9-8f25-64a8746aa001'
    );
    expect(generateBody.requests[0].aspectRatio).toBe('VIDEO_ASPECT_RATIO_PORTRAIT');

    expect(result).toEqual({
      httpStatus: 200,
      body: {
        status: 'completed',
        mediaUrl: 'https://video.example.com/image-result.mp4',
        mimeType: 'video/mp4',
        fileName: 'image-result.mp4'
      }
    });
  });

  it('executes image-to-video with start and end images when two references are supplied', async () => {
    const readMedia = jest
      .fn()
      .mockResolvedValueOnce({
        mediaUrl: 'gs://media-bucket/execution/jobs/JOB00000026/input/reference-start.png',
        fileName: 'reference-start.png',
        mimeType: 'image/png',
        byteSize: 18,
        content: Buffer.from('reference-start-bytes')
      })
      .mockResolvedValueOnce({
        mediaUrl: 'gs://media-bucket/execution/jobs/JOB00000026/input/reference-end.png',
        fileName: 'reference-end.png',
        mimeType: 'image/png',
        byteSize: 18,
        content: Buffer.from('reference-end-bytes')
      });

    const fetchSpy = jest
      .spyOn(global, 'fetch')
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        headers: new Headers(),
        text: async () =>
          JSON.stringify({
            media: {
              name: '5e6bead3-8ec4-49a9-8f25-64a8746aa001'
            }
          })
      } as Response)
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        headers: new Headers(),
        text: async () =>
          JSON.stringify({
            media: {
              name: '5e6bead3-8ec4-49a9-8f25-64a8746aa002'
            }
          })
      } as Response)
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        headers: new Headers(),
        json: async () => ({
          operations: [
            {
              status: 'MEDIA_GENERATION_STATUS_PENDING',
              sceneId: 'scene-image',
              operation: {
                name: 'operations/image-2',
                status: 'MEDIA_GENERATION_STATUS_PENDING'
              }
            }
          ]
        })
      } as Response)
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        headers: new Headers(),
        json: async () => ({
          operations: [
            {
              status: 'MEDIA_GENERATION_STATUS_COMPLETED',
              operation: {
                status: 'MEDIA_GENERATION_STATUS_COMPLETED',
                metadata: {
                  video: {
                    fifeUrl: 'https://video.example.com/image-result-2.mp4'
                  }
                }
              }
            }
          ]
        })
      } as Response);

    const moduleRef = await Test.createTestingModule({
      providers: [
        ProviderGatewayService,
        {
          provide: GcpStorageService,
          useValue: {
            readMedia
          }
        }
      ]
    }).compile();

    const service = moduleRef.get(ProviderGatewayService);
    jest.spyOn(service as any, 'sleep').mockResolvedValue(undefined);

    const result = await service.execute({
      jobCode: 'JOB00000026',
      accountCode: 'ACC00000013',
      cookieValue: 'SID=abc',
      operationCode: 'IMAGE_TO_VIDEO',
      promptText: 'Morph the first shot into the second shot smoothly.',
      aspectRatioCode: '16:9',
      inputMediaUrls: [
        'gs://media-bucket/execution/jobs/JOB00000026/input/reference-start.png',
        'gs://media-bucket/execution/jobs/JOB00000026/input/reference-end.png'
      ],
      runtime: {
        accountCode: 'ACC00000013',
        cookieValue: 'SID=abc',
        accessToken: 'access-token',
        captchaToken: 'captcha-token',
        headers: {}
      }
    });

    expect(readMedia).toHaveBeenNthCalledWith(
      1,
      'gs://media-bucket/execution/jobs/JOB00000026/input/reference-start.png'
    );
    expect(readMedia).toHaveBeenNthCalledWith(
      2,
      'gs://media-bucket/execution/jobs/JOB00000026/input/reference-end.png'
    );

    const generateCall = fetchSpy.mock.calls[2];
    expect(generateCall?.[0]).toBe(
      'https://aisandbox-pa.googleapis.com/v1/video:batchAsyncGenerateVideoStartAndEndImage'
    );
    const generateBody = JSON.parse(String(generateCall?.[1]?.body));
    expect(generateBody.mediaGenerationContext.audioFailurePreference).toBe(
      'BLOCK_SILENCED_VIDEOS'
    );
    expect(generateBody.requests[0].startImage.mediaId).toBe(
      '5e6bead3-8ec4-49a9-8f25-64a8746aa001'
    );
    expect(generateBody.requests[0].endImage.mediaId).toBe(
      '5e6bead3-8ec4-49a9-8f25-64a8746aa002'
    );
    expect(generateBody.requests[0].videoModelKey).toBe('veo_3_1_interpolation_lite');

    expect(result).toEqual({
      httpStatus: 200,
      body: {
        status: 'completed',
        mediaUrl: 'https://video.example.com/image-result-2.mp4',
        mimeType: 'video/mp4',
        fileName: 'image-result-2.mp4'
      }
    });
  });

  it('executes text-to-image with reference assets and returns a completed image payload', async () => {
    const readMedia = jest.fn().mockResolvedValue({
      mediaUrl: 'gs://media-bucket/execution/jobs/JOB00000040/input/reference-start.png',
      fileName: 'reference-start.png',
      mimeType: 'image/png',
      byteSize: 18,
      content: Buffer.from('reference-bytes')
    });

    const fetchSpy = jest
      .spyOn(global, 'fetch')
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        headers: new Headers(),
        text: async () =>
          JSON.stringify({
            media: {
              name: '5e6bead3-8ec4-49a9-8f25-64a8746aa010'
            }
          })
      } as Response)
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        headers: new Headers(),
        json: async () => ({
          media: [
            {
              image: {
                generatedImage: {
                  encodedImage: Buffer.from('generated-image-bytes').toString('base64'),
                  imageUrl: 'https://image.example.com/generated-key-visual.png'
                }
              }
            }
          ]
        })
      } as Response);

    const moduleRef = await Test.createTestingModule({
      providers: [
        ProviderGatewayService,
        {
          provide: GcpStorageService,
          useValue: {
            readMedia
          }
        }
      ]
    }).compile();

    const service = moduleRef.get(ProviderGatewayService);

    const result = await service.execute({
      jobCode: 'JOB00000040',
      accountCode: 'ACC00000013',
      cookieValue: 'SID=abc',
      operationCode: 'TEXT_TO_IMAGE',
      promptText: 'Generate a premium key visual with glossy reflections and soft cinematic lighting.',
      aspectRatioCode: '16:9',
      inputMediaUrls: ['gs://media-bucket/execution/jobs/JOB00000040/input/reference-start.png'],
      runtime: {
        accountCode: 'ACC00000013',
        cookieValue: 'SID=abc',
        accessToken: 'access-token',
        captchaToken: 'captcha-token',
        headers: {
          'x-browser-validation': 'validator'
        }
      }
    });

    expect(readMedia).toHaveBeenCalledWith(
      'gs://media-bucket/execution/jobs/JOB00000040/input/reference-start.png'
    );

    const uploadCall = fetchSpy.mock.calls[0];
    expect(uploadCall?.[0]).toBe('https://aisandbox-pa.googleapis.com/v1/flow/uploadImage');

    const imageCall = fetchSpy.mock.calls[1];
    expect(imageCall?.[0]).toBe(
      'https://aisandbox-pa.googleapis.com/v1/projects/41413d8c-dab1-4a1b-b426-61d2a559aae8/flowMedia:batchGenerateImages'
    );

    const imageBody = JSON.parse(String(imageCall?.[1]?.body));
    const imageHeaders = new Headers(imageCall?.[1]?.headers as HeadersInit);

    expect(imageHeaders.get('authorization')).toBe('Bearer access-token');
    expect(imageBody.clientContext.recaptchaContext.token).toBe('captcha-token');
    expect(imageBody.requests[0].imageModelName).toBe('GEM_PIX_2');
    expect(imageBody.requests[0].imageAspectRatio).toBe('IMAGE_ASPECT_RATIO_LANDSCAPE');
    expect(imageBody.requests[0].imageInputs).toEqual([
      {
        imageInputType: 'IMAGE_INPUT_TYPE_REFERENCE',
        name: '5e6bead3-8ec4-49a9-8f25-64a8746aa010'
      }
    ]);

    expect(result).toEqual({
      httpStatus: 200,
      body: {
        status: 'completed',
        mediaUrl: 'https://image.example.com/generated-key-visual.png',
        mediaBase64: Buffer.from('generated-image-bytes').toString('base64'),
        mimeType: 'image/png',
        fileName: 'generated-key-visual.png'
      }
    });
  });

  it('maps HTTP 429 from Google into a rate-limited gateway response', async () => {
    jest.spyOn(global, 'fetch').mockResolvedValue({
      ok: false,
      status: 429,
      headers: new Headers({
        'retry-after': '120'
      }),
      text: async () =>
        JSON.stringify({
          error: {
            message: 'Too many requests'
          }
        })
    } as Response);

    const moduleRef = await Test.createTestingModule({
      providers: [
        ProviderGatewayService,
        {
          provide: GcpStorageService,
          useValue: {
            readMedia: jest.fn()
          }
        }
      ]
    }).compile();

    const service = moduleRef.get(ProviderGatewayService);

    const result = await service.execute({
      jobCode: 'JOB00000023',
      accountCode: 'ACC00000013',
      cookieValue: 'SID=abc',
      operationCode: 'TEXT_TO_VIDEO',
      promptText: 'A luxury perfume bottle rotating on a marble pedestal.',
      aspectRatioCode: '16:9',
      inputMediaUrls: [],
      runtime: {
        accountCode: 'ACC00000013',
        cookieValue: 'SID=abc',
        accessToken: 'access-token',
        captchaToken: 'captcha-token',
        headers: {}
      }
    });

    expect(result).toEqual({
      httpStatus: 429,
      body: {
        status: 'rate_limited',
        errorCode: 'RATE_LIMITED',
        message: 'Too many requests',
        retryAfterMs: 120000
      }
    });
  });

  it('maps text-to-image HTTP 429 responses into rate-limited gateway responses', async () => {
    jest.spyOn(global, 'fetch').mockResolvedValue({
      ok: false,
      status: 429,
      headers: new Headers({
        'retry-after': '60'
      }),
      text: async () =>
        JSON.stringify({
          error: {
            message: 'Too many requests while generating image'
          }
        })
    } as Response);

    const moduleRef = await Test.createTestingModule({
      providers: [
        ProviderGatewayService,
        {
          provide: GcpStorageService,
          useValue: {
            readMedia: jest.fn()
          }
        }
      ]
    }).compile();

    const service = moduleRef.get(ProviderGatewayService);

    const result = await service.execute({
      jobCode: 'JOB00000042',
      accountCode: 'ACC00000013',
      cookieValue: 'SID=abc',
      operationCode: 'TEXT_TO_IMAGE',
      promptText: 'Generate a premium product packshot.',
      aspectRatioCode: '16:9',
      inputMediaUrls: [],
      runtime: {
        accountCode: 'ACC00000013',
        cookieValue: 'SID=abc',
        accessToken: 'access-token',
        captchaToken: 'captcha-token',
        headers: {}
      }
    });

    expect(result).toEqual({
      httpStatus: 429,
      body: {
        status: 'rate_limited',
        errorCode: 'RATE_LIMITED',
        message: 'Too many requests while generating image',
        retryAfterMs: 60000
      }
    });
  });

  it('uses the live runtime cookie and ignores any stale top-level cookie value', async () => {
    const fetchSpy = jest
      .spyOn(global, 'fetch')
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        headers: new Headers(),
        json: async () => ({
          operations: [
            {
              status: 'MEDIA_GENERATION_STATUS_PENDING',
              sceneId: 'scene-landscape',
              operation: {
                name: 'operations/text-runtime-cookie',
                status: 'MEDIA_GENERATION_STATUS_PENDING'
              }
            }
          ]
        })
      } as Response)
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        headers: new Headers(),
        json: async () => ({
          operations: [
            {
              status: 'MEDIA_GENERATION_STATUS_COMPLETED',
              operation: {
                status: 'MEDIA_GENERATION_STATUS_COMPLETED',
                response: {
                  video: {
                    videoUrl: 'https://video.example.com/runtime-cookie-result.mp4'
                  }
                }
              }
            }
          ]
        })
      } as Response);

    const moduleRef = await Test.createTestingModule({
      providers: [
        ProviderGatewayService,
        {
          provide: GcpStorageService,
          useValue: {
            readMedia: jest.fn()
          }
        }
      ]
    }).compile();

    const service = moduleRef.get(ProviderGatewayService);
    jest.spyOn(service as any, 'sleep').mockResolvedValue(undefined);

    await service.execute({
      jobCode: 'JOB00000033',
      accountCode: 'ACC00000013',
      cookieValue: 'SID=stale-account-cookie',
      operationCode: 'TEXT_TO_VIDEO',
      promptText: 'Use the current runtime session cookie only.',
      aspectRatioCode: '16:9',
      inputMediaUrls: [],
      runtime: {
        accountCode: 'ACC00000013',
        cookieValue: 'SID=live-runtime-cookie',
        accessToken: 'access-token',
        captchaToken: 'captcha-token',
        headers: {}
      }
    });

    const firstHeaders = new Headers(fetchSpy.mock.calls[0]?.[1]?.headers as HeadersInit);
    expect(firstHeaders.get('cookie')).toBe('SID=live-runtime-cookie');
  });

  it('retries the initial text-to-video start call when Google returns a temporary 503', async () => {
    const fetchSpy = jest
      .spyOn(global, 'fetch')
      .mockResolvedValueOnce({
        ok: false,
        status: 503,
        headers: new Headers(),
        text: async () =>
          JSON.stringify({
            error: {
              message: 'temporary backend issue'
            }
          })
      } as Response)
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        headers: new Headers(),
        json: async () => ({
          operations: [
            {
              status: 'MEDIA_GENERATION_STATUS_PENDING',
              sceneId: 'scene-landscape',
              operation: {
                name: 'operations/text-retry',
                status: 'MEDIA_GENERATION_STATUS_PENDING'
              }
            }
          ]
        })
      } as Response)
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        headers: new Headers(),
        json: async () => ({
          operations: [
            {
              status: 'MEDIA_GENERATION_STATUS_COMPLETED',
              operation: {
                status: 'MEDIA_GENERATION_STATUS_COMPLETED',
                response: {
                  video: {
                    videoUrl: 'https://video.example.com/retried-result.mp4'
                  }
                }
              }
            }
          ]
        })
      } as Response);

    const moduleRef = await Test.createTestingModule({
      providers: [
        ProviderGatewayService,
        {
          provide: GcpStorageService,
          useValue: {
            readMedia: jest.fn()
          }
        }
      ]
    }).compile();

    const service = moduleRef.get(ProviderGatewayService);
    jest.spyOn(service as any, 'sleep').mockResolvedValue(undefined);

    const result = await service.execute({
      jobCode: 'JOB00000031',
      accountCode: 'ACC00000013',
      cookieValue: 'SID=abc',
      operationCode: 'TEXT_TO_VIDEO',
      promptText: 'Retry the initial provider request if Google wobbles.',
      aspectRatioCode: '16:9',
      inputMediaUrls: [],
      runtime: {
        accountCode: 'ACC00000013',
        cookieValue: 'SID=abc',
        accessToken: 'access-token',
        captchaToken: 'captcha-token',
        headers: {}
      }
    });

    expect(fetchSpy).toHaveBeenCalledTimes(3);
    expect(result).toEqual({
      httpStatus: 200,
      body: {
        status: 'completed',
        mediaUrl: 'https://video.example.com/retried-result.mp4',
        mimeType: 'video/mp4',
        fileName: 'retried-result.mp4'
      }
    });
  });

  it('retries transient status polling failures before giving up on the running operation', async () => {
    const fetchSpy = jest
      .spyOn(global, 'fetch')
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        headers: new Headers(),
        json: async () => ({
          operations: [
            {
              status: 'MEDIA_GENERATION_STATUS_PENDING',
              sceneId: 'scene-landscape',
              operation: {
                name: 'operations/text-poll-retry',
                status: 'MEDIA_GENERATION_STATUS_PENDING'
              }
            }
          ]
        })
      } as Response)
      .mockResolvedValueOnce({
        ok: false,
        status: 503,
        headers: new Headers(),
        text: async () =>
          JSON.stringify({
            error: {
              message: 'temporary polling backend issue'
            }
          })
      } as Response)
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        headers: new Headers(),
        json: async () => ({
          operations: [
            {
              status: 'MEDIA_GENERATION_STATUS_COMPLETED',
              operation: {
                status: 'MEDIA_GENERATION_STATUS_COMPLETED',
                response: {
                  video: {
                    videoUrl: 'https://video.example.com/poll-retried-result.mp4'
                  }
                }
              }
            }
          ]
        })
      } as Response);

    const moduleRef = await Test.createTestingModule({
      providers: [
        ProviderGatewayService,
        {
          provide: GcpStorageService,
          useValue: {
            readMedia: jest.fn()
          }
        }
      ]
    }).compile();

    const service = moduleRef.get(ProviderGatewayService);
    jest.spyOn(service as any, 'sleep').mockResolvedValue(undefined);

    const result = await service.execute({
      jobCode: 'JOB00000032',
      accountCode: 'ACC00000013',
      cookieValue: 'SID=abc',
      operationCode: 'TEXT_TO_VIDEO',
      promptText: 'Keep polling even if one status check gets a temporary 503.',
      aspectRatioCode: '16:9',
      inputMediaUrls: [],
      runtime: {
        accountCode: 'ACC00000013',
        cookieValue: 'SID=abc',
        accessToken: 'access-token',
        captchaToken: 'captcha-token',
        headers: {}
      }
    });

    expect(fetchSpy).toHaveBeenCalledTimes(3);
    expect(result).toEqual({
      httpStatus: 200,
      body: {
        status: 'completed',
        mediaUrl: 'https://video.example.com/poll-retried-result.mp4',
        mimeType: 'video/mp4',
        fileName: 'poll-retried-result.mp4'
      }
    });
  });

  it('maps captcha rejection into a retryable gateway response', async () => {
    jest.spyOn(global, 'fetch').mockResolvedValue({
      ok: false,
      status: 403,
      headers: new Headers(),
      text: async () =>
        JSON.stringify({
          error: {
            message: 'reCAPTCHA token was rejected by Google.'
          }
        })
    } as Response);

    const moduleRef = await Test.createTestingModule({
      providers: [
        ProviderGatewayService,
        {
          provide: GcpStorageService,
          useValue: {
            readMedia: jest.fn()
          }
        }
      ]
    }).compile();

    const service = moduleRef.get(ProviderGatewayService);

    const result = await service.execute({
      jobCode: 'JOB00000024',
      accountCode: 'ACC00000013',
      cookieValue: 'SID=abc',
      operationCode: 'TEXT_TO_VIDEO',
      promptText: 'A dark studio reveal with drifting smoke.',
      aspectRatioCode: '16:9',
      inputMediaUrls: [],
      runtime: {
        accountCode: 'ACC00000013',
        cookieValue: 'SID=abc',
        accessToken: 'access-token',
        captchaToken: 'captcha-token',
        headers: {}
      }
    });

    expect(result).toEqual({
      httpStatus: 403,
      body: {
        status: 'retryable_error',
        errorCode: 'CAPTCHA_REJECTED',
        message: 'reCAPTCHA token was rejected by Google.',
        retryAfterMs: 5000
      }
    });
  });

  it('maps unusual activity into a retryable provider-state error without pretending it is a captcha mismatch', async () => {
    jest.spyOn(global, 'fetch').mockResolvedValue({
      ok: false,
      status: 403,
      headers: new Headers(),
      text: async () =>
        JSON.stringify({
          error: {
            status: 'PERMISSION_DENIED',
            message: 'reCAPTCHA evaluation failed: PUBLIC_ERROR_UNUSUAL_ACTIVITY'
          }
        })
    } as Response);

    const moduleRef = await Test.createTestingModule({
      providers: [
        ProviderGatewayService,
        {
          provide: GcpStorageService,
          useValue: {
            readMedia: jest.fn()
          }
        }
      ]
    }).compile();

    const service = moduleRef.get(ProviderGatewayService);

    const result = await service.execute({
      jobCode: 'JOB00000027',
      accountCode: 'ACC00000013',
      cookieValue: 'SID=abc',
      operationCode: 'TEXT_TO_VIDEO',
      promptText: 'Turn this still frame into a premium ad.',
      aspectRatioCode: '16:9',
      inputMediaUrls: [],
      runtime: {
        accountCode: 'ACC00000013',
        cookieValue: 'SID=abc',
        accessToken: 'access-token',
        captchaToken: 'captcha-token',
        headers: {}
      }
    });

    expect(result).toEqual({
      httpStatus: 503,
      body: {
        status: 'retryable_error',
        errorCode: 'PROVIDER_UNUSUAL_ACTIVITY',
        message: 'reCAPTCHA evaluation failed: PUBLIC_ERROR_UNUSUAL_ACTIVITY',
        retryAfterMs: 60000
      }
    });
  });

  it('rejects image-to-video payloads that try to send more than two input images', async () => {
    const fetchSpy = jest.spyOn(global, 'fetch');

    const moduleRef = await Test.createTestingModule({
      providers: [
        ProviderGatewayService,
        {
          provide: GcpStorageService,
          useValue: {
            readMedia: jest.fn()
          }
        }
      ]
    }).compile();

    const service = moduleRef.get(ProviderGatewayService);

    const result = await service.execute({
      jobCode: 'JOB00000025',
      accountCode: 'ACC00000013',
      cookieValue: 'SID=abc',
      operationCode: 'IMAGE_TO_VIDEO',
      promptText: 'Blend two frames together.',
      aspectRatioCode: '16:9',
      inputMediaUrls: [
        'gs://media-bucket/execution/jobs/JOB00000025/input/start.png',
        'gs://media-bucket/execution/jobs/JOB00000025/input/end.png',
        'gs://media-bucket/execution/jobs/JOB00000025/input/extra.png'
      ],
      runtime: {
        accountCode: 'ACC00000013',
        cookieValue: 'SID=abc',
        accessToken: 'access-token',
        captchaToken: 'captcha-token',
        headers: {}
      }
    });

    expect(fetchSpy).not.toHaveBeenCalled();
    expect(result).toEqual({
      httpStatus: 400,
      body: {
        status: 'fatal_error',
        errorCode: 'UNSUPPORTED_INPUT_MEDIA_COUNT',
        message: 'IMAGE_TO_VIDEO currently supports one or two input images.'
      }
    });
  });
});
