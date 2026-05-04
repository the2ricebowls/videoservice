import { Test } from '@nestjs/testing';

import { BrowserRuntimeBridgeError } from '../../src/modules/veo/browser-runtime.bridge';
import { DatabaseService } from '../../src/modules/database/database.service';
import { ExecutionService } from '../../src/modules/execution/execution.service';
import { GcpStorageError, GcpStorageService } from '../../src/modules/storage/gcp-storage.service';
import { VeoService } from '../../src/modules/veo/veo.service';

describe('ExecutionService', () => {
  it('claims a job, persists provider output to GCP, and completes the job in SQL', async () => {
    const callOne = jest
      .fn()
      .mockResolvedValueOnce({
        job_code: 'JOB00000001',
        account_code: 'ACC00000001',
        operation_code: 'TEXT_TO_VIDEO',
        prompt_text: 'A cinematic product reveal for a premium skincare bottle.',
        aspect_ratio_code: '16:9',
        retry_count: 1
      })
      .mockResolvedValueOnce({
        code: 'JOB00000001',
        media_items: [],
        event_items: []
      })
      .mockResolvedValueOnce({
        code: 'ACC00000001',
        cookie_value: 'SID=abc',
        runtime_principal_type_code: 'GOOGLE_EMAIL',
        runtime_principal_value: 'worker@example.com'
      })
      .mockResolvedValueOnce({
        media_code: 'MED00000001'
      })
      .mockResolvedValueOnce({
        job_code: 'JOB00000001',
        status_code: 'COMPLETED'
      });

    const importUrlToJobMedia = jest.fn().mockResolvedValue({
      bucketName: 'media-bucket',
      objectName: 'execution/jobs/JOB00000001/output/result.mp4',
      mediaUrl: 'gs://media-bucket/execution/jobs/JOB00000001/output/result.mp4',
      mimeType: 'video/mp4',
      byteSize: 512,
      checksumSha256: 'abc123'
    });
    const uploadJobMedia = jest.fn();
    const executeJob = jest.fn().mockResolvedValue({
      status: 'completed',
      mediaUrl: 'https://provider.example.com/result.mp4',
      mimeType: 'video/mp4',
      fileName: 'result.mp4'
    });

    const moduleRef = await Test.createTestingModule({
      providers: [
        ExecutionService,
        {
          provide: DatabaseService,
          useValue: {
            callOne
          }
        },
        {
          provide: GcpStorageService,
          useValue: {
            importUrlToJobMedia,
            uploadJobMedia
          }
        },
        {
          provide: VeoService,
          useValue: {
            executeJob
          }
        }
      ]
    }).compile();

    const service = moduleRef.get(ExecutionService);
    const result = await service.processNextJob();

    expect(executeJob).toHaveBeenCalledWith(
      expect.objectContaining({
        jobCode: 'JOB00000001',
        accountCode: 'ACC00000001',
        runtimePrincipalTypeCode: 'GOOGLE_EMAIL',
        runtimePrincipalValue: 'worker@example.com'
      })
    );
    expect(importUrlToJobMedia).toHaveBeenCalledWith({
      jobCode: 'JOB00000001',
      category: 'output',
      sourceUrl: 'https://provider.example.com/result.mp4',
      fileName: 'result.mp4'
    });
    expect(callOne).toHaveBeenNthCalledWith(
      4,
      expect.stringContaining('from app.fn_job_add_media'),
      [
        'JOB00000001',
        'OUTPUT_VIDEO',
        'media-bucket',
        'execution/jobs/JOB00000001/output/result.mp4',
        'gs://media-bucket/execution/jobs/JOB00000001/output/result.mp4',
        'video/mp4',
        512,
        'abc123',
        'ACTIVE'
      ]
    );
    expect(callOne).toHaveBeenNthCalledWith(
      5,
      expect.stringContaining('from app.fn_job_mark_completed'),
      ['JOB00000001', 'ACC00000001', 'Job completed successfully']
    );
    expect(result).toEqual({
      status: 'completed',
      jobCode: 'JOB00000001'
    });
  });

  it('marks jobs rate limited when the provider requests cooldown', async () => {
    const callOne = jest
      .fn()
      .mockResolvedValueOnce({
        job_code: 'JOB00000002',
        account_code: 'ACC00000001',
        operation_code: 'TEXT_TO_VIDEO',
        prompt_text: 'A premium launch montage with glossy motion graphics.',
        aspect_ratio_code: '16:9',
        retry_count: 2
      })
      .mockResolvedValueOnce({
        code: 'JOB00000002',
        media_items: [],
        event_items: []
      })
      .mockResolvedValueOnce({
        code: 'ACC00000001',
        cookie_value: 'SID=abc'
      })
      .mockResolvedValueOnce({
        job_code: 'JOB00000002',
        status_code: 'RETRY_WAIT'
      });
    const executeJob = jest.fn().mockResolvedValue({
      status: 'rate_limited',
      errorCode: 'RATE_LIMITED',
      message: 'Provider asked the account to cool down.',
      retryAfterMs: 120000
    });

    const moduleRef = await Test.createTestingModule({
      providers: [
        ExecutionService,
        {
          provide: DatabaseService,
          useValue: {
            callOne
          }
        },
        {
          provide: GcpStorageService,
          useValue: {
            importUrlToJobMedia: jest.fn(),
            uploadJobMedia: jest.fn()
          }
        },
        {
          provide: VeoService,
          useValue: {
            executeJob
          }
        }
      ]
    }).compile();

    const service = moduleRef.get(ExecutionService);
    const result = await service.processNextJob();

    expect(callOne).toHaveBeenNthCalledWith(
      4,
      expect.stringContaining('from app.fn_job_mark_rate_limited'),
      [
        'JOB00000002',
        'ACC00000001',
        'Provider asked the account to cool down.',
        expect.any(Date)
      ]
    );
    expect(result).toEqual({
      status: 'rate_limited',
      jobCode: 'JOB00000002'
    });
  });

  it('materializes requested reference urls into GCP before image-to-video execution', async () => {
    const callOne = jest
      .fn()
      .mockResolvedValueOnce({
        job_code: 'JOB00000003',
        account_code: 'ACC00000001',
        operation_code: 'IMAGE_TO_VIDEO',
        prompt_text: 'Turn the reference shot into a polished launch video.',
        aspect_ratio_code: '16:9',
        retry_count: 1
      })
      .mockResolvedValueOnce({
        code: 'JOB00000003',
        media_items: [],
        event_items: [
          {
            event_type_code: 'JOB_REFERENCE_INPUTS_REGISTERED',
            event_data: {
              reference_image_urls: ['https://assets.example.com/reference-start.png']
            }
          }
        ]
      })
      .mockResolvedValueOnce({
        code: 'ACC00000001',
        cookie_value: 'SID=abc'
      })
      .mockResolvedValueOnce({
        media_code: 'MED00000002'
      })
      .mockResolvedValueOnce({
        media_code: 'MED00000003'
      })
      .mockResolvedValueOnce({
        job_code: 'JOB00000003',
        status_code: 'COMPLETED'
      });

    const importUrlToJobMedia = jest
      .fn()
      .mockResolvedValueOnce({
        bucketName: 'media-bucket',
        objectName: 'execution/jobs/JOB00000003/input/reference-start.png',
        mediaUrl: 'gs://media-bucket/execution/jobs/JOB00000003/input/reference-start.png',
        mimeType: 'image/png',
        byteSize: 256,
        checksumSha256: 'refhash'
      })
      .mockResolvedValueOnce({
        bucketName: 'media-bucket',
        objectName: 'execution/jobs/JOB00000003/output/result.mp4',
        mediaUrl: 'gs://media-bucket/execution/jobs/JOB00000003/output/result.mp4',
        mimeType: 'video/mp4',
        byteSize: 1024,
        checksumSha256: 'outhash'
      });
    const executeJob = jest.fn().mockResolvedValue({
      status: 'completed',
      mediaUrl: 'https://provider.example.com/result.mp4',
      mimeType: 'video/mp4',
      fileName: 'result.mp4'
    });

    const moduleRef = await Test.createTestingModule({
      providers: [
        ExecutionService,
        {
          provide: DatabaseService,
          useValue: {
            callOne
          }
        },
        {
          provide: GcpStorageService,
          useValue: {
            importUrlToJobMedia,
            uploadJobMedia: jest.fn()
          }
        },
        {
          provide: VeoService,
          useValue: {
            executeJob
          }
        }
      ]
    }).compile();

    const service = moduleRef.get(ExecutionService);
    await service.processNextJob();

    expect(importUrlToJobMedia).toHaveBeenNthCalledWith(1, {
      jobCode: 'JOB00000003',
      category: 'input',
      sourceUrl: 'https://assets.example.com/reference-start.png',
      fileName: 'reference-start.png'
    });
    expect(executeJob).toHaveBeenCalledWith(
      expect.objectContaining({
        operationCode: 'IMAGE_TO_VIDEO',
        inputMediaUrls: ['gs://media-bucket/execution/jobs/JOB00000003/input/reference-start.png']
      })
    );
  });

  it('persists completed text-to-image jobs as OUTPUT_IMAGE media', async () => {
    const callOne = jest
      .fn()
      .mockResolvedValueOnce({
        job_code: 'JOB00000040',
        account_code: 'ACC00000001',
        operation_code: 'TEXT_TO_IMAGE',
        prompt_text: 'Generate a glossy product key visual for a premium serum bottle.',
        aspect_ratio_code: '16:9',
        retry_count: 1
      })
      .mockResolvedValueOnce({
        code: 'JOB00000040',
        media_items: [],
        event_items: [
          {
            event_type_code: 'JOB_REFERENCE_INPUTS_REGISTERED',
            event_data: {
              reference_image_urls: ['https://assets.example.com/reference-start.png']
            }
          }
        ]
      })
      .mockResolvedValueOnce({
        code: 'ACC00000001',
        runtime_principal_type_code: 'GOOGLE_EMAIL',
        runtime_principal_value: 'worker@example.com'
      })
      .mockResolvedValueOnce({
        media_code: 'MED00000040'
      })
      .mockResolvedValueOnce({
        media_code: 'MED00000041'
      })
      .mockResolvedValueOnce({
        job_code: 'JOB00000040',
        status_code: 'COMPLETED'
      });

    const importUrlToJobMedia = jest.fn().mockResolvedValue({
      bucketName: 'media-bucket',
      objectName: 'execution/jobs/JOB00000040/input/reference-start.png',
      mediaUrl: 'gs://media-bucket/execution/jobs/JOB00000040/input/reference-start.png',
      mimeType: 'image/png',
      byteSize: 256,
      checksumSha256: 'refhash'
    });
    const uploadJobMedia = jest.fn().mockResolvedValue({
      bucketName: 'media-bucket',
      objectName: 'execution/jobs/JOB00000040/output/generated-key-visual.png',
      mediaUrl: 'gs://media-bucket/execution/jobs/JOB00000040/output/generated-key-visual.png',
      mimeType: 'image/png',
      byteSize: 512,
      checksumSha256: 'outhash'
    });
    const executeJob = jest.fn().mockResolvedValue({
      status: 'completed',
      mediaBuffer: Buffer.from('generated-image-bytes'),
      mimeType: 'image/png',
      fileName: 'generated-key-visual.png'
    });

    const moduleRef = await Test.createTestingModule({
      providers: [
        ExecutionService,
        {
          provide: DatabaseService,
          useValue: {
            callOne
          }
        },
        {
          provide: GcpStorageService,
          useValue: {
            importUrlToJobMedia,
            uploadJobMedia
          }
        },
        {
          provide: VeoService,
          useValue: {
            executeJob
          }
        }
      ]
    }).compile();

    const service = moduleRef.get(ExecutionService);
    const result = await service.processNextJob();

    expect(executeJob).toHaveBeenCalledWith(
      expect.objectContaining({
        operationCode: 'TEXT_TO_IMAGE',
        inputMediaUrls: ['gs://media-bucket/execution/jobs/JOB00000040/input/reference-start.png']
      })
    );
    expect(uploadJobMedia).toHaveBeenCalledWith({
      jobCode: 'JOB00000040',
      category: 'output',
      fileName: 'generated-key-visual.png',
      mimeType: 'image/png',
      content: Buffer.from('generated-image-bytes')
    });
    expect(callOne).toHaveBeenNthCalledWith(
      5,
      expect.stringContaining('from app.fn_job_add_media'),
      [
        'JOB00000040',
        'OUTPUT_IMAGE',
        'media-bucket',
        'execution/jobs/JOB00000040/output/generated-key-visual.png',
        'gs://media-bucket/execution/jobs/JOB00000040/output/generated-key-visual.png',
        'image/png',
        512,
        'outhash',
        'ACTIVE'
      ]
    );
    expect(result).toEqual({
      status: 'completed',
      jobCode: 'JOB00000040'
    });
  });

  it('fails the job cleanly when importing a reference image dies before provider execution starts', async () => {
    const callOne = jest
      .fn()
      .mockResolvedValueOnce({
        job_code: 'JOB00000019',
        account_code: 'ACC00000001',
        operation_code: 'IMAGE_TO_VIDEO',
        prompt_text: 'Turn the reference shot into a polished launch video.',
        aspect_ratio_code: '16:9',
        retry_count: 1
      })
      .mockResolvedValueOnce({
        code: 'JOB00000019',
        media_items: [],
        event_items: [
          {
            event_type_code: 'JOB_REFERENCE_INPUTS_REGISTERED',
            event_data: {
              reference_image_urls: ['https://assets.example.com/reference-start.png']
            }
          }
        ]
      })
      .mockResolvedValueOnce({
        code: 'ACC00000001',
        cookie_value: 'SID=abc'
      })
      .mockResolvedValueOnce({
        job_code: 'JOB00000019',
        status_code: 'FAILED'
      });

    const importUrlToJobMedia = jest.fn().mockRejectedValue(
      new GcpStorageError(
        'REMOTE_MEDIA_FETCH_FAILED',
        'Failed to fetch remote media: 429 Too Many Requests',
        false
      )
    );
    const executeJob = jest.fn();

    const moduleRef = await Test.createTestingModule({
      providers: [
        ExecutionService,
        {
          provide: DatabaseService,
          useValue: {
            callOne
          }
        },
        {
          provide: GcpStorageService,
          useValue: {
            importUrlToJobMedia,
            uploadJobMedia: jest.fn()
          }
        },
        {
          provide: VeoService,
          useValue: {
            executeJob
          }
        }
      ]
    }).compile();

    const service = moduleRef.get(ExecutionService);
    const result = await service.processNextJob(new Date('2026-04-20T02:03:00.000Z'));

    expect(executeJob).not.toHaveBeenCalled();
    expect(callOne).toHaveBeenNthCalledWith(
      4,
      expect.stringContaining('from app.fn_job_mark_failed'),
      [
        'JOB00000019',
        'Failed to fetch remote media: 429 Too Many Requests',
        'ACC00000001',
        'REMOTE_MEDIA_FETCH_FAILED',
        null
      ]
    );
    expect(result).toEqual({
      status: 'failed',
      jobCode: 'JOB00000019'
    });
  });

  it('re-schedules the job when the Veo runtime throws unexpectedly', async () => {
    const callOne = jest
      .fn()
      .mockResolvedValueOnce({
        job_code: 'JOB00000004',
        account_code: 'ACC00000001',
        operation_code: 'TEXT_TO_VIDEO',
        prompt_text: 'A cinematic product reveal for a premium skincare bottle.',
        aspect_ratio_code: '16:9',
        retry_count: 1
      })
      .mockResolvedValueOnce({
        code: 'JOB00000004',
        media_items: [],
        event_items: []
      })
      .mockResolvedValueOnce({
        code: 'ACC00000001',
        cookie_value: 'SID=abc'
      })
      .mockResolvedValueOnce({
        job_code: 'JOB00000004',
        status_code: 'RETRY_WAIT'
      });

    const executeJob = jest.fn().mockRejectedValue(new Error('browser runtime bridge offline'));

    const moduleRef = await Test.createTestingModule({
      providers: [
        ExecutionService,
        {
          provide: DatabaseService,
          useValue: {
            callOne
          }
        },
        {
          provide: GcpStorageService,
          useValue: {
            importUrlToJobMedia: jest.fn(),
            uploadJobMedia: jest.fn()
          }
        },
        {
          provide: VeoService,
          useValue: {
            executeJob
          }
        }
      ]
    }).compile();

    const service = moduleRef.get(ExecutionService);
    const result = await service.processNextJob(new Date('2026-04-17T08:00:00.000Z'));

    expect(callOne).toHaveBeenNthCalledWith(
      4,
      expect.stringContaining('from app.fn_job_mark_failed'),
      [
        'JOB00000004',
        'browser runtime bridge offline',
        'ACC00000001',
        'EXECUTION_RUNTIME_ERROR',
        new Date('2026-04-17T08:01:00.000Z')
      ]
    );
    expect(result).toEqual({
      status: 'retry_scheduled',
      jobCode: 'JOB00000004'
    });
  });

  it('fails the job when GCS persistence hits a non-retryable storage permission error', async () => {
    const callOne = jest
      .fn()
      .mockResolvedValueOnce({
        job_code: 'JOB00000008',
        account_code: 'ACC00000001',
        operation_code: 'TEXT_TO_VIDEO',
        prompt_text: 'A cinematic product reveal for a premium skincare bottle.',
        aspect_ratio_code: '16:9',
        retry_count: 1
      })
      .mockResolvedValueOnce({
        code: 'JOB00000008',
        media_items: [],
        event_items: []
      })
      .mockResolvedValueOnce({
        code: 'ACC00000001',
        cookie_value: 'SID=abc'
      })
      .mockResolvedValueOnce({
        job_code: 'JOB00000008',
        status_code: 'FAILED'
      });

    const executeJob = jest.fn().mockResolvedValue({
      status: 'completed',
      mediaUrl: 'https://provider.example.com/result.mp4',
      mimeType: 'video/mp4',
      fileName: 'result.mp4'
    });
    const importUrlToJobMedia = jest.fn().mockRejectedValue(
      new GcpStorageError(
        'STORAGE_WRITE_FAILED',
        "veogcp@honglinhn8n.iam.gserviceaccount.com does not have storage.objects.create access",
        false
      )
    );

    const moduleRef = await Test.createTestingModule({
      providers: [
        ExecutionService,
        {
          provide: DatabaseService,
          useValue: {
            callOne
          }
        },
        {
          provide: GcpStorageService,
          useValue: {
            importUrlToJobMedia,
            uploadJobMedia: jest.fn()
          }
        },
        {
          provide: VeoService,
          useValue: {
            executeJob
          }
        }
      ]
    }).compile();

    const service = moduleRef.get(ExecutionService);
    const result = await service.processNextJob(new Date('2026-04-20T00:00:00.000Z'));

    expect(callOne).toHaveBeenNthCalledWith(
      4,
      expect.stringContaining('from app.fn_job_mark_failed'),
      [
        'JOB00000008',
        "veogcp@honglinhn8n.iam.gserviceaccount.com does not have storage.objects.create access",
        'ACC00000001',
        'STORAGE_WRITE_FAILED',
        null
      ]
    );
    expect(result).toEqual({
      status: 'failed',
      jobCode: 'JOB00000008'
    });
  });

  it('moves a job to awaiting cookie when the browser runtime rejects the cookie', async () => {
    const callOne = jest
      .fn()
      .mockResolvedValueOnce({
        job_code: 'JOB00000005',
        account_code: 'ACC00000001',
        operation_code: 'TEXT_TO_VIDEO',
        prompt_text: 'A cinematic product reveal for a premium skincare bottle.',
        aspect_ratio_code: '16:9',
        retry_count: 1
      })
      .mockResolvedValueOnce({
        code: 'JOB00000005',
        media_items: [],
        event_items: []
      })
      .mockResolvedValueOnce({
        code: 'ACC00000001',
        cookie_value: 'SID=abc'
      })
      .mockResolvedValueOnce({
        code: 'ACC00000001',
        cookie_status_code: 'INVALID'
      })
      .mockResolvedValueOnce({
        job_code: 'JOB00000005',
        status_code: 'AWAITING_COOKIE'
      });

    const executeJob = jest
      .fn()
      .mockRejectedValue(new BrowserRuntimeBridgeError('COOKIE_INVALID', 'Cookie expired in browser runtime.'));

    const moduleRef = await Test.createTestingModule({
      providers: [
        ExecutionService,
        {
          provide: DatabaseService,
          useValue: {
            callOne
          }
        },
        {
          provide: GcpStorageService,
          useValue: {
            importUrlToJobMedia: jest.fn(),
            uploadJobMedia: jest.fn()
          }
        },
        {
          provide: VeoService,
          useValue: {
            executeJob
          }
        }
      ]
    }).compile();

    const service = moduleRef.get(ExecutionService);
    const result = await service.processNextJob();

    expect(callOne).toHaveBeenNthCalledWith(
      4,
      expect.stringContaining('from app.fn_account_mark_cookie_invalid'),
      ['ACC00000001', 'Cookie expired in browser runtime.']
    );
    expect(callOne).toHaveBeenNthCalledWith(
      5,
      expect.stringContaining('from app.fn_job_mark_awaiting_cookie'),
      [
        'JOB00000005',
        'ACC00000001',
        'COOKIE_INVALID',
        'Cookie expired in browser runtime.'
      ]
    );
    expect(result).toEqual({
      status: 'awaiting_cookie',
      jobCode: 'JOB00000005'
    });
  });

  it('moves a job to awaiting cookie when the browser runtime snapshot is stale', async () => {
    const callOne = jest
      .fn()
      .mockResolvedValueOnce({
        job_code: 'JOB00000007',
        account_code: 'ACC00000001',
        operation_code: 'TEXT_TO_VIDEO',
        prompt_text: 'A cinematic product reveal for a premium skincare bottle.',
        aspect_ratio_code: '16:9',
        retry_count: 1
      })
      .mockResolvedValueOnce({
        code: 'JOB00000007',
        media_items: [],
        event_items: []
      })
      .mockResolvedValueOnce({
        code: 'ACC00000001',
        cookie_value: 'SID=abc',
        runtime_principal_type_code: 'GOOGLE_EMAIL',
        runtime_principal_value: 'worker@example.com'
      })
      .mockResolvedValueOnce({
        job_code: 'JOB00000007',
        status_code: 'AWAITING_COOKIE'
      });

    const executeJob = jest
      .fn()
      .mockRejectedValue(
        new BrowserRuntimeBridgeError(
          'RUNTIME_SNAPSHOT_STALE',
          'Browser runtime snapshot is stale.',
        ),
      );

    const moduleRef = await Test.createTestingModule({
      providers: [
        ExecutionService,
        {
          provide: DatabaseService,
          useValue: {
            callOne
          }
        },
        {
          provide: GcpStorageService,
          useValue: {
            importUrlToJobMedia: jest.fn(),
            uploadJobMedia: jest.fn()
          }
        },
        {
          provide: VeoService,
          useValue: {
            executeJob
          }
        }
      ]
    }).compile();

    const service = moduleRef.get(ExecutionService);
    const result = await service.processNextJob();

    expect(callOne).toHaveBeenNthCalledWith(
      4,
      expect.stringContaining('from app.fn_job_mark_awaiting_cookie'),
      [
        'JOB00000007',
        'ACC00000001',
        'RUNTIME_SNAPSHOT_STALE',
        'Browser runtime snapshot is stale.'
      ]
    );
    expect(result).toEqual({
      status: 'awaiting_cookie',
      jobCode: 'JOB00000007'
    });
  });

  it('reclassifies the oldest queued job to awaiting account when no active account exists', async () => {
    const callOne = jest
      .fn()
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({
        job_code: 'JOB00000006',
        status_code: 'AWAITING_ACCOUNT',
        reason_code: 'ACCOUNT_UNAVAILABLE'
      });

    const moduleRef = await Test.createTestingModule({
      providers: [
        ExecutionService,
        {
          provide: DatabaseService,
          useValue: {
            callOne
          }
        },
        {
          provide: GcpStorageService,
          useValue: {
            importUrlToJobMedia: jest.fn(),
            uploadJobMedia: jest.fn()
          }
        },
        {
          provide: VeoService,
          useValue: {
            executeJob: jest.fn()
          }
        }
      ]
    }).compile();

    const service = moduleRef.get(ExecutionService);
    const result = await service.processNextJob();

    expect(callOne).toHaveBeenNthCalledWith(
      2,
      expect.stringContaining('from app.fn_job_block_next_if_unrunnable'),
      ['VEO', 'VEO_3']
    );
    expect(result).toEqual({
      status: 'awaiting_account',
      jobCode: 'JOB00000006'
    });
  });
});
