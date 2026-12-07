'use client';
import { use } from 'react';
import { AgentView } from '../../../src/FieldCities.js';

export default function AgentPage({
  params,
}: {
  params: Promise<{ agentId: string }>;
}) {
  const { agentId } = use(params);
  return <AgentView agentId={agentId} />;
}
