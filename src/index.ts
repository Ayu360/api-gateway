import http from 'node:http';

// Define a type for a backend target instance
interface TargetInstance {
  host: string;
  port: number;
}

// Map route prefixes to an ARRAY of instances instead of a single object
const TARGET_SERVICES: Record<string, TargetInstance[]> = {
  '/users': [
    { host: '127.0.0.1', port: 4001 },
    { host: '127.0.0.1', port: 4002 },
    { host: '127.0.0.1', port: 4003 },
  ],
  '/products': [
    { host: '127.0.0.1', port: 5001 },
    { host: '127.0.0.1', port: 5002 },
  ],
};

// State tracker to keep count of requests per route for Round Robin distribution
const routeCounters: Record<string, number> = {};

// ==========================================
// 1. DUMMY BACKEND SERVICES (3 User Instances & 2 Product Instances)
// ==========================================
function createDummyServer(name: string, port: number) {
  return http.createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(
      JSON.stringify({
        message: `Response served by ${name}`,
        handledByPort: port,
      })
    );
  }).listen(port, () => console.log(`🟢 ${name} running on port ${port}`));
}

// Spin up 3 instances of User Service
createDummyServer('User Service - Instance 1', 4001);
createDummyServer('User Service - Instance 2', 4002);
createDummyServer('User Service - Instance 3', 4003);

// Spin up 2 instances of Product Service
createDummyServer('Product Service - Instance A', 5001);
createDummyServer('Product Service - Instance B', 5002);

// ==========================================
// 2. THE API GATEWAY WITH LOAD BALANCING
// ==========================================
const gatewayServer = http.createServer((clientReq, clientRes) => {
  const urlPath = clientReq.url || '/';

  // Find matching route and its list of targets
  let matchedPrefix: string | undefined;
  let targetInstances: TargetInstance[] | undefined;

  for (const [prefix, instances] of Object.entries(TARGET_SERVICES)) {
    if (urlPath.startsWith(prefix)) {
      matchedPrefix = prefix;
      targetInstances = instances;
      break;
    }
  }

  if (!matchedPrefix || !targetInstances || targetInstances.length === 0) {
    clientRes.writeHead(404, { 'Content-Type': 'application/json' });
    clientRes.end(JSON.stringify({ error: 'Route not found on API Gateway' }));
    return;
  }

  // ----------------------------------------------------
  // ROUND ROBIN SELECTION ALGORITHM
  // ----------------------------------------------------
  // Initialize counter for this route if it doesn't exist yet
  if (routeCounters[matchedPrefix] === undefined) {
    routeCounters[matchedPrefix] = 0;
  }

  // Pick the instance at the current index
  const currentIndex = routeCounters[matchedPrefix]! % targetInstances.length;
  const selectedTarget = targetInstances[currentIndex]!;

  // Increment the counter for the next request
  routeCounters[matchedPrefix] = (routeCounters[matchedPrefix]! + 1) % targetInstances.length;
  // ----------------------------------------------------

  console.log(
    `[Gateway LB] ${clientReq.method} ${urlPath} -> Routed to Port ${selectedTarget.port} (Index: ${currentIndex})`
  );

  // Maintain the X-Forwarded-For chain properly
  const existingForwarded = clientReq.headers['x-forwarded-for'];
  const immediateCallerIP = clientReq.socket.remoteAddress || '';
  const xForwardedForValue = existingForwarded
    ? `${existingForwarded}, ${immediateCallerIP}`
    : immediateCallerIP;

  const proxyOptions = {
    host: selectedTarget.host,
    port: selectedTarget.port,
    path: clientReq.url,
    method: clientReq.method,
    headers: {
      ...clientReq.headers,
      'X-Forwarded-For': xForwardedForValue,
      'X-Real-IP': immediateCallerIP,
    },
  };

  const proxyReq = http.request(proxyOptions, (backendRes) => {
    clientRes.writeHead(backendRes.statusCode || 200, backendRes.headers);
    backendRes.pipe(clientRes);
  });

  proxyReq.on('error', (err) => {
    console.error(`[Gateway Error] Proxy failure to port ${selectedTarget.port}: ${err.message}`);
    clientRes.writeHead(502, { 'Content-Type': 'application/json' });
    clientRes.end(JSON.stringify({ error: 'Bad Gateway. Selected target service failed.' }));
  });

  clientReq.pipe(proxyReq);
});

gatewayServer.listen(8080, () => {
  console.log('🚀 Load-Balancing API Gateway listening live on port 8080');
});