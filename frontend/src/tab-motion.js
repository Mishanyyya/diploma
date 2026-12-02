export function installTabMotion(strip,{tabs,reorder,menu}) {
  let drag;
  let suppressClick = false;
  const reduced = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
  const elements = () => [...strip.querySelectorAll(".tab")];
  const layout = tab => { const bounds = strip.getBoundingClientRect(); return {left:bounds.left+tab.offsetLeft-strip.scrollLeft,width:tab.offsetWidth,right:bounds.left+tab.offsetLeft-strip.scrollLeft+tab.offsetWidth}; };
  const positions = () => new Map(elements().map(tab => [tab.dataset.key,tab.getBoundingClientRect()]));
  const animate = before => {
    if (reduced()) return;
    for (const tab of elements()) {
      if (tab.dataset.key === drag?.key) continue;
      const previous = before.get(tab.dataset.key);
      if (!previous) continue;
      const offset = previous.left-tab.getBoundingClientRect().left;
      if (Math.abs(offset)>1) tab.animate([{transform:"translateX("+offset+"px)"},{transform:"translateX(0)"}],{duration:230,easing:"cubic-bezier(.2,.8,.2,1)"});
    }
  };
  strip.addEventListener("pointerdown",event => {
    const tab = event.target.closest(".tab");
    if (event.button !== 0 || !tab || event.target.closest(".tab-close")) return;
    const rect = tab.getBoundingClientRect();
    drag = {key:tab.dataset.key,startX:event.clientX,startY:event.clientY,offset:event.clientX-rect.left,moving:false,pointerId:event.pointerId};
  });
  window.addEventListener("pointermove",event => {
    if (!drag || drag.pointerId !== event.pointerId) return;
    if (!drag.moving && Math.hypot(event.clientX-drag.startX,event.clientY-drag.startY)<6) return;
    if (!drag.moving) strip.setPointerCapture(event.pointerId);
    drag.moving = true;
    suppressClick = true;
    const bounds = strip.getBoundingClientRect();
    if (event.clientX > bounds.right-32) strip.scrollLeft += 12;
    if (event.clientX < bounds.left+32) strip.scrollLeft -= 12;
    const current = elements().find(tab=>tab.dataset.key===drag.key);
    if (!current) return;
    const before = positions();
    const target = elements().find(tab=>{
      if (tab===current) return false;
      const rect = layout(tab);
      return event.clientX >= rect.left && event.clientX <= rect.right;
    });
    if (target) {
      const keys = tabs();
      const from = keys.indexOf(drag.key), to = keys.indexOf(target.dataset.key);
      const rect = layout(target);
      const crossed = from<to ? event.clientX>rect.left+rect.width/2 : event.clientX<rect.left+rect.width/2;
      if (crossed) { reorder(from,to); animate(before); }
    }
    const moved = elements().find(tab=>tab.dataset.key===drag.key);
    if (moved) {
      moved.classList.add("tab-dragging");
      moved.style.transform = "";
      const rect = layout(moved);
      moved.style.transform = "translateX("+(event.clientX-drag.offset-rect.left)+"px)";
    }
  });
  const finish = event => {
    if (!drag) return;
    const current = elements().find(tab=>tab.dataset.key===drag.key);
    if (current) {
      const from = current.style.transform;
      current.style.transform = "";
      current.classList.remove("tab-dragging");
      if (from && !reduced()) current.animate([{transform:from},{transform:"translateX(0)"}],{duration:230,easing:"cubic-bezier(.2,.8,.2,1)"});
    }
    const pointerId = drag.pointerId;
    drag = null;
    if (strip.hasPointerCapture(pointerId)) strip.releasePointerCapture(pointerId);
    setTimeout(()=>suppressClick=false,0);
  };
  window.addEventListener("pointerup",finish);
  window.addEventListener("pointercancel",finish);
  strip.addEventListener("lostpointercapture",finish);
  strip.addEventListener("click",event=>{
    if (suppressClick) {event.preventDefault();event.stopPropagation();}
  },true);
  strip.addEventListener("contextmenu",event=>{
    const tab=event.target.closest(".tab");
    if (!tab) return;
    event.preventDefault();
    menu(tab.dataset.key);
  });
  strip.addEventListener("keydown",event=>{
    const tab=event.target.closest(".tab");
    if (!tab || !event.altKey || !event.shiftKey || !["ArrowLeft","ArrowRight"].includes(event.key)) return;
    event.preventDefault();
    const before=positions(), keys=tabs(), from=keys.indexOf(tab.dataset.key);
    const to=Math.max(0,Math.min(keys.length-1,from+(event.key==="ArrowLeft"?-1:1)));
    reorder(from,to);animate(before);
    elements().find(item=>item.dataset.key===tab.dataset.key)?.querySelector(".tab-name")?.focus();
  });
}
