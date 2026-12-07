'use client';
import { use } from 'react';
import { OrderView } from '../../../src/Orders.js';

export default function OrderPage({
  params,
}: {
  params: Promise<{ orderId: string }>;
}) {
  const { orderId } = use(params);
  return <OrderView orderId={orderId} />;
}
