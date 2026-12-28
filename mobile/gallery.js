import { maxBytes, partBytes } from "./limits.js";
import { zoom } from "./zoom.js";

// The clipboard accepts PNG even when the original is a JPEG. Convert only on a copy request.
function clipboardPng(image,blob) {
  if (blob.type==="image/png") return blob;
  const canvas=document.createElement("canvas");
  canvas.width=image.naturalWidth;
  canvas.height=image.naturalHeight;
  canvas.getContext("2d").drawImage(image,0,0);
  return new Promise((resolve,reject)=>canvas.toBlob(data=>{
    canvas.width=canvas.height=0;
    if (data) resolve(data);
    else reject(Error());
  },"image/png"));
}

// One transfer at a time for previews, with a second lane for the opened original.
export async function pictureBlob(ref,preview,read,valid) {
  const chunks=[];
  let offset=0,size,type;
  do {
    if (!valid()) throw Error();
    const part=await read({item:ref.item,key:ref.key,offset,preview});
    size??=part.size;
    type??=part.type;
    if (!Number.isSafeInteger(size) || size<1 || size>maxBytes || part.size!==size ||
        type!==part.type || !/^image\/(png|jpeg|webp|gif|avif)$/.test(type)) throw Error();
    const bytes=Uint8Array.from(atob(part.data),c=>c.charCodeAt(0));
    if (bytes.length!==Math.min(size-offset,partBytes)) throw Error();
    chunks.push(bytes);
    offset+=bytes.length;
  } while (offset<size);
  if (!valid()) throw Error();
  return new Blob(chunks,{type});
}

