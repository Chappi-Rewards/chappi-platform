'use client';
import { use } from 'react';
import { MerchantProfileView } from '../../../src/Merchants.js';

export default function MerchantPage({
  params,
}: {
  params: Promise<{ storeId: string }>;
}) {
  const { storeId } = use(params);
  return <MerchantProfileView storeId={storeId} />;
}
