import { createServer } from 'node:http';
import { createMockFetch } from './router.js';

// Serves the mock API over HTTP for web apps in development: pnpm --filter @chappi/contracts mock.
const port = Number(process.env.MOCK_API_PORT ?? '4010');
const mockFetch = createMockFetch();

createServer(async (req, res) => {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  const headers = new Headers();
  for (const [name, value] of Object.entries(req.headers))
    if (typeof value === 'string') headers.set(name, value);
  const body = chunks.length > 0 ? Buffer.concat(chunks) : undefined;
  const reply = await mockFetch(`http://mock.chappi${req.url ?? '/'}`, {
    method: req.method,
    headers,
    body,
  });
  res.writeHead(reply.status, {
    'Content-Type': 'application/json',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers':
      'Content-Type, Authorization, Idempotency-Key',
    'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE',
  });
  res.end(req.method === 'OPTIONS' ? '' : await reply.text());
}).listen(port, () => {
  process.stdout.write(`Chappi mock API on http://localhost:${port}\n`);
});