export function gallery({read,more,labels}) {
  const $=s=>document.querySelector(s), grid=$("#gallery .grid"), panel=$("#gallery");
  const viewer=$("#photo"), stage=$("#photo .stage"), save=$("#photo a");
  const control=name=>viewer.querySelector('[data-icon="'+name+'"]');
  const prev=control("back"), next=control("next"), plus=control("plus"), minus=control("minus");
  const fit=$("#fit"), copy=control("copy"), share=control("share"), notice=$("#photo output");
  const refs=new Map(), visible=new Set(), cache=new Map();
  let selected, version=0, loading=false, bytes=0, original, sequence=0;
  $("#photos").ariaLabel=labels.title;
  $("#gallery-title").textContent=labels.title;
  for (const dialog of [panel,viewer]) {
    const close=dialog.querySelector(".heading button");
    close.ariaLabel=labels.close;
    close.onclick=()=>dialog.close();
  }
  prev.ariaLabel=labels.previous;
  next.ariaLabel=labels.next;
  for (const [node,label] of [[save,labels.save],[plus,labels.larger],[minus,labels.smaller],
    [fit,labels.fit],[copy,labels.copy],[share,labels.share]]) node.title=node.ariaLabel=label;
  const lens=zoom(stage,{
    step:dir=>(dir<0?prev:next).click(),
    change(scale,ready) {
      fit.textContent=Math.round(100*scale)+"%";
      plus.disabled=!ready || scale>=6;
      minus.disabled=fit.disabled=!ready || scale<=1;
    }
  });
  plus.onclick=()=>lens.by(1.5);
  minus.onclick=()=>lens.by(1/1.5);
  fit.onclick=lens.reset;
  let timer;
  function feedback(label) {
    notice.textContent=label;
    notice.hidden=false;
    clearTimeout(timer);
    timer=setTimeout(()=>notice.hidden=true,2200);
  }
  function actions(image,blob,name,valid) {
    save.download=name;
    save.href=original;
    save.hidden=false;
    const files=[new File([blob],name,{type:blob.type})];
    if (navigator.share && navigator.canShare?.({files})) {
      share.hidden=false;
      share.onclick=async()=>{
        try { await navigator.share({files}); }
        catch (e) { if (valid() && e.name!=="AbortError") feedback(labels.shareFailed); }
      };
    }
    if (navigator.clipboard?.write && window.ClipboardItem &&
        (blob.type==="image/png" || image.naturalWidth*image.naturalHeight<=16777216)) {
      copy.hidden=false;
      copy.onclick=async()=>{
        try {
          await navigator.clipboard.write([new ClipboardItem({"image/png":clipboardPng(image,blob)})]);
          if (valid()) feedback(labels.copied);
        } catch { if (valid()) feedback(labels.copyFailed); }
      };
    }
  }

  function paint(node,url) {
    if (node.dataset.loaded) return;
    if (!url) {
      node.textContent=labels.missing;
      node.dataset.loaded="error";
      return;
    }
    const image=new Image();
    image.alt=node.ariaLabel;
    image.onerror=()=>paintError(node);
    image.src=url;
    node.dataset.loaded="yes";
    node.replaceChildren(image);
  }
  function paintError(node) {
    delete node.dataset.loaded;
    paint(node,null);
  }
  async function pump() {
    if (loading) return;
    const node=[...visible].find(x=>x.isConnected && !x.dataset.loaded && (!panel.open || grid.contains(x)));
    if (!node) return;
    const key=node.dataset.key, ref=refs.get(key), stamp=version;
    if (!ref) return;
    loading=true;
    const valid=()=>stamp===version && refs.has(key);
    try {
      if (!cache.has(key)) {
        const blob=await pictureBlob(ref,true,read,valid);
        cache.set(key,{url:URL.createObjectURL(blob),size:blob.size});
        bytes+=blob.size;
        for (const [k,v] of cache) {
          if (bytes<=32*1024*1024 || k===key) break;
          if ([...visible].some(x=>x.dataset.key===k)) continue;
          bytes-=v.size;
          URL.revokeObjectURL(v.url);
          cache.delete(k);
        }
      }
      for (const x of visible) if (x.dataset.key===key) paint(x,cache.get(key).url);
    } catch {
      if (valid()) for (const x of visible) if (x.dataset.key===key) paintError(x);
    } finally {
      if (stamp===version) { loading=false; pump(); }
    }
  }
  const observer=new IntersectionObserver(entries=>{
    for (const {target,isIntersecting} of entries) {
      if (isIntersecting && target.isConnected) visible.add(target);
      else {
        visible.delete(target);
        target.replaceChildren();
        delete target.dataset.loaded;
      }
    }
    pump();
  },{rootMargin:"200px"});

  function tile(p,label) {
    const b=document.createElement("button");
    b.className="snapshot";
    b.ariaLabel=label || p.name;
    b.dataset.key=p.key;
    b.onclick=()=>show(p.key);
    if (cache.has(p.key)) paint(b,cache.get(p.key).url);
    observer.observe(b);
    return b;
  }
  function detach(root) {
    for (const b of root.querySelectorAll(".snapshot")) {
      observer.unobserve(b);
      visible.delete(b);
    }
  }
  function mount(item,node) {
    const pics=item.mobilePictures || [];
    if (!pics.length) return;
    const inline=new Set();
    for (const a of node.querySelectorAll("[data-local]")) {
      a.onclick=e=>{e.preventDefault(); show(a.dataset.local);};
    }
    for (const slot of node.querySelectorAll("[data-picture]")) {
      const p=refs.get(slot.dataset.picture);
      if (p) {
        inline.add(p.key);
        const b=tile(p,slot.textContent);
        (slot.closest("a") || slot).replaceWith(b);
      }
    }
    for (const p of pics) if (!inline.has(p.key)) node.append(tile(p));
  }

  // Follow the order on the surface that opened the picture.
  const order=()=>panel.open?[...refs.keys()].reverse():[...refs.keys()];
  function draw() {
    const keys=order();
    // Older pictures append at the end. Keep the existing tiles, including
    // the one under the reader's finger, mounted and observed.
    const n=grid.children.length;
    if (n && n<=keys.length && [...grid.children].every((tile,i)=>tile.dataset.key===keys[i])) {
      if (n<keys.length) grid.append(...keys.slice(n).map(k=>tile(refs.get(k))));
      return;
    }
    detach(grid);
    grid.replaceChildren(...keys.map(k=>tile(refs.get(k))));
    if (!keys.length) grid.textContent=labels.empty;
  }
  $("#photos").onclick=()=>{
    panel.showModal();
    draw();
    if (more() && !refs.size) grid.textContent=labels.loading;
  };
  // Page while browsing the grid too. A short grid may have older images
  // before the messages already on screen.
  function fill() {
    if (panel.open && grid.scrollHeight-grid.scrollTop-grid.clientHeight<400 && more() && !refs.size) grid.textContent=labels.loading;
  }
  grid.onscroll=fill;
  panel.onclose=()=>{detach(grid);grid.replaceChildren();pump();};

  function release() {
    sequence++;
    selected=null;
    if (original) URL.revokeObjectURL(original);
    original=null;
    save.removeAttribute("href");
    copy.onclick=share.onclick=null;
    save.hidden=copy.hidden=share.hidden=notice.hidden=true;
    lens.setImage(null);
    stage.replaceChildren();
  }
  function navigate() {
    const keys=order(), index=keys.indexOf(selected);
    $("#position").textContent=(index+1)+" / "+keys.length;
    prev.disabled=!index;
    next.disabled=index===keys.length-1;
    prev.onclick=()=>show(keys[index-1]);
    next.onclick=()=>show(keys[index+1]);
  }
  async function show(key) {
    const p=refs.get(key);
    if (!p) return;
    release();
    selected=key;
    const task=sequence;
    $("#photo-title").textContent=p.name;
    navigate();
    if (!viewer.open) viewer.showModal();
    const image=new Image();
    image.alt=p.name;
    const thumb=cache.get(key)?.url;
    if (thumb) {
      image.src=thumb;
      stage.append(image);
      lens.setImage(image);
      image.onload=()=>{ if (sequence===task) lens.measure(); };
    }
    else stage.textContent=labels.loading;
    const valid=()=>sequence===task && viewer.open && refs.has(key);
    try {
      const blob=await pictureBlob(p,false,read,valid);
      if (!valid()) return;
      original=URL.createObjectURL(blob);
      image.src=original;
      await image.decode();
      if (!valid()) return;
      stage.replaceChildren(image);
      if (thumb) lens.measure();
      else lens.setImage(image);
      actions(image,blob,p.name,valid);
    } catch {
      if (valid()) {
        lens.setImage(null);
        const retry=document.createElement("button");
        retry.textContent=labels.missing+" · "+labels.retry;
        retry.onclick=()=>show(key);
        stage.replaceChildren(retry);
      }
    }
  }
  viewer.onclose=release;
  viewer.onkeydown=e=>{
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key==="ArrowLeft") prev.click();
    if (e.key==="ArrowRight") next.click();
    if (e.key==="+" || e.key==="=") plus.click();
    if (e.key==="-") minus.click();
    if (e.key==="0") fit.click();
  };
  function update(items) {
    refs.clear();
    for (const i of items) for (const p of i.mobilePictures || []) {
      refs.delete(p.key);
      refs.set(p.key,{...p,item:i.id});
    }
    if (selected && !refs.has(selected)) viewer.close();
    else if (selected) navigate();
    if (panel.open) { draw(); requestAnimationFrame(fill); }
  }
  function clear() {
    version++;
    viewer.close();
    panel.close();
    release();
    observer.disconnect();
    visible.clear();
    refs.clear();
    for (const v of cache.values()) URL.revokeObjectURL(v.url);
    cache.clear();
    bytes=0;
    loading=false;
  }
  return {mount,detach,update,clear};
}
