import { deviceKeys, hostRoute, nonce, ordered, pairingRoute, publicText, sessionKeys } from "./secure.js";

// The Web Crypto private key is never exported. Only the public computer id and
// the local record name go in the list of computers.
function keys(id, value) {
  return new Promise((resolve,reject) => {
    const open = indexedDB.open("herdr-kit-phones",1);
    open.onupgradeneeded = () => open.result.createObjectStore("keys");
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      const tx = db.transaction("keys",value === undefined ? "readonly" : "readwrite");
      const store = tx.objectStore("keys");
      const request = value === undefined ? store.get(id) : value ? store.put(value,id) : store.delete(id);
      tx.oncomplete = () => resolve(request.result);
      tx.onabort = () => reject(tx.error);
      db.close();
    };
  });
}
export const forget = id => keys(id,null);
export function pairingCode(text) {
  const code = text.replace(/[\s-]/g,"").toUpperCase();
  return /^[A-Z2-7]{16}$/.test(code) ? code : null;
}

function deviceName() {
  const ua = navigator.userAgent;
  if (/iPad/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)) return "iPad";
  return ua.match(/iPhone|Android/)?.[0] || "Browser";
}

export class PhoneSocket {
  readyState = 0;
  incoming = ordered(() => this.close(4001));
  outgoing = ordered(() => this.close());
  constructor(url,pc,wait) {
    const ws = this.ws = new WebSocket(url);
    const pairing = !!pc.offer;
    ws.onopen = async () => {
      try {
        this.device = pairing ? await deviceKeys() : await keys(pc.id);
        if (!this.device) return this.close(4003);
        ws.send("v2:" + (pairing ? await pairingRoute(pc.offer) : pc.host));
      } catch { this.close(4008); }
    };
    ws.onmessage = event => this.incoming(event.data, async text => {
      if (this.readyState > 1) return;
      if (!this.keys) {
        if (text.length > 1024 || !this.device) return this.close(4001);
        const computer = JSON.parse(text);
        const host = await hostRoute(computer.key);
        if (!pairing && pc.host !== host) return this.close(4001);
        const phone = {key:await publicText(this.device.publicKey), nonce:nonce()};
        this.keys = await sessionKeys({
          privateKey:this.device.privateKey,computer,phone,origin:location.origin,code:pc.offer
        });
        this.host = host;
        phone.proof = await this.keys.seal(JSON.stringify({name:deviceName()}));
        ws.send(JSON.stringify(phone));
        return;
      }
      const data = await this.keys.open(text);
      if (this.readyState > 1) return;
      if (this.readyState === 1) return this.onmessage?.({data});
      const answer = JSON.parse(data);
      if (pairing && answer.waiting && !this.waiting) {
        // Test durable key storage before the user grants access.
        try { await keys(pc.id,this.device); } catch { return this.close(4008); }
        if (this.readyState > 1) return;
        this.waiting = true;
        wait(this.keys.pin,this.host);
        return;
      }
      if (!answer.ready || (pairing && !this.waiting)) return this.close(4001);
      pc.host = this.host;
      delete pc.offer;
      this.readyState = 1;
      this.onopen?.();
    });
    ws.onclose = e => {
      this.readyState = 3;
      this.onclose?.({code:this.reason || e.code});
    };
  }
  send(data) {
    this.outgoing(data, async text => {
      if (this.readyState === 1) this.ws.send(await this.keys.seal(text));
    });
  }
  close(code = 4010) {
    if (this.readyState > 1) return;
    this.readyState = 2;
    this.reason = code;
    this.ws.close();
  }
}
