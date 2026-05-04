import { Module } from '@nestjs/common';

import { BrowserRuntimeBridgeService } from './browser-runtime.bridge';
import { VeoHttpClientService } from './veo-http.client';
import { BROWSER_RUNTIME_BRIDGE, VEO_HTTP_CLIENT, VeoService } from './veo.service';

@Module({
  providers: [
    {
      provide: BROWSER_RUNTIME_BRIDGE,
      useClass: BrowserRuntimeBridgeService
    },
    {
      provide: VEO_HTTP_CLIENT,
      useClass: VeoHttpClientService
    },
    VeoService
  ],
  exports: [VeoService, BROWSER_RUNTIME_BRIDGE, VEO_HTTP_CLIENT]
})
export class VeoModule {}
