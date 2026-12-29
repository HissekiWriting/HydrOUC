'use strict';

const net = require('node:net');
const [host, portText, timeoutText] = process.argv.slice(2);
const port = Number(portText);
const deadline = Date.now() + Number(timeoutText || 60000);
if (!host || !Number.isInteger(port)) throw new Error('usage: wait-port.cjs <host> <port> [timeout-ms]');

function attempt() {
  const socket = net.createConnection({ host, port });
  socket.setTimeout(1000);
  socket.once('connect', () => {
    socket.destroy();
    console.log(`ready ${host}:${port}`);
  });
  socket.once('error', retry);
  socket.once('timeout', () => {
    socket.destroy();
    retry();
  });
}

function retry() {
  if (Date.now() >= deadline) {
    console.error(`timed out waiting for ${host}:${port}`);
    process.exit(1);
  }
  setTimeout(attempt, 250);
}

attempt();
