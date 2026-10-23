// Chrome native messaging stdio framing <-> aiNad's private Unix socket.
// stdout is protocol only. Never log payloads or load credential configuration.
import net from 'node:net';
import path from 'node:path';
import { statSync } from 'node:fs';
const directory = path.join('/tmp', `ainad-flycreative-${process.getuid()}`);
let socket, stopped = false, input = Buffer.alloc(0), output = '';
const stop = () => { stopped = true; socket?.destroy(); process.exit(0); };
function send(message) {
  const bytes = Buffer.from(JSON.stringify(message));
  const header = Buffer.alloc(4); header.writeUInt32LE(bytes.length);
  process.stdout.write(Buffer.concat([header, bytes]));
}
function connect() {
  if (stopped) return;
  try { const info = statSync(directory); if (info.uid !== process.getuid() || (info.mode & 0o077)) return stop(); } catch { setTimeout(connect, 1000); return; }
  socket = net.connect(path.join(directory, 'bridge.sock'));
  socket.setEncoding('utf8');
  socket.on('connect', () => {
    socket.write(JSON.stringify({ hello: 'ainad-flycreative-v1' }) + '\n');
    send({ command: 'connected' });
  });
  socket.on('data', chunk => {
    output += chunk;
    if (output.length > 200000) return stop();
    let end;
    while ((end = output.indexOf('\n')) >= 0) {
      const line = output.slice(0, end); output = output.slice(end + 1);
      try { send(JSON.parse(line)); } catch { stop(); }
    }
  });
  socket.on('error', () => {});
  socket.on('close', () => { output = ''; if (!stopped) setTimeout(connect, 1000); });
}
process.stdin.on('data', chunk => {
  input = Buffer.concat([input, chunk]);
  while (input.length >= 4) {
    const length = input.readUInt32LE(0);
    if (length > 200000) return stop();
    if (input.length < length + 4) return;
    const bytes = input.subarray(4, length + 4); input = input.subarray(length + 4);
    try {
      const message = JSON.parse(bytes.toString('utf8'));
      if (typeof message.id === 'string' && /^[a-f0-9-]{36}$/.test(message.id) && message.status === 'captcha_image' &&
          typeof message.image === 'string' && message.image.length < 180000 && /^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(message.image)) {
        if (socket?.readyState === 'open') socket.write(JSON.stringify({ id: message.id, status: 'captcha_image', image: message.image }) + '\n');
        continue;
      }
      if (typeof message.id === 'string' && /^[a-f0-9-]{36}$/.test(message.id) && message.status === 'search_completed' && typeof message.sourceUrl === 'string' && message.sourceUrl.length <= 1000 &&
          ((Array.isArray(message.results) && message.results.length <= 2000) || (Array.isArray(message.cards) && message.cards.length <= 100))) {
        const packet = {id:message.id,status:message.status,sourceUrl:message.sourceUrl};
        if (Array.isArray(message.cards)) packet.cards=message.cards; else packet.results=message.results;
        if (socket?.readyState === 'open') socket.write(JSON.stringify(packet)+'\n');
        continue;
      }
      // Chrome can report only bounded status, never request arbitrary secrets.
      if (typeof message.id === 'string' && /^[a-f0-9-]{36}$/.test(message.id) &&
          ['login_required','waiting_captcha','waiting_verification','submitted','authenticated','unknown','error','captcha_filled_test','captcha_ocr_failed','waiting_otp','otp_filled','otp_submitted','otp_cancelled_test','otp_cancel_failed','searching','search_failed','session_expired','page_unavailable','page_access_denied','page_read_failed'].includes(message.status)) {
        if (socket?.readyState === 'open') socket.write(JSON.stringify({ id: message.id, status: message.status }) + '\n');
      }
    } catch { stop(); }
  }
});
process.stdin.on('end', stop);
process.stdout.on('error', stop);
connect();
