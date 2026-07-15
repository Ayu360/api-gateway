import http from 'node:http';

// 1. CONFIGURATION: Define where our internal microservices live
const TARGET_SERVICES = {
  '/users': { host: '127.0.0.1', port: 4001 },
  '/products': { host: '127.0.0.1', port: 4002 },
};

// ==========================================
// 2. DUMMY BACKEND SERVICES (For Testing)
// ==========================================
// User Service running on port 4001
http.createServer((req, res) => {
  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ service: 'User Service', data: ['Ayush', 'John', 'Sarah'] }));
}).listen(4001, () => console.log('👤 User Service running on port 4001'));

// Product Service running on port 4002
http.createServer((req, res) => {
  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ service: 'Product Service', data: ['Laptop', 'Keyboard', 'Mouse'] }));
}).listen(4002, () => console.log('📦 Product Service running on port 4002'));


// ==========================================
// 3. THE API GATEWAY (Our Reverse Proxy)
// ==========================================
const gatewayServer = http.createServer((clientReq, clientRes) => {
  const urlPath = clientReq.url || '/';
  debugger;
  // Find which backend service handles this prefix path
  let targetConfig: { host: string; port: number } | undefined;
  
  for (const [prefix, config] of Object.entries(TARGET_SERVICES)) {
    if (urlPath.startsWith(prefix)) {
      targetConfig = config;
      break;
    }
  }

  // If no matching route is found, return a 404 immediately
  if (!targetConfig) {
    clientRes.writeHead(404, { 'Content-Type': 'application/json' });
    clientRes.end(JSON.stringify({ error: 'Route not found on API Gateway' }));
    return;
  }

  console.log(`[Gateway] Routing ${clientReq.method} ${urlPath} -> http://${targetConfig.host}:${targetConfig.port}`);

  // Create the proxy request options targeting our backend service
  const proxyOptions = {
    host: targetConfig.host,
    port: targetConfig.port,
    path: clientReq.url,
    method: clientReq.method,
    headers: {
      ...clientReq.headers,
      // System Design best practice: Forward the real client's IP address
      'X-Forwarded-For': clientReq.socket.remoteAddress || '',
      'X-Real-IP': clientReq.socket.remoteAddress || '',
    }
  };

  // Initiate the outgoing request to the backend microservice
  const proxyReq = http.request(proxyOptions, (backendRes) => {
    // Send the backend's status code and headers back to the client
    clientRes.writeHead(backendRes.statusCode || 200, backendRes.headers);
    
    // STREAMING: Pipe the backend's response body data straight back to the user
    backendRes.pipe(clientRes);
  });

  // Handle errors if the backend service is dead/unreachable
  proxyReq.on('error', (err) => {
    console.error(`[Gateway Error]: Fail to proxy request: ${err.message}`);
    clientRes.writeHead(502, { 'Content-Type': 'application/json' });
    clientRes.end(JSON.stringify({ error: 'Bad Gateway. Target service might be down.' }));
  });

  // STREAMING: Pipe the incoming client request body (if any, like POST JSON) straight to the backend
  clientReq.pipe(proxyReq);
});

// Start our API Gateway front door on port 8080
gatewayServer.listen(8080, () => {
  console.log('🚀 API Gateway "Front Door" listening live on port 8080');
});