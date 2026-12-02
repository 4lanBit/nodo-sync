import { connect } from 'cloudflare:sockets';

const UUID = 'a8f3c210-d424-4583-b36e-524ab1f0afa4';

function parseUUID(uuidStr) {
  const hex = uuidStr.replace(/-/g, '');
  const bytes = new Uint8Array(16);
  for (let i = 0; i < 16; i++) {
    bytes[i] = parseInt(hex.substring(i * 2, i * 2 + 2), 16);
  }
  return bytes;
}

const EXPECTED_UUID = parseUUID(UUID);

function matchUUID(buf) {
  for (let i = 0; i < 16; i++) {
    if (buf[i + 1] !== EXPECTED_UUID[i]) return false;
  }
  return true;
}

export default {
  async fetch(request, env) {
    if (request.headers.get('Upgrade') !== 'websocket') {
      return env.ASSETS ? env.ASSETS.fetch(request) : new Response('Service Status: Online', { status: 200 });
    }

    const [client, server] = Object.values(new WebSocketPair());
    server.accept();

    let tcpWriter = null;
    let isConnected = false;
    let writeChain = Promise.resolve();

    server.addEventListener('message', (event) => {
      if (typeof event.data === 'string') return;
      const data = new Uint8Array(event.data);

      if (isConnected) {
        writeChain = writeChain
          .then(() => tcpWriter && tcpWriter.write(data))
          .catch(() => server.close());
        return;
      }

      if (data.byteLength < 24 || data[0] !== 0 || !matchUUID(data)) {
        server.close(1008, 'Invalid header');
        return;
      }

      const optLen = data[17];
      let offset = 18 + optLen;
      const cmd = data[offset];
      if (cmd !== 1) {
        server.close(1003, 'Only TCP supported');
        return;
      }

      const port = (data[offset + 1] << 8) | data[offset + 2];
      const addrType = data[offset + 3];
      offset += 4;

      let host = '';
      if (addrType === 1) {
        host = `${data[offset]}.${data[offset + 1]}.${data[offset + 2]}.${data[offset + 3]}`;
        offset += 4;
      } else if (addrType === 2) {
        const domainLen = data[offset];
        offset += 1;
        host = new TextDecoder().decode(data.slice(offset, offset + domainLen));
        offset += domainLen;
      } else if (addrType === 3) {
        const parts = [];
        for (let i = 0; i < 8; i++) {
          parts.push(((data[offset + i * 2] << 8) | data[offset + i * 2 + 1]).toString(16));
        }
        host = parts.join(':');
        offset += 16;
      } else {
        server.close(1003, 'Unsupported address');
        return;
      }

      isConnected = true;
      const initialPayload = data.slice(offset);

      try {
        const socket = connect({ hostname: host, port });
        tcpWriter = socket.writable.getWriter();
        if (initialPayload.byteLength > 0) {
          writeChain = writeChain.then(() => tcpWriter.write(initialPayload));
        }

        let sentHeader = false;
        const reader = socket.readable.getReader();
        (async () => {
          try {
            while (true) {
              const { done, value } = await reader.read();
              if (done) break;
              if (!sentHeader) {
                const out = new Uint8Array(2 + value.byteLength);
                out[0] = 0;
                out[1] = 0;
                out.set(value, 2);
                server.send(out);
                sentHeader = true;
              } else {
                server.send(value);
              }
            }
          } catch (_) {
          } finally {
            try { server.close(); } catch (_) {}
          }
        })();
      } catch (_) {
        try { server.close(); } catch (_) {}
      }
    });

    server.addEventListener('close', () => {
      if (tcpWriter) tcpWriter.close().catch(() => {});
    });

    return new Response(null, { status: 101, webSocket: client });
  },
};