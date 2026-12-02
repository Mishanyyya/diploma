const key = "multipost.calendar.v1";
const dayKey = date => [date.getFullYear(),String(date.getMonth()+1).padStart(2,"0"),String(date.getDate()).padStart(2,"0")].join("-");
let month = new Date();
let selected = dayKey(month);
let rangeStart = new Date(month.getFullYear(),month.getMonth()-2,1);
let monthCount = 7;

function load() {
  const events = JSON.parse(localStorage.getItem(key) || "[]");
  if (!Array.isArray(events)) throw Error("Не удалось прочитать календарь.");
  return events;
}
const escape = text => String(text).replace(/\\/g,"\\\\").replace(/\r?\n/g,"\\n").replace(/,/g,"\\,").replace(/;/g,"\\;");
const stamp = date => new Date(date).toISOString().replace(/[-:]/g,"").replace(/\.\d{3}Z$/,"Z");

function fold(line) {
  const rows = [];
  let row = "";
  for (const character of line) {
    if (new TextEncoder().encode(row + character).length > 74) {
      rows.push(row);
      row = " ";
    }
    row += character;
  }
  rows.push(row);
  return rows.join("\r\n");
}

export function calendarView(host,hooks,scrollPosition = null) {
  const {node,button,field,dialog,modal,download,status} = hooks;
  const article = node("article","calendar");
  let events;
  try { events = load(); }
  catch (error) { host.replaceChildren(node("p","empty",error.message)); return; }
  const render = () => calendarView(host,hooks,host.querySelector(".calendar-scroll")?.scrollTop ?? null);
  const jump = date => {
    month = date;
    rangeStart = new Date(date.getFullYear(),date.getMonth()-2,1);
    monthCount = 7;
    calendarView(host,hooks);
  };
  function save(next) {
    try { localStorage.setItem(key,JSON.stringify(next)); }
    catch { status("Не удалось сохранить событие. Проверьте свободное место."); return false; }
    return true;
  }
  function editor(event = {}) {
    const form = node("form","calendar-form");
    const title = node("input");
    Object.assign(title,{required:true,maxLength:200,value:event.title || "",placeholder:"Название встречи"});
    const date = node("input");
    Object.assign(date,{type:"date",required:true,value:event.date || selected});
    const time = node("input");
    Object.assign(time,{type:"time",required:true,value:event.time || "10:00"});
    const duration = node("input");
    Object.assign(duration,{type:"number",required:true,min:5,max:1440,step:5,value:event.duration || 60});
    const description = node("textarea");
    Object.assign(description,{rows:3,maxLength:10000,value:event.description || ""});
    const error = node("p","dialog-error");
    const actions = node("div","controls");
    const submit = node("button","button primary","Сохранить");
    submit.type = "submit";
    actions.append(button("Отмена",() => modal.close(),"button quiet"),submit);
    form.append(field("Название",title),field("Дата",date),field("Время",time),field("Длительность, мин",duration),field("Заметки",description),error,actions);
    form.onsubmit = e => {
      e.preventDefault();
      if (!title.value.trim()) { error.textContent = "Введите название события."; return; }
      const next = {id:event.id || crypto.randomUUID(),title:title.value.trim(),date:date.value,time:time.value,duration:Number(duration.value),description:description.value};
      if (!Number.isFinite(new Date(next.date+"T"+next.time).getTime())) { error.textContent = "Проверьте дату и время."; return; }
      const current = load().filter(item => item.id !== next.id);
      if (!save([...current,next])) return;
      selected = next.date;
      month = new Date(next.date+"T12:00");
      modal.close();
      jump(month);
    };
    dialog([node("h2","",event.id ? "Изменить событие" : "Новое событие"),form],true);
    title.focus();
  }
  const header = node("div","calendar-header");
  const navigation = node("div","controls");
  for (const [label,step] of [["←",-1],["→",1]]) {
    const control = button(label,() => { jump(new Date(month.getFullYear(),month.getMonth()+step,1)); });
    control.setAttribute("aria-label",step < 0 ? "Предыдущий месяц" : "Следующий месяц");
    navigation.append(control);
  }
  navigation.append(button("Сегодня",() => { selected = dayKey(new Date()); jump(new Date()); }));
  header.append(node("h2","",new Intl.DateTimeFormat("ru",{month:"long",year:"numeric"}).format(month)),navigation);
  const actions = node("div","controls");
  actions.append(button("Новое событие",() => editor(),"button primary"),button("Экспорт .ics",() => {
    const lines = ["BEGIN:VCALENDAR","VERSION:2.0","PRODID:-//Multipost//Calendar//RU","CALSCALE:GREGORIAN"];
    for (const event of events) {
      const start = new Date(event.date+"T"+event.time);
      const end = new Date(start.getTime()+event.duration*60000);
      lines.push("BEGIN:VEVENT","UID:"+event.id+"@multipost.local","DTSTAMP:"+stamp(new Date()),"DTSTART:"+stamp(start),"DTEND:"+stamp(end),"SUMMARY:"+escape(event.title),"DESCRIPTION:"+escape(event.description),"END:VEVENT");
    }
    lines.push("END:VCALENDAR");
    download(new Blob([lines.map(fold).join("\r\n")+"\r\n"],{type:"text/calendar;charset=utf-8"}),"multipost-calendar.ics");
  }));
  const scroll = node("div","calendar-scroll");
  scroll.tabIndex = 0;
  scroll.setAttribute("aria-label","Непрерывный календарь, прокрутите для выбора месяца");
  const weekday = node("div","calendar-weekdays");
  for (const day of ["Пн","Вт","Ср","Чт","Пт","Сб","Вс"]) weekday.append(node("div","calendar-weekday",day));
  const months = node("div","calendar-months");
  function monthBlock(date) {
    const section = node("section","calendar-month");
    section.dataset.month = dayKey(date).slice(0,7);
    section.append(node("h3","",new Intl.DateTimeFormat("ru",{month:"long",year:"numeric"}).format(date)));
    const grid = node("div","calendar-grid");
    const offset = (date.getDay()+6)%7;
    for (let i=0;i<offset;i++) grid.append(node("div","calendar-blank"));
    const days = new Date(date.getFullYear(),date.getMonth()+1,0).getDate();
    for (let day=1;day<=days;day++) {
      const current = new Date(date.getFullYear(),date.getMonth(),day);
      const dateKey = dayKey(current);
      const cell = button("",() => { selected = dateKey; month = current; render(); },"calendar-day");
      cell.classList.toggle("today",dateKey===dayKey(new Date()));
      cell.setAttribute("aria-pressed",String(dateKey===selected));
      cell.setAttribute("aria-label",new Intl.DateTimeFormat("ru",{dateStyle:"long"}).format(current));
      cell.append(node("span","",day));
      const daily = events.filter(event=>event.date===dateKey).sort((a,b)=>a.time.localeCompare(b.time));
      for (const event of daily.slice(0,2)) cell.append(node("small","calendar-label",event.time+" "+event.title));
      if (daily.length>2) cell.append(node("small","","Ещё "+(daily.length-2)));
      grid.append(cell);
    }
    section.append(grid);
    return section;
  }
  for (let index=0;index<monthCount;index++) months.append(monthBlock(new Date(rangeStart.getFullYear(),rangeStart.getMonth()+index,1)));
  scroll.append(weekday,months);
  scroll.onscroll = () => {
      if (!scroll.isConnected) return;
      if (scroll.scrollTop < 120) {
        const height = months.scrollHeight;
        rangeStart = new Date(rangeStart.getFullYear(),rangeStart.getMonth()-1,1);
        months.prepend(monthBlock(rangeStart)); monthCount++;
        scroll.scrollTop += months.scrollHeight-height;
        if (monthCount>24) { months.lastElementChild.remove(); monthCount--; }
      } else if (scroll.scrollTop+scroll.clientHeight > scroll.scrollHeight-180) {
        months.append(monthBlock(new Date(rangeStart.getFullYear(),rangeStart.getMonth()+monthCount,1))); monthCount++;
        if (monthCount>24) {
          const height = months.scrollHeight;
          months.firstElementChild.remove();
          rangeStart = new Date(rangeStart.getFullYear(),rangeStart.getMonth()+1,1);
          monthCount--;
          scroll.scrollTop -= height-months.scrollHeight;
        }
      }
      const top = scroll.getBoundingClientRect().top+45;
      const visible = [...months.children].find(section=>section.getBoundingClientRect().bottom>top);
      if (visible) {
        month = new Date(visible.dataset.month+"-01T12:00");
        header.querySelector("h2").textContent = new Intl.DateTimeFormat("ru",{month:"long",year:"numeric"}).format(month);
      }
  };
  const agenda = node("section","calendar-agenda");
  agenda.append(node("h3","",new Intl.DateTimeFormat("ru",{dateStyle:"full"}).format(new Date(selected+"T12:00"))));
  const daily = events.filter(event=>event.date===selected).sort((a,b)=>a.time.localeCompare(b.time));
  for (const event of daily) {
    const row = node("div","calendar-event");
    const detail = node("div");
    detail.append(node("strong","",event.title),node("p","mail-meta",event.time+" · "+event.duration+" мин"));
    if (event.description) detail.append(node("p","",event.description));
    row.append(detail,button("Изменить",() => editor(event)),button("Удалить",() => {
      hooks.confirmAction("Удалить событие?",event.title,() => {
        if (save(load().filter(item => item.id !== event.id))) render();
      },"Удалить");
    },"button quiet"));
    agenda.append(row);
  }
  if (!daily.length) agenda.append(node("p","dialog-note","На этот день событий нет."));
  article.append(header,node("p","dialog-note","События хранятся на этом устройстве. Для переноса используйте экспорт .ics."),actions,scroll,agenda);
  host.replaceChildren(article);
  scroll.scrollTop = scrollPosition ?? Math.max(0,(months.querySelector('[data-month="'+dayKey(month).slice(0,7)+'"]')?.offsetTop ?? 0)-weekday.offsetHeight);
}
