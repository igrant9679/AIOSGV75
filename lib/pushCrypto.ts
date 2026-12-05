import crypto from "crypto";

/**
 * Web Push with Node's own crypto, no package (rule 86): the message encryption of RFC 8291 (aes128gcm,
 * RFC 8188) and the sender's signature of RFC 8292 (VAPID). Pure: no files, no network. Tested by
 * scripts/test-inbox.mjs, which decrypts what this writes the way a browser does.
 */
const b64u = (b: Buffer) => b.toString("base64url");
const from64 = (s: string) => Buffer.from(s, "base64url");

export interface VapidKeys {
  /** the uncompressed P-256 public point, base64url: what a browser subscribes with */
  publicKey: string;
  /** the private key as a JWK (a credential) */
  privateJwk: crypto.JsonWebKey;
}

export function newVapidKeys(): VapidKeys {
  const { publicKey, privateKey } = crypto.generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const jwk = publicKey.export({ format: "jwk" });
  const point = Buffer.concat([Buffer.from([4]), from64(String(jwk.x)), from64(String(jwk.y))]);
  return { publicKey: b64u(point), privateJwk: privateKey.export({ format: "jwk" }) };
}

/** The Authorization header a push service checks: a short-lived token for that service only, signed with our key. */
export function vapidHeader(endpoint: string, keys: VapidKeys, subject: string, now = Date.now()): string {
  const aud = new URL(endpoint).origin;
  const head = b64u(Buffer.from(JSON.stringify({ typ: "JWT", alg: "ES256" })));
  const body = b64u(Buffer.from(JSON.stringify({ aud, exp: Math.floor(now / 1000) + 12 * 3600, sub: subject })));
  const key = crypto.createPrivateKey({ key: keys.privateJwk, format: "jwk" });
  const sig = crypto.sign("sha256", Buffer.from(`${head}.${body}`), { key, dsaEncoding: "ieee-p1363" });
  return `vapid t=${head}.${body}.${b64u(sig)}, k=${keys.publicKey}`;
}

/** Encrypt a message for one browser (its p256dh key and auth secret). Returns the request body. */
export function encryptPush(text: string, p256dh: string, auth: string): Buffer {
  const uaPublic = from64(p256dh);
  const authSecret = from64(auth);
  if (uaPublic.length !== 65 || uaPublic[0] !== 4 || authSecret.length < 16) throw new Error("not a push subscription's keys");
  const ecdh = crypto.createECDH("prime256v1");
  ecdh.generateKeys();
  const asPublic = ecdh.getPublicKey();
  const shared = ecdh.computeSecret(uaPublic);
  const hk = (ikm: Buffer, salt: Buffer, info: Buffer, n: number) => Buffer.from(crypto.hkdfSync("sha256", ikm, salt, info, n));
  const ikm = hk(shared, authSecret, Buffer.concat([Buffer.from("WebPush: info\0"), uaPublic, asPublic]), 32);
  const salt = crypto.randomBytes(16);
  const cek = hk(ikm, salt, Buffer.from("Content-Encoding: aes128gcm\0"), 16);
  const nonce = hk(ikm, salt, Buffer.from("Content-Encoding: nonce\0"), 12);
  const cipher = crypto.createCipheriv("aes-128-gcm", cek, nonce);
  // one record: the text, then 0x02 (the last record's mark)
  const ct = Buffer.concat([cipher.update(Buffer.concat([Buffer.from(text, "utf8"), Buffer.from([2])])), cipher.final(), cipher.getAuthTag()]);
  const rs = Buffer.alloc(4);
  rs.writeUInt32BE(4096);
  return Buffer.concat([salt, rs, Buffer.from([asPublic.length]), asPublic, ct]);
}

/** The services browsers hand out subscriptions for. A subscription naming any other address is refused: we call it. */
const PUSH_HOSTS = [/^fcm\.googleapis\.com$/, /^([a-z0-9-]+\.)?push\.apple\.com$/, /^updates\.push\.services\.mozilla\.com$/, /^[a-z0-9-]+\.notify\.windows\.com$/];
export function pushEndpointOk(endpoint: unknown): endpoint is string {
  if (typeof endpoint !== "string" || endpoint.length > 1000) return false;
  try {
    const u = new URL(endpoint);
    return u.protocol === "https:" && !u.username && (u.port === "" || u.port === "443") && PUSH_HOSTS.some((re) => re.test(u.hostname));
  } catch {
    return false;
  }
}
