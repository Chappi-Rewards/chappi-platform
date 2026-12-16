// Payments: public interface. Pickup order payments (T11a); shop accounts, terminals, payouts and
// settlement follow.
import { Module, type DynamicModule } from '@nestjs/common';
import { PaymentsController } from './payments.controller.js';
import {
  OrderPayments,
  ordersSubscriberFor,
  type OrderPaymentsDependencies,
} from './order-payments.service.js';
import type { Subscriber } from '../../events.js';

export { FakePaymentPartner, type PaymentPartner, type TransferNotice } from './partners.js';
export { PAYMENTS_ORDERS_SUBSCRIBER, pointsToPay, type OrderPayment, type OrderView } from './order-payments.service.js';
export { OrderPayments };

@Module({})
export class PaymentsModule {}

export function payments(deps: OrderPaymentsDependencies): {
  module: DynamicModule;
  orders: OrderPayments;
  ordersSubscriber: Subscriber;
} {
  const orders = new OrderPayments(deps);
  return {
    orders,
    ordersSubscriber: ordersSubscriberFor(orders),
    module: {
      module: PaymentsModule,
      controllers: [PaymentsController],
      providers: [{ provide: OrderPayments, useValue: orders }],
    },
  };
}
