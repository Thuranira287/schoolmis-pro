import { encryptData, decryptData } from '../security/encryption.js';
import { scanQRCode } from '../../android/plugins/camera-qr.js';

const CHUNK_SIZE = 800;
const PROTOCOL_TAG = 'MISQR';

function generateTransferId() {
  return Math.random().toString(36).slice(2, 8).toUpperCase();
}

// SENDER SIDE
export async function encodeForTransfer(data) {
  const encrypted = await encryptData(JSON.stringify(data));
  const transferId = generateTransferId();

  const chunks = [];
  for (let i = 0; i < encrypted.length; i += CHUNK_SIZE) {
    chunks.push(encrypted.slice(i, i + CHUNK_SIZE));
  }

  return chunks.map((chunk, i) =>
    `${PROTOCOL_TAG}|${transferId}|${i + 1}|${chunks.length}|${chunk}`
  );
}

export function renderQRSequence(containerEl, qrChunks, { intervalMs = 1500 } = {}) {
  let index = 0;
  containerEl.innerHTML = '';
  const qr = new window.QRCode(containerEl, { text: qrChunks[0], width: 260, height: 260 });

  const timer = setInterval(() => {
    index = (index + 1) % qrChunks.length;
    qr.clear();
    qr.makeCode(qrChunks[index]);
  }, intervalMs);

  return () => clearInterval(timer); 
}

// RECEIVER SIDE 
const receiveBuffers = new Map();

export async function receiveChunk(rawScan) {
  const [tag, transferId, indexStr, totalStr, chunk] = rawScan.split('|');
  if (tag !== PROTOCOL_TAG) throw new Error('Not a School MIS Pro transfer QR code.');

  const index = parseInt(indexStr, 10);
  const total = parseInt(totalStr, 10);

  if (!receiveBuffers.has(transferId)) {
    receiveBuffers.set(transferId, { total, chunks: new Map() });
  }
  const buffer = receiveBuffers.get(transferId);
  buffer.chunks.set(index, chunk);

  if (buffer.chunks.size < buffer.total) {
    return { complete: false, received: buffer.chunks.size, total: buffer.total, transferId };
  }

  const ordered = Array.from({ length: buffer.total }, (_, i) => buffer.chunks.get(i + 1)).join('');
  receiveBuffers.delete(transferId);
  const decrypted = await decryptData(ordered);
  return { complete: true, data: JSON.parse(decrypted), transferId };
}

// Convenience loop for native platforms
export async function scanUntilComplete(onProgress) {
  while (true) {
    const raw = await scanQRCode();
    if (!raw) return null;
    const result = await receiveChunk(raw);
    if (onProgress) onProgress(result);
    if (result.complete) return result.data;
  }
}
