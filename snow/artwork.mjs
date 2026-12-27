import {writeFileSync} from "node:fs";
import {fileURLToPath} from "node:url";
const home = fileURLToPath(new URL(".", import.meta.url));
let seed = 31337;
const rand = () => (seed = Math.imul(seed,1664525) + 1013904223 >>> 0) / 2**32;
const motifs = [
  'M0 0h2v2h-2z',
  'M0 0h3v3h-3z',
  'M2 0h2v2h2v2H4v2H2V4H0V2h2Z',
  'M4 0h2v4h4v2H6v4H4V6H0V4h4ZM0 0h2v2H0ZM8 0h2v2H8ZM0 8h2v2H0ZM8 8h2v2H8Z',
  'M4 0h2v2h2v2H6v2h2v2H6v2H4V8H2V6h2V4H2V2h2ZM0 4h2v2H0ZM8 4h2v2H8Z'
];
const placed=[];
for(const [layer,count] of [72,33,16].entries()){
  const sprites=[];
  for(let i=0;i<count;i++){
    let x,y;
    do {
      x=Math.floor(rand()*1010)+2;
      y=Math.floor(rand()*588)+1;
    } while(placed.some(([a,b])=>Math.hypot(x-a,y-b)<22));
    placed.push([x,y]);
    const type=layer===0 ? 0 : layer===1 ? (i%4===0 ? 2:1) : (i<6 ? 3+i%2 : i<11 ? 2:1);
    sprites.push('  <path transform="translate('+x+' '+y+')" opacity="'+(.58+.42*rand()).toFixed(2)+'" d="'+motifs[type]+'"/>');
  }
  writeFileSync(home+'backgrounds/snow-'+layer+'.svg','<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="600" viewBox="0 0 1024 600" fill="white">\n'+sprites.join('\n')+'\n</svg>\n');
}
const preview = ['<rect width="320" height="192" rx="10" fill="#10151d"/>','<rect x="73" y="18" width="241" height="168" rx="6" fill="#161c25"/>'];
for (const [x,y] of placed.slice(0,55)) preview.push('<path fill="#b6deff" opacity=".52" transform="translate('+Math.round(76+x*.224)+' '+Math.round(19+y*.25)+')" d="'+motifs[Math.floor(rand()*3)]+'"/>');
preview.push('<path fill="#d5edff" transform="translate(171 63) scale(4)" d="'+motifs[3]+'"/>','<rect x="96" y="153" width="196" height="24" rx="6" fill="#263446"/>','<rect x="6" y="31" width="60" height="20" rx="5" fill="#2c3c50"/>');
for(const y of [7,39,63,84,105]) preview.push('<rect x="12" y="'+y+'" width="'+(y%2?38:46)+'" height="4" rx="2" fill="#a1b3c8"/>');
writeFileSync(home+'layouts/snow.svg','<svg xmlns="http://www.w3.org/2000/svg" width="320" height="192" viewBox="0 0 320 192">\n'+preview.join('\n')+'\n</svg>\n');
