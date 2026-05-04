import { Global, Module } from '@nestjs/common';
import { Storage } from '@google-cloud/storage';

import { GcpStorageService, GCP_STORAGE_BUCKET, GCP_STORAGE_CLIENT } from './gcp-storage.service';

@Global()
@Module({
  providers: [
    {
      provide: GCP_STORAGE_CLIENT,
      useFactory: () =>
        new Storage({
          projectId: process.env.GCP_PROJECT_ID,
          credentials: process.env.GCP_SERVICE_ACCOUNT_JSON
            ? JSON.parse(process.env.GCP_SERVICE_ACCOUNT_JSON)
            : undefined
        })
    },
    {
      provide: GCP_STORAGE_BUCKET,
      useFactory: () => process.env.GCP_STORAGE_BUCKET ?? ''
    },
    GcpStorageService
  ],
  exports: [GcpStorageService, GCP_STORAGE_BUCKET, GCP_STORAGE_CLIENT]
})
export class StorageModule {}
