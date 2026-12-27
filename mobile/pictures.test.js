import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, realpath, rm, symlink, truncate, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pictures } from "./pictures.js";
import { pictureBlob } from "./gallery.js";
import { maxBytes, partBytes } from "./limits.js";

const png=await readFile(new URL("./192.png",import.meta.url));
async function folder(t) {
  const root=await realpath(await mkdtemp(join(tmpdir(),"kit-pictures-")));
  t.after(()=>rm(root,{recursive:true,force:true}));
  await mkdir(join(root,"shop"));
  return join(root,"shop");
}

test("paging preserves handles for the live tail and adds only pictures from that page",async t=>{
  const cwd=await folder(t), path=join(cwd,"shop.png");
  await writeFile(path,png);
  const live={id:"now",kind:"user",files:[{image:true,path}]};
  const old={id:"then",kind:"text",text:"![shop](shop.png)"};
  const store=pictures();
  store.collect("one",cwd,{snapshot:{items:[live]}});
  store.collect("one",cwd,{before:"now",items:[old]});
  for (const item of [live,old]) {
    const part=await store.part({chat:"one",item:item.id,key:item.mobilePictures[0].key,offset:0});
    assert.equal(part.size,png.length);
  }
});

test("renewing a live tail preserves a read prefix and revokes removed pictures",async t=>{
  const cwd=await folder(t), path=join(cwd,"shop.png");
  await writeFile(path,png);
  const image=id=>({id,kind:"user",files:[{image:true,path}]});
  const store=pictures(), prefix=image("before"), last=image("last"), joinAt={id:"anchor",text:"Shop"};
  const bytes=i=>store.part({chat:"a",item:i.id,key:i.mobilePictures[0].key,offset:0});
  store.collect("a",cwd,{snapshot:{items:[joinAt,last],older:1}});
  store.collect("a",cwd,{before:"anchor",items:[prefix]});
  store.collect("a",cwd,{snapshot:{items:[joinAt],older:1}});
  assert.equal((await bytes(prefix)).size,png.length);
  await assert.rejects(bytes(last));
  store.collect("a",cwd,{snapshot:{items:[{id:"new"}],older:1}});
  await assert.rejects(bytes(prefix));
});

test("only pictures in received items can be read, until the chat closes",async t=>{
  const cwd=await folder(t), path=join(cwd,"front page.png");
  await writeFile(path,png);
  const items=[
    {id:"u",kind:"user",files:[{image:true,path}],text:"[file](other.png)"},
    {id:"t",tool:{pics:[path]}},
    {id:"a",kind:"text",text:"![shop](<front page.png>) [shop](front%20page.png) ![web](https://shop.example/shop.png)"}
  ];
  const store=pictures();
  store.collect("one",cwd,{snapshot:{items}});
  const key=items[0].mobilePictures[0].key;
  for (const i of items) {
    assert.equal(i.mobilePictures.length,1);
    assert.equal(i.mobilePictures[0].key,key);
  }
  const input={item:"u",chat:"one",key,offset:0};
  const bytes=await store.part(input);
  assert.equal(bytes.type,"image/png");
  assert.deepEqual(Buffer.from(bytes.data,"base64"),png);
  for (const bad of [{item:"unknown"},{chat:"two"},{key:path},{offset:1},{offset:-1}])
    await assert.rejects(store.part({...input,...bad}));
  await assert.rejects(pictures().part(input));
  store.collect("one",cwd,{item:{id:"u",kind:"user"}});
  await assert.rejects(store.part(input));
  store.drop("one");
  await assert.rejects(store.part({...input,item:"t"}));
});

test("paths in code, traversal, missing files and user text do not create handles",async t=>{
  const cwd=await folder(t);
  await writeFile(join(cwd,"shop.png"),png);
  await writeFile(join(cwd,"..","shop.png"),png);
  const items=[
    {id:"a",kind:"text",text:"[x](../shop.png) [x](%2e%2e/shop.png) [x](lost.png) `[x](shop.png)`\n~~~\n[x](shop.png)\n~~~"},
    {id:"b",kind:"user",text:"[shop](shop.png)"}
  ];
  assert.equal(pictures().collect("one",cwd,{snapshot:{items}}),false);
});

test("reject non-images, oversized originals and symlinks out of the project",async t=>{
  const cwd=await folder(t), path=join(cwd,"shop.jpg");
  await writeFile(path,"text");
  const item={id:"t",tool:{pics:[path]}}, store=pictures();
  store.collect("one",cwd,{item});
  const input={item:"t",chat:"one",key:item.mobilePictures[0].key,offset:0};
  await assert.rejects(store.part(input));
  await writeFile(path,png);
  await truncate(path,maxBytes+1);
  await assert.rejects(store.part(input));
  if (process.platform!=="win32") {
    await rm(path);
    await writeFile(join(cwd,"..","shop.jpg"),png);
    await symlink("../shop.jpg",path);
    await assert.rejects(store.part(input));
  }
});

test("a full original arrives in parts and a torn transfer never becomes an image",async t=>{
  const cwd=await folder(t), path=join(cwd,"page.png");
  const source=Buffer.concat([png,Buffer.alloc(partBytes)]);
  await writeFile(path,source);
  const item={id:"s",tool:{pics:[path]}}, store=pictures();
  store.collect("one",cwd,{item});
  const ref={item:item.id,key:item.mobilePictures[0].key};
  const read=input=>store.part({chat:"one",...input});
  const blob=await pictureBlob(ref,false,read,()=>true);
  assert.deepEqual(Buffer.from(await blob.arrayBuffer()),source);
  await assert.rejects(pictureBlob(ref,false,async q=>({...await read(q),size:source.length+1}),()=>true));
  await assert.rejects(pictureBlob(ref,false,read,()=>false));
});
