import { Body, Controller, Post, Res } from '@nestjs/common';
import { Response } from 'express';

import { VeoExecutionRequest } from '../veo/veo-http.client';
import { ProviderGatewayService } from './provider-gateway.service';

@Controller('v1/executions')
export class ProviderGatewayController {
  constructor(private readonly providerGatewayService: ProviderGatewayService) {}

  @Post()
  async execute(@Body() input: VeoExecutionRequest, @Res({ passthrough: true }) response: Response) {
    const result = await this.providerGatewayService.execute(input);
    response.status(result.httpStatus);
    return result.body;
  }
}
