import { createHash } from 'node:crypto';

import { Inject, Injectable } from '@nestjs/common';
import { Storage } from '@google-cloud/storage';

export const GCP_STORAGE_CLIENT = 'GCP_STORAGE_CLIENT';
export const GCP_STORAGE_BUCKET = 'GCP_STORAGE_BUCKET';

export interface GcpStorageUploadInput {
  jobCode: string;
  category: 'input' | 'output' | 'derived';
  fileName: string;
  mimeType: string;
  content: Buffer;
}

export interface GcpStorageImportUrlInput {
  jobCode: string;
  category: 'input' | 'output' | 'derived';
  sourceUrl: string;
  fileName?: string;
  mimeType?: string;
}

export interface GcpStorageUploadResult {
  bucketName: string;
  objectName: string;
  mediaUrl: string;
  mimeType: string;
  byteSize: number;
  checksumSha256: string;
}

export interface GcpStorageReadResult {
  mediaUrl: string;
  fileName: string;
  mimeType: string;
  byteSize: number;
  content: Buffer;
}

export class GcpStorageError extends Error {
  constructor(
    public readonly code:
      | 'STORAGE_WRITE_FAILED'
      | 'STORAGE_READ_FAILED'
      | 'REMOTE_MEDIA_FETCH_FAILED',
    message: string,
    public readonly retryable: boolean
  ) {
    super(message);
    this.name = 'GcpStorageError';
  }
}

@Injectable()
export class GcpStorageService {
  private static readonly REMOTE_FETCH_MAX_ATTEMPTS = 3;
  private static readonly REMOTE_FETCH_BASE_DELAY_MS = 1000;

  constructor(
    @Inject(GCP_STORAGE_CLIENT)
    private readonly storage: Pick<Storage, 'bucket'>,
    @Inject(GCP_STORAGE_BUCKET)
    private readonly bucketName: string
  ) {}

  protected async sleep(milliseconds: number) {
    if (milliseconds <= 0) {
      return;
    }

    await new Promise((resolve) => setTimeout(resolve, milliseconds));
  }

  async uploadJobMedia(input: GcpStorageUploadInput): Promise<GcpStorageUploadResult> {
    assertBucketName(this.bucketName);

    const normalizedName = normalizeFileName(input.fileName);
    const objectName = `execution/jobs/${input.jobCode}/${input.category}/${normalizedName}`;
    const bucket = this.storage.bucket(this.bucketName);
    const file = bucket.file(objectName);

    try {
      await file.save(input.content, {
        contentType: input.mimeType,
        resumable: false
      });
    } catch (error) {
      throw wrapStorageError('STORAGE_WRITE_FAILED', error);
    }

    return {
      bucketName: this.bucketName,
      objectName,
      mediaUrl: `gs://${this.bucketName}/${objectName}`,
      mimeType: input.mimeType,
      byteSize: input.content.byteLength,
      checksumSha256: createHash('sha256').update(input.content).digest('hex')
    };
  }

  async importUrlToJobMedia(input: GcpStorageImportUrlInput): Promise<GcpStorageUploadResult> {
    let response: Response;
    try {
      response = await this.fetchRemoteMedia(input.sourceUrl);
    } catch (error) {
      throw wrapStorageError('REMOTE_MEDIA_FETCH_FAILED', error);
    }

    if (!response.ok) {
      throw new GcpStorageError(
        'REMOTE_MEDIA_FETCH_FAILED',
        `Failed to fetch remote media: ${response.status} ${response.statusText}`,
        response.status >= 500
      );
    }

    const responseMimeType = response.headers.get('content-type')?.split(';')[0]?.trim();
    const mimeType = input.mimeType ?? responseMimeType ?? 'application/octet-stream';
    const content = Buffer.from(await response.arrayBuffer());
    const fileName = input.fileName ?? deriveFileNameFromUrl(input.sourceUrl, mimeType);

    return this.uploadJobMedia({
      jobCode: input.jobCode,
      category: input.category,
      fileName,
      mimeType,
      content
    });
  }

  private async fetchRemoteMedia(sourceUrl: string) {
    let lastError: unknown;

    for (
      let attempt = 1;
      attempt <= GcpStorageService.REMOTE_FETCH_MAX_ATTEMPTS;
      attempt += 1
    ) {
      try {
        const response = await fetch(sourceUrl);
        if (
          response.ok ||
          !isRetryableRemoteFetchStatus(response.status) ||
          attempt === GcpStorageService.REMOTE_FETCH_MAX_ATTEMPTS
        ) {
          return response;
        }
      } catch (error) {
        lastError = error;
        if (attempt === GcpStorageService.REMOTE_FETCH_MAX_ATTEMPTS) {
          break;
        }
      }

      await this.sleep(attempt * GcpStorageService.REMOTE_FETCH_BASE_DELAY_MS);
    }

    throw lastError ?? new Error('Remote media fetch failed.');
  }

