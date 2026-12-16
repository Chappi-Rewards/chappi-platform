import { Controller, Get, HttpCode, Inject, Post, Req } from '@nestjs/common';
import { Roles, type Caller, type GatewayRequest } from '../../gateway.js';
import { Inbox } from './inbox.js';

type Signed = GatewayRequest & { caller: Caller };

@Controller('v1/me/notifications')
export class InboxController {
  constructor(@Inject(Inbox) private readonly inbox: Inbox) {}

  @Get()
  @Roles('shopper')
  listMyNotifications(@Req() request: Signed) {
    return this.inbox.list(request.caller.id);
  }

  @Post('read')
  @Roles('shopper')
  @HttpCode(200)
  markMyNotificationsRead(@Req() request: Signed) {
    return this.inbox.markAllRead(request.caller.id);
  }
}
