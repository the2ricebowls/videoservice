import { Module } from '@nestjs/common';

import { DatabaseModule } from '../database/database.module';
import { StorageModule } from '../storage/storage.module';
import { VeoModule } from '../veo/veo.module';
import { ExecutionService } from './execution.service';
import { ExecutionWorker } from './execution.worker';

@Module({
  imports: [DatabaseModule, StorageModule, VeoModule],
  providers: [ExecutionService, ExecutionWorker],
  exports: [ExecutionService, ExecutionWorker]
})
export class ExecutionModule {}
