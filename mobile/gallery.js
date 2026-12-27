import { maxBytes, partBytes } from "./limits.js";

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
  const prev=$("#photo .bar button:first-child"), next=$("#photo .bar button:nth-child(3)");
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
  save.textContent=labels.save;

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

  const order=()=>[...refs.keys()].reverse();
  function draw() {
    const keys=order();
    if (keys.length && keys.length===grid.children.length && keys.every((key,i)=>grid.children[i].dataset.key===key)) return;
    detach(grid);
    grid.replaceChildren(...keys.map(k=>tile(refs.get(k))));
    if (!keys.length) grid.textContent=labels.empty;
  }
  $("#photos").onclick=()=>{
    panel.showModal();
    draw();
    if (more() && !refs.size) grid.textContent=labels.loading;
  };
  panel.onclose=()=>{detach(grid);grid.replaceChildren();pump();};

  function release() {
    sequence++;
    selected=null;
    if (original) URL.revokeObjectURL(original);
    original=null;
    save.removeAttribute("href");
    save.hidden=true;
    stage.replaceChildren();
  }
  async function show(key) {
    const p=refs.get(key);
    if (!p) return;
    release();
    selected=key;
    const task=sequence, keys=order(), index=keys.indexOf(key);
    $("#photo-title").textContent=p.name;
    $("#photo .bar span").textContent=(index+1)+" / "+keys.length;
    prev.disabled=!index;
    next.disabled=index===keys.length-1;
    prev.onclick=()=>show(keys[index-1]);
    next.onclick=()=>show(keys[index+1]);
    if (!viewer.open) viewer.showModal();
    const image=new Image();
    image.alt=p.name;
    const thumb=cache.get(key)?.url;
    if (thumb) { image.src=thumb; stage.append(image); }
    else stage.textContent=labels.loading;
    const valid=()=>sequence===task && viewer.open && refs.has(key);
    try {
      const blob=await pictureBlob(p,false,read,valid);
      original=URL.createObjectURL(blob);
      image.src=original;
      await image.decode();
      if (!valid()) return;
      stage.replaceChildren(image);
      save.download=p.name;
      save.href=original;
      save.hidden=false;
    } catch {
      if (valid()) {
        const retry=document.createElement("button");
        retry.textContent=labels.missing+" · "+labels.retry;
        retry.onclick=()=>show(key);
        stage.replaceChildren(retry);
      }
    }
  }
  viewer.onclose=release;
  viewer.onkeydown=e=>{
    if (e.key==="ArrowLeft") prev.click();
    if (e.key==="ArrowRight") next.click();
  };
  let start;
  stage.ontouchstart=e=>{start=e.touches.length===1 ? e.touches[0] : null;};
  stage.ontouchend=e=>{
    const end=e.changedTouches[0];
    if (!start || window.visualViewport?.scale>1) return;
    const dx=end.clientX-start.clientX;
    if (Math.abs(dx)>50 && Math.abs(dx)>Math.abs(end.clientY-start.clientY)*2) (dx>0?prev:next).click();
    start=null;
  };
  function update(items) {
    detach($("article"));
    refs.clear();
    for (const i of items) for (const p of i.mobilePictures || []) {
      refs.delete(p.key);
      refs.set(p.key,{...p,item:i.id});
    }
    if (selected && !refs.has(selected)) viewer.close();
    if (panel.open) draw();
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
  return {mount,update,clear};
}
