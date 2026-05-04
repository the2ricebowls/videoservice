import { Test } from '@nestjs/testing';

import {
  GcpStorageError,
  GcpStorageService,
  GCP_STORAGE_CLIENT,
  GcpStorageUploadInput
} from '../../src/modules/storage/gcp-storage.service';

describe('GcpStorageService', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('builds a stable job-scoped object path and returns a canonical gs url', async () => {
    const save = jest.fn().mockResolvedValue(undefined);
    const file = {
      save
    };
    const bucket = {
      file: jest.fn().mockReturnValue(file)
    };
    const storage = {
      bucket: jest.fn().mockReturnValue(bucket)
    };

    const moduleRef = await Test.createTestingModule({
      providers: [
        GcpStorageService,
        {
          provide: GCP_STORAGE_CLIENT,
          useValue: storage
        },
        {
          provide: 'GCP_STORAGE_BUCKET',
          useValue: 'media-bucket'
        }
      ]
    }).compile();

    const service = moduleRef.get(GcpStorageService);
    const result = await service.uploadJobMedia({
      jobCode: 'JOB00000001',
      category: 'output',
      fileName: 'result.mp4',
      mimeType: 'video/mp4',
      content: Buffer.from('video-bytes')
    });

    expect(bucket.file).toHaveBeenCalledWith('execution/jobs/JOB00000001/output/result.mp4');
    expect(save).toHaveBeenCalledWith(Buffer.from('video-bytes'), {
      contentType: 'video/mp4',
      resumable: false
    });
    expect(result.mediaUrl).toBe('gs://media-bucket/execution/jobs/JOB00000001/output/result.mp4');
    expect(result.objectName).toBe('execution/jobs/JOB00000001/output/result.mp4');
  });

  it('normalizes file names to safe storage object names', async () => {
    const save = jest.fn().mockResolvedValue(undefined);
    const file = {
      save
    };
    const bucket = {
      file: jest.fn().mockReturnValue(file)
    };
    const storage = {
      bucket: jest.fn().mockReturnValue(bucket)
    };

    const moduleRef = await Test.createTestingModule({
      providers: [
        GcpStorageService,
        {
          provide: GCP_STORAGE_CLIENT,
          useValue: storage
        },
        {
          provide: 'GCP_STORAGE_BUCKET',
          useValue: 'media-bucket'
        }
      ]
    }).compile();

    const service = moduleRef.get(GcpStorageService);
    const payload: GcpStorageUploadInput = {
      jobCode: 'JOB00000001',
      category: 'input',
      fileName: 'ảnh mở đầu final.PNG',
      mimeType: 'image/png',
      content: Buffer.from('image-bytes')
    };

    const result = await service.uploadJobMedia(payload);

    expect(result.objectName).toBe('execution/jobs/JOB00000001/input/final.png');
  });

  it('imports remote media into the job bucket layout before persistence', async () => {
    const save = jest.fn().mockResolvedValue(undefined);
    const file = {
      save
    };
    const bucket = {
      file: jest.fn().mockReturnValue(file)
    };
    const storage = {
      bucket: jest.fn().mockReturnValue(bucket)
    };

    jest.spyOn(global, 'fetch').mockResolvedValue({
      ok: true,
      headers: new Headers({
        'content-type': 'image/png'
      }),
      arrayBuffer: async () => Buffer.from('image-from-url')
    } as unknown as Response);

    const moduleRef = await Test.createTestingModule({
      providers: [
        GcpStorageService,
        {
          provide: GCP_STORAGE_CLIENT,
          useValue: storage
        },
        {
          provide: 'GCP_STORAGE_BUCKET',
          useValue: 'media-bucket'
        }
      ]
    }).compile();

    const service = moduleRef.get(GcpStorageService);
    const result = await service.importUrlToJobMedia({
      jobCode: 'JOB00000001',
      category: 'input',
      sourceUrl: 'https://assets.example.com/reference-start.png'
    });

    expect(global.fetch).toHaveBeenCalledWith('https://assets.example.com/reference-start.png');
    expect(bucket.file).toHaveBeenCalledWith(
      'execution/jobs/JOB00000001/input/reference-start.png'
    );
    expect(result.mimeType).toBe('image/png');
  });

  it('retries remote media fetch when the source returns a transient error before succeeding', async () => {
    const save = jest.fn().mockResolvedValue(undefined);
    const file = {
      save
    };
    const bucket = {
      file: jest.fn().mockReturnValue(file)
    };
    const storage = {
      bucket: jest.fn().mockReturnValue(bucket)
    };

    jest
      .spyOn(global, 'fetch')
      .mockResolvedValueOnce({
        ok: false,
        status: 503,
        statusText: 'Service Unavailable',
        headers: new Headers()
      } as unknown as Response)
      .mockResolvedValueOnce({
        ok: true,
        headers: new Headers({
          'content-type': 'image/png'
        }),
        arrayBuffer: async () => Buffer.from('image-from-url')
      } as unknown as Response);

    const moduleRef = await Test.createTestingModule({
      providers: [
        GcpStorageService,
        {
          provide: GCP_STORAGE_CLIENT,
          useValue: storage
        },
        {
          provide: 'GCP_STORAGE_BUCKET',
          useValue: 'media-bucket'
        }
      ]
    }).compile();

    const service = moduleRef.get(GcpStorageService);
    jest.spyOn(service as any, 'sleep').mockResolvedValue(undefined);

    const result = await service.importUrlToJobMedia({
      jobCode: 'JOB00000099',
      category: 'input',
      sourceUrl: 'https://assets.example.com/reference-start.png'
    });

    expect(global.fetch).toHaveBeenCalledTimes(2);
    expect(bucket.file).toHaveBeenCalledWith(
      'execution/jobs/JOB00000099/input/reference-start.png'
    );
    expect(result.mimeType).toBe('image/png');
  });

  it('reads gs media back into memory for downstream provider uploads', async () => {
    const download = jest.fn().mockResolvedValue([Buffer.from('stored-image-bytes')]);
    const file = {
      save: jest.fn(),
      download
    };
    const bucket = {
      file: jest.fn().mockReturnValue(file)
    };
    const storage = {
      bucket: jest.fn().mockReturnValue(bucket)
    };

    const moduleRef = await Test.createTestingModule({
      providers: [
        GcpStorageService,
        {
          provide: GCP_STORAGE_CLIENT,
          useValue: storage
        },
        {
          provide: 'GCP_STORAGE_BUCKET',
          useValue: 'media-bucket'
        }
      ]
    }).compile();

    const service = moduleRef.get(GcpStorageService);
    const result = await (service as any).readMedia(
      'gs://media-bucket/execution/jobs/JOB00000001/input/reference-start.png'
    );

    expect(storage.bucket).toHaveBeenCalledWith('media-bucket');
    expect(bucket.file).toHaveBeenCalledWith('execution/jobs/JOB00000001/input/reference-start.png');
    expect(download).toHaveBeenCalled();
    expect(result).toEqual({
      mediaUrl: 'gs://media-bucket/execution/jobs/JOB00000001/input/reference-start.png',
      fileName: 'reference-start.png',
      mimeType: 'image/png',
      byteSize: Buffer.byteLength('stored-image-bytes'),
      content: Buffer.from('stored-image-bytes')
    });
  });

  it('classifies GCS permission failures as non-retryable storage errors', async () => {
    const save = jest
      .fn()
      .mockRejectedValue(
        new Error(
          "veogcp@honglinhn8n.iam.gserviceaccount.com does not have storage.objects.create access"
        )
      );
    const file = {
      save
    };
    const bucket = {
      file: jest.fn().mockReturnValue(file)
    };
    const storage = {
      bucket: jest.fn().mockReturnValue(bucket)
    };

    const moduleRef = await Test.createTestingModule({
      providers: [
        GcpStorageService,
        {
          provide: GCP_STORAGE_CLIENT,
          useValue: storage
        },
        {
          provide: 'GCP_STORAGE_BUCKET',
          useValue: 'media-bucket'
        }
      ]
    }).compile();

    const service = moduleRef.get(GcpStorageService);

    await expect(
      service.uploadJobMedia({
        jobCode: 'JOB00000001',
        category: 'output',
        fileName: 'result.mp4',
        mimeType: 'video/mp4',
        content: Buffer.from('video-bytes')
      })
    ).rejects.toMatchObject({
      name: 'GcpStorageError',
      code: 'STORAGE_WRITE_FAILED',
      retryable: false
    });
  });
});
