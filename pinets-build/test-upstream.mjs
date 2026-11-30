import tls from 'node:tls';
import crypto from 'node:crypto';

const path = process.argv[2] || '/socket.io/websocket?from=chart%2Fj3mUKCaZ%2F&date=2026-11-04T12%3A38%3A07&type=chart&auth=sessionid';
const host = 'data.tradingview.com';
const key = crypto.randomBytes(16).toString('base64');
const s = tls.connect({ host, port: 443, servername: host }, () => {
  const lines = [
    `GET ${path} HTTP/1.1`,
    `Host: ${host}`,
    'Upgrade: websocket',
    'Connection: Upgrade',
    `Sec-WebSocket-Key: ${key}`,
    'Sec-WebSocket-Version: 13',
    'Origin: https://www.tradingview.com',
    'User-Agent: Mozilla/5.0',
    'Accept-Language: en-US,en;q=0.9',
  ];
  s.write(lines.join('\r\n') + '\r\n\r\n');
});
let buf = Buffer.alloc(0);
s.on('data', (c) => {
  buf = Buffer.concat([buf, c]);
  const i = buf.indexOf('\r\n\r\n');
  if (i >= 0) {
    console.log('HANDSHAKE:\n' + buf.slice(0, i).toString('latin1'));
    const rest = buf.slice(i + 4);
    if (rest.length) console.log('FIRST PAYLOAD (first 400):', rest.slice(0, 400).toString('latin1'));
    // keep reading a bit then exit
    setTimeout(() => { try { s.end(); } catch {} process.exit(0); }, 3000);
  } else if (buf.length > 4000) {
    console.log('NO 101, got:', buf.slice(0, 600).toString('latin1'));
    process.exit(0);
  }
});
s.on('error', (e) => { console.log('ERR', e.code || e.message); process.exit(0); });
setTimeout(() => { console.log('TIMEOUT buf=', buf.length); process.exit(0); }, 10000);
