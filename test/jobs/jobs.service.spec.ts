import { Test } from '@nestjs/testing';

import { DatabaseService } from '../../src/modules/database/database.service';
import { JobsService } from '../../src/modules/jobs/jobs.service';

describe('JobsService', () => {
  it('creates a job through the SQL function layer', async () => {
    const callOne = jest.fn().mockResolvedValue({
      job_code: 'JOB00000001',
      status_code: 'QUEUED'
    });

    const moduleRef = await Test.createTestingModule({
      providers: [
        JobsService,
        {
          provide: DatabaseService,
          useValue: {
            callOne
          }
        }
      ]
    }).compile();

    const service = moduleRef.get(JobsService);
    const result = await service.createJob({
      operationCode: 'TEXT_TO_VIDEO',
      promptText: 'A cinematic product reveal for a premium skincare bottle.',
      aspectRatioCode: '16:9'
    });

    expect(callOne).toHaveBeenCalledWith(
      expect.stringContaining('from app.fn_job_create('),
      [
        'TEXT_TO_VIDEO',
        'A cinematic product reveal for a premium skincare bottle.',
        'VEO',
        'VEO_3',
        '16:9',
        expect.any(Date)
      ]
    );
    expect(result?.job_code).toBe('JOB00000001');
  });

  it('reads a job from the detailed SQL view', async () => {
    const callOne = jest.fn().mockResolvedValue({
      code: 'JOB00000001',
      status_code: 'COMPLETED',
      media_items: []
    });

    const moduleRef = await Test.createTestingModule({
      providers: [
        JobsService,
        {
          provide: DatabaseService,
          useValue: {
            callOne
          }
        }
      ]
    }).compile();

    const service = moduleRef.get(JobsService);
    const result = await service.getJobDetail('JOB00000001');

    expect(callOne).toHaveBeenCalledWith(
      expect.stringContaining('from app.v_job_detail'),
      ['JOB00000001']
    );
    expect(result?.code).toBe('JOB00000001');
  });

  it('records requested reference image urls for later execution', async () => {
    const callOne = jest
      .fn()
      .mockResolvedValueOnce({
        job_code: 'JOB00000001',
        status_code: 'QUEUED',
        next_run_at: '2026-04-17T08:00:00.000Z'
      })
      .mockResolvedValueOnce({
        event_code: 'EVT00000001'
      });

    const moduleRef = await Test.createTestingModule({
      providers: [
        JobsService,
        {
          provide: DatabaseService,
          useValue: {
            callOne
          }
        }
      ]
    }).compile();

    const service = moduleRef.get(JobsService);
    await service.createJob({
      operationCode: 'IMAGE_TO_VIDEO',
      promptText: 'A cinematic product reveal for a premium skincare bottle.',
      aspectRatioCode: '16:9',
      referenceImageUrls: ['https://assets.example.com/reference-start.png']
    });

    expect(callOne).toHaveBeenNthCalledWith(
      2,
      expect.stringContaining('from app.fn_job_add_event'),
      [
        'JOB00000001',
        'JOB_REFERENCE_INPUTS_REGISTERED',
        'Reference image inputs registered',
        JSON.stringify({
          reference_image_urls: ['https://assets.example.com/reference-start.png']
        })
      ]
    );
  });
});
