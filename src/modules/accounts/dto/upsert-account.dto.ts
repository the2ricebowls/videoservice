import { IsIn, IsInt, IsOptional, IsString, Min, MinLength } from 'class-validator';

export class UpsertAccountDto {
  @IsOptional()
  @IsString()
  @MinLength(3)
  code?: string;

  @IsOptional()
  @IsString()
  @IsIn(['VEO'])
  providerCode?: string;

  @IsOptional()
  @IsString()
  @IsIn(['VEO_3'])
  modelCode?: string;

  @IsString()
  @MinLength(1)
  label!: string;

  @IsOptional()
  @IsString()
  @IsIn(['ACTIVE', 'DISABLED'])
  statusCode?: string;

  @IsOptional()
  @IsString()
  // Deprecated compatibility input only. Live cookies come from browser runtime.
  cookieValue?: string | null;

  @IsOptional()
  @IsString()
  @IsIn(['GOOGLE_EMAIL'])
  runtimePrincipalTypeCode?: string | null;

  @IsOptional()
  @IsString()
  @MinLength(3)
  runtimePrincipalValue?: string | null;

  @IsOptional()
  @IsString()
  @IsIn(['READY', 'MISSING', 'INVALID'])
  // Deprecated compatibility input only. Runtime readiness is derived from broker/runtime state.
  cookieStatusCode?: string;

  @IsOptional()
  @IsInt()
  @Min(0)
  maxVideoConcurrency?: number;
}
