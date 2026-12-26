// Shared by the phone and its computer. The relay sees routing, public keys, nonces
// and frame sizes. Each direction has its own key and implicit, ordered frame number.
const utf8 = new TextEncoder();
const read = new TextDecoder("utf-8",{fatal:true});

function encode(bytes) {
  let s = "";
  for (let i=0; i<bytes.length; i+=32768) s += String.fromCharCode(...bytes.subarray(i,i+32768));
  return btoa(s);
}
function decode(s) {
  if (typeof s !== "string") throw Error();
  const raw = atob(s), bytes = new Uint8Array(raw.length);
  for (let i=0; i<raw.length; i++) bytes[i] = raw.charCodeAt(i);
  return bytes;
}
export async function hash(text) {
  const digest = await crypto.subtle.digest("SHA-256", utf8.encode(text));
  return Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2,"0")).join("");
}
export const pairingRoute = code => hash("herdr-kit/pair/" + code);
export const hostRoute = key => hash("herdr-kit/host/" + key);
export const nonce = () => encode(crypto.getRandomValues(new Uint8Array(32)));
export const ec = {name:"ECDH",namedCurve:"P-256"};
export const publicText = async key => encode(new Uint8Array(await crypto.subtle.exportKey("raw",key)));
export const deviceKeys = () => crypto.subtle.generateKey(ec, false, ["deriveBits"]);

function iv(n) {
  const bytes = new Uint8Array(12);
  new DataView(bytes.buffer).setBigUint64(4,BigInt(n));
  return {name:"AES-GCM",iv:bytes};
}

export async function sessionKeys({privateKey,computer,phone,origin,code="",desktop=false}) {
  for (const message of [computer,phone]) {
    if (typeof message?.key !== "string" || message.key.length !== 88 ||
        typeof message.nonce !== "string" || message.nonce.length !== 44 ||
        decode(message.nonce).length !== 32) throw Error();
  }
  const peer = desktop ? phone.key : computer.key;
  const key = await crypto.subtle.importKey("raw", decode(peer), ec, true, []);
  if (await publicText(key) !== peer) throw Error();
  const shared = await crypto.subtle.deriveBits({name:"ECDH",public:key}, privateKey, 256);
  const base = await crypto.subtle.importKey("raw",shared,"HKDF",false,["deriveKey","deriveBits"]);
  const salt = await crypto.subtle.digest("SHA-256",utf8.encode(computer.nonce + phone.nonce));
  const params = purpose => ({
    name:"HKDF",hash:"SHA-256",salt,
    info:utf8.encode(JSON.stringify(["herdr-kit/mobile/2",origin,computer.key,phone.key,code,purpose]))
  });
  const direction = (purpose,usage) => crypto.subtle.deriveKey(params(purpose),base,{name:"AES-GCM",length:256},false,[usage]);
  const [send,receive,check] = await Promise.all([
    direction(desktop ? "to phone" : "to computer","encrypt"),
    direction(desktop ? "to computer" : "to phone","decrypt"),
    crypto.subtle.deriveBits(params("compare"),base,32)
  ]);
  let out = 0, incoming = 0;
  return {
    pin:String(new DataView(check).getUint32(0) % 1000000).padStart(6,"0"),
    async seal(data) {
      return encode(new Uint8Array(await crypto.subtle.encrypt(iv(out++),send,utf8.encode(data))));
    },
    async open(data) {
      return read.decode(await crypto.subtle.decrypt(iv(incoming++),receive,decode(data)));
    }
  };
}

// Preserve WebSocket ordering while Web Crypto runs asynchronously. A stalled
// peer cannot queue unbounded work. Do not recover after a failed frame.
export function ordered(fail, limit = 16*1024*1024) {
  let pending = Promise.resolve(), bytes = 0, count = 0, stopped = false;
  function stop() {
    if (!stopped) { stopped = true; fail(); }
  }
  return (data,action) => {
    if (stopped) return;
    if (typeof data !== "string" || (bytes += data.length) > limit || ++count > 1024) return stop();
    pending = pending.then(async () => {
      if (!stopped) await action(data);
      bytes -= data.length;
      count--;
    }).catch(stop);
  };
}