  async readMedia(mediaUrl: string): Promise<GcpStorageReadResult> {
    if (mediaUrl.startsWith('gs://')) {
      return this.readGsMedia(mediaUrl);
    }

    const response = await fetch(mediaUrl);
    if (!response.ok) {
      throw new Error(`Failed to fetch remote media: ${response.status} ${response.statusText}`);
    }

    const content = Buffer.from(await response.arrayBuffer());
    const responseMimeType = response.headers.get('content-type')?.split(';')[0]?.trim();
    const fileName = deriveFileNameFromUrl(mediaUrl, responseMimeType ?? 'application/octet-stream');

    return {
      mediaUrl,
      fileName,
      mimeType: responseMimeType ?? inferMimeTypeFromFileName(fileName),
      byteSize: content.byteLength,
      content
    };
  }

  private async readGsMedia(mediaUrl: string): Promise<GcpStorageReadResult> {
    const parsedLocation = parseGsMediaUrl(mediaUrl);
    const bucket = this.storage.bucket(parsedLocation.bucketName);
    const file = bucket.file(parsedLocation.objectName);
    let content: Buffer;
    try {
      [content] = await file.download();
    } catch (error) {
      throw wrapStorageError('STORAGE_READ_FAILED', error);
    }
    const fileName = parsedLocation.objectName.split('/').filter(Boolean).pop() ?? 'file.bin';

    return {
      mediaUrl,
      fileName,
      mimeType: inferMimeTypeFromFileName(fileName),
      byteSize: content.byteLength,
      content
    };
  }
}

function normalizeFileName(fileName: string) {
  const lower = fileName.trim().toLowerCase();
  const extension = lower.includes('.') ? lower.split('.').pop() ?? '' : '';
  const base = lower.includes('.') ? lower.slice(0, lower.lastIndexOf('.')) : lower;
  const tokens = base
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean);

  const normalizedBase = base
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\-_ ]+/g, ' ')
    .trim()
    .toLowerCase();
  const preferredBase =
    /[-_]/.test(normalizedBase) && !/\s/.test(normalizedBase)
      ? normalizedBase.replace(/[_\s]+/g, '-')
      : tokens.length === 0
        ? 'file'
        : tokens[tokens.length - 1]!;
  const safeExtension = extension.replace(/[^a-z0-9]/g, '');

  return safeExtension ? `${preferredBase}.${safeExtension}` : preferredBase;
}

function deriveFileNameFromUrl(sourceUrl: string, mimeType: string) {
  try {
    const parsedUrl = new URL(sourceUrl);
    const rawName = parsedUrl.pathname.split('/').filter(Boolean).pop();
    if (rawName) {
      return decodeURIComponent(rawName);
    }
  } catch {
    // Ignore URL parsing errors and fall back to mime-based naming.
  }

  return `remote-asset.${extensionFromMimeType(mimeType)}`;
}

function extensionFromMimeType(mimeType: string) {
  switch (mimeType) {
    case 'image/png':
      return 'png';
    case 'image/jpeg':
      return 'jpg';
    case 'image/webp':
      return 'webp';
    case 'video/mp4':
      return 'mp4';
    default:
      return 'bin';
  }
}

function inferMimeTypeFromFileName(fileName: string) {
  const extension = fileName.includes('.') ? fileName.split('.').pop()?.toLowerCase() : '';
  switch (extension) {
    case 'png':
      return 'image/png';
    case 'jpg':
    case 'jpeg':
      return 'image/jpeg';
    case 'webp':
      return 'image/webp';
    case 'gif':
      return 'image/gif';
    case 'mp4':
      return 'video/mp4';
    default:
      return 'application/octet-stream';
  }
}

function parseGsMediaUrl(mediaUrl: string) {
  const withoutScheme = mediaUrl.replace(/^gs:\/\//, '');
  const slashIndex = withoutScheme.indexOf('/');
  if (slashIndex <= 0 || slashIndex === withoutScheme.length - 1) {
    throw new Error(`Invalid gs media url: ${mediaUrl}`);
  }

  return {
    bucketName: withoutScheme.slice(0, slashIndex),
    objectName: withoutScheme.slice(slashIndex + 1)
  };
}

function wrapStorageError(
  code: GcpStorageError['code'],
  error: unknown
) {
  const message = error instanceof Error ? error.message : 'Unknown storage error';
  return new GcpStorageError(code, message, isRetryableStorageMessage(message));
}

function isRetryableStorageMessage(message: string) {
  const normalized = message.toLowerCase();
  if (
    normalized.includes('storage.objects.create') ||
    normalized.includes('storage.objects.get') ||
    normalized.includes('permission denied') ||
    normalized.includes('does not have') ||
    normalized.includes('access denied') ||
    normalized.includes('gcp_storage_bucket is required')
  ) {
    return false;
  }

  return true;
}

function isRetryableRemoteFetchStatus(status: number) {
  return status === 408 || status === 429 || status === 500 || status === 502 || status === 503 || status === 504;
}

function assertBucketName(bucketName: string) {
  if (!bucketName) {
    throw new GcpStorageError('STORAGE_WRITE_FAILED', 'GCP_STORAGE_BUCKET is required', false);
  }
}
