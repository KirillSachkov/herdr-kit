import { pairingCode } from "./pair.js";

// Accept only the invitation printed by this relay's desktop. Never navigate
// to a scanned URL or fall back to treating the contents as a legacy key.
export function invitation(text,origin) {
  const prefix=origin+"/#pair=";
  return text.startsWith(prefix) ? pairingCode(text.slice(prefix.length)) : null;
}

export async function camera(video,signal,read) {
  const stream=await navigator.mediaDevices.getUserMedia({
    video:{facingMode:{ideal:"environment"}},audio:false
  });
  function stop() {
    for (const track of stream.getTracks()) track.stop();
    if (video.srcObject===stream) video.srcObject=null;
  }
  // The permission prompt may outlive this dialog.
  if (signal.aborted) return stop();
  signal.addEventListener("abort",stop,{once:true});
  try {
    video.srcObject=stream;
    await Promise.all([video.play(),import("./jsqr.js")]);
    if (signal.aborted) return;
    const canvas=document.createElement("canvas");
    const ctx=canvas.getContext("2d",{willReadFrequently:true});
    while (!signal.aborted) {
      if (!stream.active) throw Error("Camera stopped");
      const w=video.videoWidth,h=video.videoHeight,side=Math.min(w,h);
      if (side && video.readyState>=2) {
        // Match the visible square in the preview, including after rotation.
        const n=Math.min(560,side);
        if (canvas.width!==n) canvas.width=canvas.height=n;
        ctx.drawImage(video,(w-side)/2,(h-side)/2,side,side,0,0,n,n);
        const qr=globalThis.jsQR(ctx.getImageData(0,0,n,n).data,n,n,{inversionAttempts:"dontInvert"});
        if (qr) read(qr.data);
      }
      if (!signal.aborted) await new Promise(resolve=>setTimeout(resolve,160));
    }
  } catch (error) {
    signal.removeEventListener("abort",stop);
    if (!signal.aborted) stop();
    throw error;
  }
}
