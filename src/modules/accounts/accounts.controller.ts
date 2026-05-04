import { Body, Controller, Get, Post } from '@nestjs/common';

import { AccountsService } from './accounts.service';
import { UpsertAccountDto } from './dto/upsert-account.dto';

@Controller('v1/accounts')
export class AccountsController {
  constructor(private readonly accountsService: AccountsService) {}

  @Get()
  listAccounts() {
    return this.accountsService.listAccounts();
  }

  @Post()
  upsertAccount(@Body() payload: UpsertAccountDto) {
    return this.accountsService.upsertAccount(payload);
  }
}
