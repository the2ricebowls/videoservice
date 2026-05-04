import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request = require('supertest');

import { JobsModule } from '../../src/modules/jobs/jobs.module';
import { configureApp } from '../../src/configure-app';
import { DatabaseService } from '../../src/modules/database/database.service';

describe('JobsController', () => {
  let app: INestApplication;
  const callOne = jest.fn();

  beforeEach(async () => {
    callOne.mockReset();

    const moduleRef = await Test.createTestingModule({
      imports: [JobsModule]
    })
      .overrideProvider(DatabaseService)
      .useValue({
        callOne
      })
      .compile();

    app = configureApp(moduleRef.createNestApplication());
    await app.init();
  });

  afterEach(async () => {
    await app.close();
  });

  it('creates a job via POST /v1/jobs', async () => {
    callOne.mockResolvedValue({
      job_code: 'JOB00000001',
      status_code: 'QUEUED'
    });

    const response = await request(app.getHttpServer())
      .post('/v1/jobs')
      .send({
        operationCode: 'TEXT_TO_VIDEO',
        promptText: 'A cinematic product reveal for a premium skincare bottle.',
        aspectRatioCode: '16:9'
      });

    expect(response.status).toBe(201);
    expect(response.body.jobCode).toBe('JOB00000001');
  });

  it('accepts TEXT_TO_IMAGE jobs via POST /v1/jobs', async () => {
    callOne.mockResolvedValue({
      job_code: 'JOB00000041',
      status_code: 'QUEUED'
    });

    const response = await request(app.getHttpServer())
      .post('/v1/jobs')
      .send({
        operationCode: 'TEXT_TO_IMAGE',
        promptText: 'Generate a premium product key visual with soft cinematic lighting.',
        aspectRatioCode: '16:9',
        referenceImageUrls: ['https://assets.example.com/reference-start.png']
      });

    expect(response.status).toBe(201);
    expect(response.body.jobCode).toBe('JOB00000041');
  });

  it('returns a job detail via GET /v1/jobs/:jobCode', async () => {
    callOne.mockResolvedValue({
      code: 'JOB00000001',
      status_code: 'COMPLETED',
      media_items: []
    });

    const response = await request(app.getHttpServer()).get('/v1/jobs/JOB00000001');

    expect(response.status).toBe(200);
    expect(response.body.code).toBe('JOB00000001');
  });

  it('rejects invalid payloads through DTO validation', async () => {
    const response = await request(app.getHttpServer())
      .post('/v1/jobs')
      .send({
        operationCode: 'INVALID_OPERATION',
        promptText: 'short',
        unexpectedField: true
      });

    expect(response.status).toBe(400);
    expect(callOne).not.toHaveBeenCalled();
  });
});
