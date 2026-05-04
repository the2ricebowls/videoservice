import { Module } from '@nestjs/common';

import { AccountsModule } from './modules/accounts/accounts.module';
import { DatabaseModule } from './modules/database/database.module';
import { ExecutionModule } from './modules/execution/execution.module';
import { HealthModule } from './modules/health/health.module';
import { JobsModule } from './modules/jobs/jobs.module';
import { ProviderGatewayModule } from './modules/provider-gateway/provider-gateway.module';

@Module({
  imports: [
    DatabaseModule,
    HealthModule,
    AccountsModule,
    JobsModule,
    ExecutionModule,
    ProviderGatewayModule
  ]
})
export class AppModule {}
