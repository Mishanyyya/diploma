const catalog=[
  {id:"threads",name:"Переписки",description:"Отдельный режим входящих с группировкой по цепочкам и быстрым ответом.",icon:"threads",default:true},
  {id:"images",name:"Кэш изображений",description:"Хранит встроенные картинки и вложенные изображения на устройстве. Внешние ссылки остаются заблокированы до разрешения.",icon:"clip",default:true},
  {id:"reading",name:"Время чтения",description:"Показывает примерное время чтения над письмом из расчёта 200 слов в минуту.",icon:"clock",default:false},
  {id:"reminders",name:"Напоминания календаря",description:"Напоминает о запланированных событиях, пока xMail открыт.",icon:"calendar",default:true}
];

export function extensions(preferences,onChange){
  function enabled(id){
    return preferences.modules?.[id] ?? catalog.find(entry=>entry.id===id)?.default;
  }
  function toggle(id,value){
    preferences.modules??={};
    preferences.modules[id]=value;
    return onChange(id,value);
  }
  function render(content,{node,glyph}){
    const search=node("input","palette-input");
    search.type="search";
    search.placeholder="Поиск встроенных расширений";
    search.setAttribute("aria-label",search.placeholder);
    const list=node("div","module-list");
    function refresh(){
      list.replaceChildren();
      for(const entry of catalog){
        if(!(entry.name+" "+entry.description).toLowerCase().includes(search.value.trim().toLowerCase())) continue;
        const row=node("label","module-row");
        const caption=node("span");
        caption.append(node("strong","",entry.name),node("small","",entry.description));
        const control=node("input");
        control.type="checkbox";
        control.checked=enabled(entry.id);
        control.setAttribute("aria-label",entry.name);
        control.onchange=()=>toggle(entry.id,control.checked);
        row.append(glyph(entry.icon),caption,control);
        list.append(row);
      }
      if(!list.childElementCount) list.append(node("p","dialog-note","Расширений не найдено."));
    }
    search.oninput=refresh;
    refresh();
    content.append(search,list);
  }
  return {enabled,toggle,render};
}
