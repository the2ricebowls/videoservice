import { Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common';

import { ExecutionService } from './execution.service';

@Injectable()
export class ExecutionWorker implements OnModuleInit, OnModuleDestroy {
  private intervalHandle: NodeJS.Timeout | null = null;
  private activeRunPromise: Promise<void> | null = null;
  private shuttingDown = false;

  constructor(private readonly executionService: ExecutionService) {}

  onModuleInit() {
    if (process.env.EXECUTION_WORKER_ENABLED !== 'true') {
      return;
    }

    const intervalMs = process.env.EXECUTION_WORKER_INTERVAL_MS
      ? Number(process.env.EXECUTION_WORKER_INTERVAL_MS)
      : 5000;

    this.intervalHandle = setInterval(() => {
      void this.triggerProcessCycle();
    }, intervalMs);
  }

  async onModuleDestroy() {
    this.shuttingDown = true;

    if (this.intervalHandle) {
      clearInterval(this.intervalHandle);
      this.intervalHandle = null;
    }

    if (this.activeRunPromise) {
      await this.activeRunPromise;
    }
  }

  runOnce() {
    return this.executionService.processNextJob();
  }

  private triggerProcessCycle() {
    if (this.shuttingDown || this.activeRunPromise) {
      return this.activeRunPromise ?? Promise.resolve();
    }

    this.activeRunPromise = this.executionService
      .processNextJob()
      .catch(() => undefined)
      .then(() => undefined)
      .finally(() => {
        this.activeRunPromise = null;
      });

    return this.activeRunPromise;
  }
}
