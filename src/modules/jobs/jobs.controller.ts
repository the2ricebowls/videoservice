import { Body, Controller, Get, NotFoundException, Param, Post } from '@nestjs/common';

import { CreateJobDto } from './dto/create-job.dto';
import { JobsService } from './jobs.service';

@Controller('v1/jobs')
export class JobsController {
  constructor(private readonly jobsService: JobsService) {}

  @Post()
  async createJob(@Body() payload: CreateJobDto) {
    const job = await this.jobsService.createJob(payload);

    return {
      jobCode: job?.job_code ?? null,
      statusCode: job?.status_code ?? null,
      nextRunAt: job?.next_run_at ?? null
    };
  }

  @Get(':jobCode')
  async getJobDetail(@Param('jobCode') jobCode: string) {
    const job = await this.jobsService.getJobDetail(jobCode);
    if (!job) {
      throw new NotFoundException(`Job not found: ${jobCode}`);
    }

    return job;
  }

  @Post(':jobCode/retry')
  async retryJob(@Param('jobCode') jobCode: string) {
    const job = await this.jobsService.retryJob(jobCode);
    if (!job) {
      throw new NotFoundException(`Job not found: ${jobCode}`);
    }

    return {
      jobCode: job.job_code,
      statusCode: job.status_code,
      nextRunAt: job.next_run_at
    };
  }

  @Post(':jobCode/cancel')
  async cancelJob(@Param('jobCode') jobCode: string) {
    const job = await this.jobsService.cancelJob(jobCode);
    if (!job) {
      throw new NotFoundException(`Job not found: ${jobCode}`);
    }

    return {
      jobCode: job.job_code,
      statusCode: job.status_code,
      cancelledAt: job.cancelled_at
    };
  }
}
