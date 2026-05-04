import { Module } from '@nestjs/common';

import { StorageModule } from '../storage/storage.module';
import { ProviderGatewayController } from './provider-gateway.controller';
import { ProviderGatewayService } from './provider-gateway.service';

@Module({
  imports: [StorageModule],
  controllers: [ProviderGatewayController],
  providers: [ProviderGatewayService],
  exports: [ProviderGatewayService]
})
export class ProviderGatewayModule {}
