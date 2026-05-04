import { ExecutionWorker } from '../../src/modules/execution/execution.worker';

describe('ExecutionWorker', () => {
  const originalEnv = process.env;

  beforeEach(() => {
    jest.useFakeTimers();
    process.env = {
      ...originalEnv,
      EXECUTION_WORKER_ENABLED: 'true',
      EXECUTION_WORKER_INTERVAL_MS: '1000'
    };
  });

  afterEach(() => {
    jest.useRealTimers();
    process.env = originalEnv;
  });

  it('does not overlap processing while a previous run is still in flight', async () => {
    let resolveCurrentRun: (() => void) | undefined;
    const processNextJob = jest.fn(
      () =>
        new Promise<void>((resolve) => {
          resolveCurrentRun = resolve;
        })
    );

    const worker = new ExecutionWorker({
      processNextJob
    } as never);

    worker.onModuleInit();

    jest.advanceTimersByTime(1000);
    await Promise.resolve();
    jest.advanceTimersByTime(1000);
    await Promise.resolve();
    jest.advanceTimersByTime(3000);
    await Promise.resolve();

    expect(processNextJob).toHaveBeenCalledTimes(1);

    resolveCurrentRun?.();
    await Promise.resolve();
    await Promise.resolve();
    await worker.onModuleDestroy();
  });

  it('waits for the in-flight run to finish before shutdown completes', async () => {
    let resolveCurrentRun: (() => void) | undefined;
    const processNextJob = jest.fn(
      () =>
        new Promise<void>((resolve) => {
          resolveCurrentRun = resolve;
        })
    );

    const worker = new ExecutionWorker({
      processNextJob
    } as never);

    worker.onModuleInit();

    jest.advanceTimersByTime(1000);
    await Promise.resolve();

    let shutdownFinished = false;
    const shutdownPromise = Promise.resolve(worker.onModuleDestroy()).then(() => {
      shutdownFinished = true;
    });

    await Promise.resolve();
    expect(shutdownFinished).toBe(false);

    resolveCurrentRun?.();
    await shutdownPromise;

    expect(shutdownFinished).toBe(true);
  });
});
