export function createNotices({node,button,modal,dialog,stored,persist,open,settings}) {
  const bell=document.querySelector("#notices");
  const toast=document.querySelector("#notice-toast");
  const key="notices.v1";
  const saved=stored(key,[]);
  let items=Array.isArray(saved) ? saved.slice(0,50) : [];
  let timer;
  const list=node("div","notice-list");
  const clear=button("Очистить",()=>{items=[];toast.hidden=true;update();},"button quiet");
  function update(){
    const unread=items.filter(item=>item.unread).length;
    bell.dataset.count=unread>9 ? "9+" : String(unread);
    bell.title=unread ? "Новых уведомлений: "+unread : "Уведомления";
    bell.setAttribute("aria-label",bell.title);
    try { persist(key,items); } catch { /* Keep the current session usable when storage is full. */ }
    if (!list.isConnected) return;
    clear.disabled=!items.length;
    list.replaceChildren();
    if (!items.length) list.append(node("p","dialog-note","Здесь появятся уведомления о новых письмах, отправке и проблемах с подключением."));
    for (const item of items) {
      const row=button("",()=>{modal.close();open(item);},"notice-row");
      const date=new Date(item.time);
      row.append(node("strong","",item.text),node("time","",date.toLocaleString("ru",{day:"numeric",month:"short",hour:"2-digit",minute:"2-digit"})));
      if (item.address) row.append(node("small","",item.address));
      list.append(row);
    }
  }
  bell.onclick=()=>{
    toast.hidden=true;
    const actions=node("div","controls");
    actions.append(button("Настроить",()=>{modal.close();settings();},"button quiet"),clear,button("Закрыть",()=>modal.close()));
    dialog([node("h2","","Уведомления"),list,actions],true);
    items.forEach(item=>item.unread=false);
    update();
  };
  update();
  return {
    add(kind,text,address="",system=false,date) {
      const visible=modal.open && list.isConnected;
      const item={kind,text,address,date,time:Date.now(),unread:!visible};
      if (kind==="sync") {
        const previous=items.find(entry=>entry.kind===kind && entry.address===address);
        if (previous?.text===text && item.time-previous.time<1800000) return;
      }
      items=[item,...items].slice(0,50);
      update();
      if (visible) return;
      const go=()=>{item.unread=false;update();toast.hidden=true;open(item);};
      if (system && window.Notification?.permission==="granted" && !document.hasFocus()) {
        try {
          const alert=new Notification("xMail — "+(address || "Календарь"),{body:text,tag:address || text});
          alert.onclick=()=>{window.focus();if(items.includes(item)) go();};
          return;
        } catch { /* The in-app alert is still available. */ }
      }
      clearTimeout(timer);
      toast.replaceChildren(node("strong","",text),node("small","",address));
      toast.hidden=false;
      toast.onclick=go;
      timer=setTimeout(()=>{toast.hidden=true;},4500);
    },
    remove(address) {
      items=items.filter(item=>item.address!==address);
      toast.hidden=true;
      update();
    }
  };
}
