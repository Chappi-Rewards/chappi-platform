'use client';
import { use } from 'react';
import { FraudCaseView } from '../../../src/Fraud.js';

export default function FraudCasePage({
  params,
}: {
  params: Promise<{ caseId: string }>;
}) {
  const { caseId } = use(params);
  return <FraudCaseView caseId={caseId} />;
}
