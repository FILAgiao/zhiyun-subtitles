(function(root){
'use strict';

const minZoom=100, maxZoom=300, zoomStep=10;
const clamp=(value,min,max)=>Math.max(min,Math.min(max,value));
const fit=()=>({zoom:minZoom,x:0,y:0});

function mount({viewport,image,controls,getValue,setValue}){
  const doc=viewport.ownerDocument,win=doc.defaultView,shadow=viewport.getRootNode();
  controls.classList.add('zy-ppt-view-controls');
  controls.setAttribute('role','group');
  controls.setAttribute('aria-label','PPT 显示');
  controls.innerHTML='<button type="button" data-action="less" aria-label="缩小 PPT">−</button><input type="range" min="100" max="300" step="10" value="100" aria-label="PPT 缩放"><button type="button" data-action="more" aria-label="放大 PPT">+</button><span class="zy-ppt-scale">100%</span><button type="button" data-action="reset">适应整页</button><label><input type="checkbox" title="在本课其他 PPT 页沿用缩放和位置">本课沿用</label>';
  if(!shadow.querySelector('style[data-zy-ppt-view]')){
    const style=doc.createElement('style');
    style.dataset.zyPptView='';
    style.textContent=`
      .zy-ppt-view-controls{display:flex;flex-wrap:wrap;align-items:center;gap:4px;font-size:12px;line-height:1.4}
      .zy-ppt-view-controls input[type=range]{width:72px;min-width:0;margin:0;accent-color:#447cb8}
      .zy-ppt-view-controls .zy-ppt-scale{white-space:nowrap;font-variant-numeric:tabular-nums;min-width:4ch}
      .zy-ppt-view-controls label{display:inline-flex;align-items:center;gap:3px;margin:0;white-space:nowrap;font:inherit}
      .zy-ppt-view-controls label input{margin:0}
      .zy-ppt-view-controls button:disabled{opacity:.5}
      .zy-ppt-viewport[data-ppt-zoomed]{touch-action:none}
    `;
    shadow.append(style);
  }
  const range=controls.querySelector('input[type=range]'), remember=controls.querySelector('input[type=checkbox]');
  const less=controls.querySelector('[data-action=less]'), more=controls.querySelector('[data-action=more]');
  const reset=controls.querySelector('[data-action=reset]'), scale=controls.querySelector('.zy-ppt-scale');
  viewport.classList.add('zy-ppt-viewport');
  const initialLabel=viewport.getAttribute('aria-label');
  let state=fit(),course='',page='',key='',drag=null,shown={x:0,y:0,width:0,height:0};

  let lastAspect=0;
  function geometry(ratio){
    const width=image.clientWidth,height=image.clientHeight;
    const fitWidth=Math.min(width,height*ratio),fitHeight=fitWidth/ratio;
    const zoom=state.zoom/minZoom;
    return {width:fitWidth,height:fitHeight,
      maxX:Math.abs(fitWidth*zoom-width)/2,maxY:Math.abs(fitHeight*zoom-height)/2};
  }
  function render(){
    const ready=!!page&&image.naturalWidth>0&&image.naturalHeight>0;
    if(ready)lastAspect=image.naturalWidth/image.naturalHeight;
    const zoomed=!!page&&state.zoom>minZoom;
    const canPan=ready&&zoomed;
    viewport.toggleAttribute('data-ppt-zoomed',canPan);
    if(canPan)viewport.setAttribute('aria-label','PPT 画布，拖动调整查看位置，双击适应整页');
    else if(initialLabel)viewport.setAttribute('aria-label',initialLabel);
    else viewport.removeAttribute('aria-label');
    // The scale is known before the next image loads. Only pan bounds need its aspect ratio.
    let transform=zoomed?'scale('+state.zoom/minZoom+')':'';
    if(zoomed&&lastAspect){
      const {width,height,maxX,maxY}=geometry(lastAspect);
      const x=clamp(state.x*width,-maxX,maxX),y=clamp(state.y*height,-maxY,maxY);
      shown={x,y,width,height,maxX,maxY};
      transform='translate('+x+'px, '+y+'px) '+transform;
    }
    image.style.transform=transform;
    range.value=state.zoom;
    range.setAttribute('aria-valuetext',state.zoom+'%');
    scale.textContent=state.zoom+'%';
    range.disabled=!ready;
    remember.disabled=!key;
    less.disabled=reset.disabled=!canPan;
    more.disabled=!ready||state.zoom===maxZoom;
  }
  function save(){
    if(key&&remember.checked)setValue?.(key,state);
  }
  function setPage(lesson,next){
    if(course===lesson&&page===next)return;
    if(drag){
      const id=drag.id;
      drag=null;
      viewport.removeAttribute('data-ppt-panning');
      if(viewport.hasPointerCapture(id))viewport.releasePointerCapture(id);
    }
    const fallback=win.location.pathname+win.location.search+win.location.hash;
    if(course!==lesson)lastAspect=0;
    course=lesson;
    page=next;
    key=lesson?'ppt-viewport-v1:'+(lesson.startsWith('[null,null,')?fallback:lesson):'';
    const saved=key?getValue?.(key,null):null;
    remember.checked=Number.isFinite(saved?.zoom);
    state=remember.checked?{
      zoom:clamp(Math.round(saved.zoom/zoomStep)*zoomStep,minZoom,maxZoom),
      x:clamp(Number(saved.x)||0,-2,2),y:clamp(Number(saved.y)||0,-2,2),
    }:fit();
    render();
  }
  function resize(zoom){
    state=zoom===minZoom?fit():{...state,zoom};
    render();
  }
  function bump(delta){
    resize(clamp(state.zoom+delta,minZoom,maxZoom));
    save();
  }
  function resetView(){
    resize(minZoom);
    save();
  }
  range.addEventListener('input',()=>resize(range.valueAsNumber));
  range.addEventListener('change',save);
  less.onclick=()=>bump(-zoomStep);
  more.onclick=()=>bump(zoomStep);
  reset.onclick=resetView;
  remember.onchange=()=>{
    if(remember.checked)save();
    else if(key)setValue?.(key,null);
  };
  viewport.addEventListener('dblclick',event=>{
    if(!viewport.hasAttribute('data-ppt-zoomed'))return;
    event.preventDefault();
    event.stopPropagation();
    resetView();
  });
  viewport.addEventListener('pointerdown',event=>{
    if(event.button!==0||!event.isPrimary||!viewport.hasAttribute('data-ppt-zoomed'))return;
    event.preventDefault();
    event.stopImmediatePropagation();
    drag={...shown,id:event.pointerId,startX:event.clientX,startY:event.clientY};
    viewport.setPointerCapture(event.pointerId);
    viewport.setAttribute('data-ppt-panning','');
  },true);
  viewport.addEventListener('pointermove',event=>{
    if(!drag||drag.id!==event.pointerId||!drag.width||!drag.height)return;
    const x=clamp(drag.x+event.clientX-drag.startX,-drag.maxX,drag.maxX);
    const y=clamp(drag.y+event.clientY-drag.startY,-drag.maxY,drag.maxY);
    state={...state,x:x/drag.width,y:y/drag.height};
    render();
  });
  for(const event of ['pointerup','pointercancel','lostpointercapture']){
    viewport.addEventListener(event,e=>{
      if(drag?.id!==e.pointerId)return;
      drag=null;
      viewport.removeAttribute('data-ppt-panning');
      save();
    });
  }
  image.addEventListener('load',render);
  image.addEventListener('error',render);
  new win.ResizeObserver(render).observe(viewport);
  render();
  return {setPage,leave:()=>setPage('','')};
}

root.ZYPptViewport={mount};
})(typeof globalThis!=='undefined'?globalThis:this);
