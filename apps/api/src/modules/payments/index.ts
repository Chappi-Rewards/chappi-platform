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
import { MoneyController } from './money.controller.js';
import { Money, type MoneyDependencies } from './money.service.js';
import { MONEY_POOL } from './tokens.js';

export { FakePaymentPartner, type PaymentPartner, type TransferNotice } from './partners.js';
export { PAYMENTS_ORDERS_SUBSCRIBER, pointsToPay, type OrderPayment, type OrderView } from './order-payments.service.js';
export { OrderPayments, Money, type MoneyDependencies };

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

@Module({})
export class MoneyModule {}

// A store's money (wallet, payouts, statements, payout account) and the daily payout run.
export function money(deps: MoneyDependencies): { module: DynamicModule; service: Money } {
  const service = new Money(deps);
  return {
    service,
    module: {
      module: MoneyModule,
      controllers: [MoneyController],
      providers: [
        { provide: Money, useValue: service },
        { provide: MONEY_POOL, useValue: deps.pool },
      ],
    },
  };
}
