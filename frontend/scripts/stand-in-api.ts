// A stand-in for the API, for the iPhone's battery run (scripts/test-perf-ios.sh): it answers every sync with nothing
// new and takes any telemetry, as the browser's battery run's stand-in does (e2e/api.ts), and allows whatever headers
// the app's requests ask to send. Prints its URL, then serves until it's stopped.
//   node scripts/stand-in-api.ts

import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';

const server = createServer((request, response) => {
  request.resume().on('end', () => {
    const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': request.headers['access-control-request-headers'] ?? '*' };
    if (request.method === 'OPTIONS') return response.writeHead(204, cors).end();
    const body = request.url?.endsWith('/v1/logs') ? '{}' : JSON.stringify({ cursor: 0, more: false, changes: [] });
    response.writeHead(200, { ...cors, 'content-type': 'application/json' }).end(body);
  });
});
server.listen(0, '127.0.0.1', () => console.log(`http://127.0.0.1:${(server.address() as AddressInfo).port}`));
