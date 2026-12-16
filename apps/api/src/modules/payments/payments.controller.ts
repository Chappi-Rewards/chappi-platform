import { Body, Controller, Get, HttpCode, Inject, Param, Post, Req } from '@nestjs/common';
import { PartnerCallback, Roles, type Caller, type GatewayRequest } from '../../gateway.js';
import { currentTransaction } from '../../idempotency.js';
import { OrderPayments } from './order-payments.service.js';

type Signed = GatewayRequest & { caller: Caller };

@Controller('v1')
export class PaymentsController {
  constructor(@Inject(OrderPayments) private readonly payments: OrderPayments) {}

  // A GET that may open the account, so it runs in its own transaction.
  @Get('orders/:orderId/payment')
  @Roles('shopper')
  async getOrderPayment(@Req() request: Signed, @Param('orderId') orderId: string) {
    return this.payments.inTransaction((client) => this.payments.transferDetails(client, request.caller, orderId));
  }

  @Post('orders/:orderId/pay-with-points')
  @Roles('shopper')
  @HttpCode(200)
  async payOrderWithPoints(
    @Req() request: Signed,
    @Param('orderId') orderId: string,
    @Body() body: Record<string, unknown> | null,
  ) {
    const client = currentTransaction();
    await this.payments.payWithPoints(client, request.caller, orderId, body ?? {});
    return this.payments.order(client, request.caller, orderId);
  }

  @Post('payments/callbacks/:partner')
  @PartnerCallback()
  @HttpCode(200)
  receivePaymentCallback(@Req() request: GatewayRequest, @Param('partner') partner: string, @Body() body: unknown) {
    return this.payments.receiveTransfer(currentTransaction(), partner, request.headers, body);
  }
}
