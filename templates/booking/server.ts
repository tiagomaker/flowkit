import { createServer } from "node:http";
import { endpoint } from "./flow.ts";

// Production endpoint. WhatsApp sends encrypted POST requests here; `endpoint.node()`
// decrypts them, checks the signature, runs your handlers and encrypts the reply.
// Put it behind HTTPS (a reverse proxy, a tunnel or your platform's load balancer).
const port = Number(process.env.PORT ?? 3000);

createServer(endpoint.node()).listen(port, () => {
  console.log(`Flow endpoint listening on http://localhost:${port}`);
});
