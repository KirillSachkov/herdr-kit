// All offsets are CSS pixels from the middle of the stage. Scale 1 fits the entire picture.
const limit=(n,min,max)=>Math.max(min,Math.min(max,n));
const center={x:0,y:0};
const fit={...center,scale:1};
const distance=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y);
const middle=(a,b)=>({x:(a.x+b.x)/2,y:(a.y+b.y)/2});

export function transform(view,scale,from,to,box) {
  scale=limit(scale,1,6);
  const ratio=scale/view.scale;
  const factor=Math.min(box.width/box.imageWidth,box.height/box.imageHeight);
  function offset(axis,extent,image) {
    const edge=Math.max(0,(image*factor*scale-extent)/2);
    return edge ? limit(to[axis]-(from[axis]-view[axis])*ratio,-edge,edge) : 0;
  }
  return {scale,x:offset("x",box.width,box.imageWidth),y:offset("y",box.height,box.imageHeight)};
}

export function zoom(stage,{change,step}) {
  const points=new Map();
  let view=fit, start, tap, image, box, multi=false;
  function paint(next,slide=0) {
    view=next;
    if (image) image.style.transform="translate3d("+(view.x+slide)+"px,"+view.y+"px,0) scale("+view.scale+")";
    stage.classList.toggle("enlarged",view.scale>1);
    change(view.scale,!!box);
  }
  function measure() {
    const {clientWidth:width,clientHeight:height}=stage;
    box=image?.naturalWidth && width && height ?
      {width,height,imageWidth:image.naturalWidth,imageHeight:image.naturalHeight} : null;
    paint(box?transform(view,view.scale,center,center,box):fit);
  }
  function setImage(next) {
    image=next;
    points.clear();
    tap=start=null;
    view=fit;
    measure();
  }
  new ResizeObserver(measure).observe(stage);
  function scaleTo(value,point=center) {
    if (box) paint(transform(view,value,point,point,box));
  }
  function point(e) {
    const rect=stage.getBoundingClientRect();
    return {x:e.clientX-rect.left-rect.width/2,y:e.clientY-rect.top-rect.height/2};
  }
  function begin() {
    const [a,b]=points.values();
    start=a && {view,point:b?middle(a,b):a,span:b?Math.max(1,distance(a,b)):0,moved:false};
  }
  stage.onpointerdown=e=>{
    if (e.button!==0 || e.target.closest("button") || points.size>=2) return;
    if (!points.size) multi=false;
    else { multi=true; tap=null; }
    points.set(e.pointerId,point(e));
    stage.setPointerCapture(e.pointerId);
    begin();
  };
  stage.onpointermove=e=>{
    if (!points.has(e.pointerId)) return;
    const here=point(e);
    points.set(e.pointerId,here);
    const [a,b]=points.values();
    if (distance(start.point,here)>8) start.moved=true;
    if (b && box) {
      paint(transform(start.view,start.view.scale*distance(a,b)/start.span,start.point,middle(a,b),box));
    } else if (start.view.scale>1 && box) {
      paint(transform(start.view,start.view.scale,start.point,a,box));
    } else if (!multi && Math.abs(a.x-start.point.x)>Math.abs(a.y-start.point.y)) {
      paint(view,(a.x-start.point.x)*0.55);
    }
  };
  function end(e) {
    if (!points.delete(e.pointerId)) return;
    if (points.size) return begin();
    const here=point(e), dx=here.x-start.point.x, dy=here.y-start.point.y;
    paint(view);
    if (multi || e.type!=="pointerup") { tap=null; return; }
    if (view.scale===1 && Math.abs(dx)>=56 && Math.abs(dx)>Math.abs(dy)*1.5) {
      tap=null;
      step(dx<0?1:-1);
    } else if (!start.moved && distance(here,start.point)<10) {
      if (tap && e.timeStamp-tap.time<300 && distance(tap,here)<28) {
        scaleTo(view.scale>1?1:2.5,here);
        tap=null;
      } else tap={...here,time:e.timeStamp};
    } else tap=null;
  }
  stage.onpointerup=stage.onpointercancel=stage.onlostpointercapture=end;
  stage.onwheel=e=>{
    if (!box || e.ctrlKey || e.metaKey) return;
    e.preventDefault();
    scaleTo(view.scale*Math.exp(-limit(e.deltaY,-150,150)/400),point(e));
  };
  return {setImage,measure,reset:()=>scaleTo(1),by:factor=>scaleTo(view.scale*factor)};
}
