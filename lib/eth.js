// Minimal Ethereum signature check with no dependencies:
// keccak-256, secp256k1 public-key recovery, and personal_sign (EIP-191) address recovery.
// Only used to confirm that a wallet really signed the Tessera Desk sign-in message.

/* ---------- keccak-256 ---------- */
const M64 = (1n << 64n) - 1n;
const RC = [0x1n, 0x8082n, 0x800000000000808an, 0x8000000080008000n, 0x808bn, 0x80000001n, 0x8000000080008081n, 0x8000000000008009n,
  0x8an, 0x88n, 0x80008009n, 0x8000000an, 0x8000808bn, 0x800000000000008bn, 0x8000000000008089n, 0x8000000000008003n,
  0x8000000000008002n, 0x8000000000000080n, 0x800an, 0x800000008000000an, 0x8000000080008081n, 0x8000000000008080n, 0x80000001n, 0x8000000080008008n];
const ROT = [0, 1, 62, 28, 27, 36, 44, 6, 55, 20, 3, 10, 43, 25, 39, 41, 45, 15, 21, 8, 18, 2, 61, 56, 14];
const rotl = (x, n) => (n === 0 ? x : ((x << BigInt(n)) | (x >> BigInt(64 - n))) & M64);

function keccakF(s) {
  for (let round = 0; round < 24; round++) {
    const c = [0, 1, 2, 3, 4].map((x) => s[x] ^ s[x + 5] ^ s[x + 10] ^ s[x + 15] ^ s[x + 20]);
    for (let x = 0; x < 5; x++) {
      const d = c[(x + 4) % 5] ^ rotl(c[(x + 1) % 5], 1);
      for (let y = 0; y < 25; y += 5) s[x + y] ^= d;
    }
    const b = new Array(25);
    for (let x = 0; x < 5; x++) for (let y = 0; y < 5; y++) b[y + 5 * ((2 * x + 3 * y) % 5)] = rotl(s[x + 5 * y], ROT[x + 5 * y]);
    for (let x = 0; x < 5; x++) for (let y = 0; y < 25; y += 5) s[x + y] = b[x + y] ^ (~b[((x + 1) % 5) + y] & M64 & b[((x + 2) % 5) + y]);
    s[0] ^= RC[round];
  }
}

export function keccak256(bytes) {
  const rate = 136, padded = new Uint8Array(Math.ceil((bytes.length + 1) / rate) * rate);
  padded.set(bytes); padded[bytes.length] ^= 0x01; padded[padded.length - 1] ^= 0x80;
  const s = new Array(25).fill(0n), view = new DataView(padded.buffer);
  for (let off = 0; off < padded.length; off += rate) {
    for (let i = 0; i < rate / 8; i++) s[i] ^= view.getBigUint64(off + i * 8, true);
    keccakF(s);
  }
  const out = new Uint8Array(32), ov = new DataView(out.buffer);
  for (let i = 0; i < 4; i++) ov.setBigUint64(i * 8, s[i], true);
  return out;
}

/* ---------- secp256k1 ---------- */
const P = 0xfffffffffffffffffffffffffffffffffffffffffffffffffffffffefffffc2fn;
const N = 0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141n;
const G = [0x79be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798n, 0x483ada7726a3c4655da4fbfc0e1108a8fd17b448a68554199c47d08ffb10d4b8n];
const mod = (a, m) => ((a % m) + m) % m;
function inv(a, m) {
  let [r0, r1, t0, t1] = [mod(a, m), m, 1n, 0n];
  while (r1) { const q = r0 / r1; [r0, r1] = [r1, r0 - q * r1]; [t0, t1] = [t1, t0 - q * t1]; }
  return mod(t0, m);
}
function pow(b, e, m) { let r = 1n; b = mod(b, m); while (e > 0n) { if (e & 1n) r = (r * b) % m; b = (b * b) % m; e >>= 1n; } return r; }
function add(a, b) { // affine points, null = infinity
  if (!a) return b; if (!b) return a;
  const [x1, y1] = a, [x2, y2] = b;
  if (x1 === x2 && mod(y1 + y2, P) === 0n) return null;
  const l = x1 === x2 ? mod(3n * x1 * x1 * inv(2n * y1, P), P) : mod((y2 - y1) * inv(x2 - x1, P), P);
  const x3 = mod(l * l - x1 - x2, P);
  return [x3, mod(l * (x1 - x3) - y1, P)];
}
function mul(k, pt) { let r = null; while (k > 0n) { if (k & 1n) r = add(r, pt); pt = add(pt, pt); k >>= 1n; } return r; }

const toBig = (bytes) => BigInt('0x' + Buffer.from(bytes).toString('hex'));
const to32 = (n) => Buffer.from(n.toString(16).padStart(64, '0'), 'hex');

export const publicKey = (priv) => mul(priv, G);
export function addressOf(pub) {
  return '0x' + Buffer.from(keccak256(Buffer.concat([to32(pub[0]), to32(pub[1])]))).subarray(12).toString('hex');
}

// Recover the signer address from a 32-byte hash and a 65-byte signature (r, s, v). Returns null if invalid.
export function recoverAddress(hash, sig) {
  if (hash.length !== 32 || sig.length !== 65) return null;
  const r = toBig(sig.subarray(0, 32)), s = toBig(sig.subarray(32, 64));
  let v = sig[64]; if (v >= 27) v -= 27;
  if (v !== 0 && v !== 1) return null;
  if (r <= 0n || r >= N || s <= 0n || s >= N || r >= P) return null;
  const ySq = mod(r * r * r + 7n, P);
  let y = pow(ySq, (P + 1n) / 4n, P);
  if (mod(y * y, P) !== ySq) return null;
  if (Number(y & 1n) !== v) y = P - y;
  const rInv = inv(r, N), z = toBig(hash);
  const q = add(mul(mod(s * rInv, N), [r, y]), mul(mod(-z * rInv, N), G));
  return q ? addressOf(q) : null;
}

export function personalHash(message) {
  const body = Buffer.from(message, 'utf8');
  return keccak256(Buffer.concat([Buffer.from('\x19Ethereum Signed Message:\n' + body.length, 'utf8'), body]));
}

// Address that produced a personal_sign signature (hex string) over `message`, lower-case, or null.
export function recoverPersonal(message, signatureHex) {
  if (!/^0x[0-9a-fA-F]{130}$/.test(signatureHex || '')) return null;
  return recoverAddress(Buffer.from(personalHash(message)), Buffer.from(signatureHex.slice(2), 'hex'));
}

// Test helper: sign like a wallet would (deterministic k is not needed for tests).
export function signPersonal(message, priv, k) {
  const z = toBig(personalHash(message)), R = mul(k, G), r = mod(R[0], N);
  let s = mod(inv(k, N) * (z + r * priv), N), v = Number(R[1] & 1n);
  if (s > N / 2n) { s = N - s; v ^= 1; }
  return '0x' + to32(r).toString('hex') + to32(s).toString('hex') + (27 + v).toString(16);
}
