import { ArrayMaxSize, IsArray, IsIn, IsOptional, IsString, IsUrl, MinLength } from 'class-validator';

export class CreateJobDto {
  @IsOptional()
  @IsString()
  @IsIn(['VEO'])
  providerCode?: string;

  @IsOptional()
  @IsString()
  @IsIn(['VEO_3'])
  modelCode?: string;

  @IsString()
  @IsIn(['TEXT_TO_VIDEO', 'TEXT_TO_IMAGE', 'IMAGE_TO_VIDEO'])
  operationCode!: string;

  @IsString()
  @MinLength(10)
  promptText!: string;

  @IsOptional()
  @IsString()
  @IsIn(['16:9', '9:16'])
  aspectRatioCode?: string;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(4)
  @IsUrl(
    {
      protocols: ['http', 'https'],
      require_protocol: true
    },
    { each: true }
  )
  referenceImageUrls?: string[];
}
