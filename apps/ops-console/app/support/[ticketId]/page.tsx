'use client';
import { use } from 'react';
import { TicketView } from '../../../src/TicketView.js';

export default function TicketPage({
  params,
}: {
  params: Promise<{ ticketId: string }>;
}) {
  const { ticketId } = use(params);
  return <TicketView ticketId={ticketId} />;
}
