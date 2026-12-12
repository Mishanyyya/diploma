import {dayKey,indexEvents,repeats,exportCalendar} from "./calendar-events.js";
import {detectDates} from "./event-dates.js";
const key = "multipost.calendar.v1";
const monthFormat = new Intl.DateTimeFormat("ru",{month:"long",year:"numeric"});
const dayFormat = new Intl.DateTimeFormat("ru",{dateStyle:"long"});
let month = new Date();
let selected = dayKey(month);
let rangeStart = new Date(month.getFullYear(),month.getMonth()-2,1);
let monthCount = 7;

function load() {
  const events = JSON.parse(localStorage.getItem(key) || "[]");
  if (!Array.isArray(events)) throw Error("Не удалось прочитать календарь.");
  return events;
}
function save(next,hooks) {
  try { localStorage.setItem(key,JSON.stringify(next)); return true; }
  catch { hooks.status("Не удалось сохранить событие. Проверьте свободное место."); return false; }
}

export function focusDate(date) {
  selected = date;
  month = new Date(date+"T12:00");
  rangeStart = new Date(month.getFullYear(),month.getMonth()-2,1);
  monthCount = 7;
}

export function watchCalendar(notify,enabled) {
  const marker="xmail.calendar.reminded";
  function check() {
    if(!enabled()) return;
    try {
      const now=new Date();
      const onDate=indexEvents(load().filter(event=>event.reminder!=null));
      const shown=new Set(JSON.parse(localStorage.getItem(marker)||"[]"));
      for (const offset of [0,1]) {
        const key=dayKey(new Date(now.getFullYear(),now.getMonth(),now.getDate()+offset));
        for(const event of onDate(key)) {
          const time=event.allDay ? "09:00" : event.time;
          const start=new Date(key+"T"+time);
          const due=+start-event.reminder*60000;
          const id=event.id+"/"+due;
          if (now<due || +now>+start+60000 || shown.has(id)) continue;
          shown.add(id);
          localStorage.setItem(marker,JSON.stringify([...shown].slice(-500)));
          notify(event.title+" — "+dayFormat.format(start)+(event.allDay ? "" : ", "+time),key);
        }
      }
    } catch { /* The calendar view reports unreadable local data. */ }
  }
  check();
  setInterval(check,30000);
  window.addEventListener("focus",check);
}

export function scheduleMail({item,data},hooks) {
  const {address,folder,version,uid,subject,sender,recipient,date} = item;
  const base=date ? new Date(date*1000) : new Date();
  const found=detectDates(data.body,base);
  for(const candidate of detectDates(subject,base)){
    if(!found.some(option=>option.date===candidate.date && (!candidate.time || option.time===candidate.time))) found.push(candidate);
  }
  const first=found.find(option=>option.time) || found[0];
  editor({title:(subject || "").slice(0,200),date:dayKey(new Date()),...first,allDay:!!first && !first.time,source:{address,folder,version,uid,subject,sender,recipient,date}},hooks,hooks.calendarTab,found);
}

function editor(event,hooks,done,found=[]) {
  const {node,button,field,dialog,modal} = hooks;
  const series = event.id && event.repeat && event.repeat !== "none";
  const form = node("form","calendar-form");
  function input(type,value,props={}) {
    return Object.assign(node("input"),{type,value,...props});
  }
  const title = input("text",event.title || "",{required:true,maxLength:200,placeholder:"Название события"});
  const date = input("date",event.date || selected,{required:true,min:"1000-01-01",max:"9998-12-31"});
  const time = input("time",event.time || "10:00",{required:true});
  const duration = input("number",event.duration || 60,{required:true,min:5,max:1440,step:5});
  const allDay = input("checkbox","on",{checked:!!event.allDay});
  const toggle = node("label","calendar-toggle");
  toggle.append(allDay,node("span","","Весь день"));
  const repeat = node("select");
  for (const [value,label] of Object.entries(repeats)) repeat.add(new Option(label,value));
  repeat.value = event.repeat || "none";
  const until = input("date",event.until || "",{max:"9998-12-31"});
  const reminder=node("select");
  for (const [value,label] of [["","Не напоминать"],["0","В начале"],["10","За 10 минут"],["30","За 30 минут"],["60","За час"],["1440","За сутки"]]) reminder.add(new Option(label,value));
  reminder.value=event.reminder ?? "";
  const reminderNote=node("small","dialog-note");
  const description = Object.assign(node("textarea"),{rows:3,maxLength:10000,value:event.description || "",placeholder:"Место, ссылка на встречу или детали"});
  const times = node("div","calendar-pair");
  times.append(field("Начало",time),field("Длительность, мин",duration));
  const dates = node("div","calendar-pair");
  dates.append(field(series ? "Начало серии" : "Дата",date),toggle);
  const schedule = node("div","calendar-pair");
  const limit = field("По дату включительно",until);
  schedule.append(field("Повтор",repeat),limit);
  const hint = node("small","dialog-note");
  function update() {
    reminderNote.hidden=!reminder.value;
    reminderNote.textContent="Напоминания работают при открытом xMail."+(allDay.checked ? " Для событий на весь день отсчёт ведётся от 09:00." : "");
    times.hidden = duration.disabled = time.disabled = allDay.checked;
    limit.hidden = until.disabled = repeat.value === "none";
    until.min = date.value;
    hint.textContent = until.disabled ? "" : [
      !until.value && "Без даты окончания серия повторяется бессрочно.",
      repeat.value === "yearly" && date.value.endsWith("-02-29") && "29 февраля появится только в високосные годы.",
      repeat.value === "monthly" && Number(date.value.slice(-2))>28 && "Месяцы без такого числа будут пропущены."
    ].filter(Boolean).join(" ");
    hint.hidden = !hint.textContent;
  }
  form.onchange = update;
  update();
  const error = node("p","dialog-error");
  const actions = node("div","controls");
  const submit = node("button","button primary",series ? "Сохранить серию" : "Сохранить");
  submit.type = "submit";
  actions.append(button("Отмена",() => modal.close(),"button quiet"),submit);
  if (event.source) form.append(node("p","dialog-note","Из письма — "+event.source.sender+" → "+event.source.address));
  if (series) form.append(node("p","dialog-note","Изменения затронут всю серию, включая прошедшие даты."));
  const suggestions=node("div","event-suggestions");
  function offer(options,fromMail){
    suggestions.replaceChildren();
    suggestions.hidden=!options.length;
    if(!options.length) return;
    suggestions.append(node("small","",fromMail ? "Варианты из письма ("+options.length+"). Выберите дату" : "Подставить из названия"));
    let offset=0;
    function showMore(){
      const batch=options.slice(offset,offset+12);
      offset+=batch.length;
      for (const option of batch){
      const label=dayFormat.format(new Date(option.date+"T12:00"))+(option.time ? ", "+option.time : "")+(option.duration ? " / "+option.duration+" мин" : "");
      const choice=button(label,()=>{
        date.value=option.date;
        allDay.checked=!option.time;
        time.value=option.time || "10:00";
        duration.value=option.duration || 60;
        update();
        highlight();
      },"button quiet","calendar");
      choice.dataset.date=option.date;
      choice.dataset.time=option.time || "";
      suggestions.append(choice);
      }
      if(offset<options.length){
        const more=button("Показать ещё",()=>{more.remove();showMore();},"button quiet");
        suggestions.append(more);
      }
      highlight();
    }
    showMore();
  }
  function highlight(){
    for (const choice of suggestions.querySelectorAll("[data-date]")){
      choice.setAttribute("aria-pressed",String(choice.dataset.date===date.value && choice.dataset.time===(allDay.checked ? "" : time.value)));
    }
  }
  form.addEventListener("change",highlight);
  offer(found,true);
  title.oninput=()=>{
    const typed=detectDates(title.value);
    if(typed.length) offer(typed,false);
    else offer(found,true);
  };
  form.append(field("Название",title),suggestions,dates,times,schedule,hint,field("Напоминание",reminder),reminderNote,field("Заметки",description),error,actions);
  form.onsubmit = e => {
    e.preventDefault();
    if (!title.value.trim()) { error.textContent = "Введите название события."; return; }
    if (repeat.value==="weekdays" && [0,6].includes(new Date(date.value+"T12:00").getDay())) {
      error.textContent="Выберите будний день для начала серии."; date.focus();return;
    }
    const next = {...event,id:event.id || crypto.randomUUID(),title:title.value.trim(),date:date.value,time:time.value || "10:00",duration:Number(duration.value)||60,description:description.value,allDay:allDay.checked,repeat:repeat.value,until:until.disabled ? "" : until.value};
    next.reminder=reminder.value==="" ? null : Number(reminder.value);
    if (event.repeat!==next.repeat || event.date!==next.date) next.skip = [];
    try {
      if (!save([...load().filter(item=>item.id!==next.id),next],hooks)) { error.textContent="Не удалось записать календарь."; return; }
    } catch { error.textContent="Календарь не читается. Исходные данные сохранены."; return; }
    let target = series && indexEvents([next])(selected).length ? selected : next.date;
    if (!event.id && next.repeat==="yearly") {
      const today = dayKey(new Date());
      const occurs = indexEvents([next]);
      for (let year=new Date().getFullYear();year<=new Date().getFullYear()+8;year++) {
        const candidate = year+next.date.slice(4);
        if (candidate>=today && dayKey(new Date(candidate+"T12:00"))===candidate && occurs(candidate).length) {
          target=candidate;
          break;
        }
      }
    }
    focusDate(target);
    modal.close();
    done();
  };
  dialog([node("h2","",series ? "Изменить серию" : event.id ? "Изменить событие" : "Новое событие"),form],true);
  title.focus();
}

export function calendarView(host,hooks,scrollPosition = null) {
  const {node,button,download} = hooks;
  const article = node("article","calendar");
  let events;
  try { events = load(); }
  catch (error) { host.replaceChildren(node("p","empty",error.message)); return; }
  const render = () => calendarView(host,hooks,host.querySelector(".calendar-scroll")?.scrollTop ?? null);
  const jump = date => {
    selected = dayKey(date);
    month = date;
    rangeStart = new Date(date.getFullYear(),date.getMonth()-2,1);
    monthCount = 7;
    calendarView(host,hooks);
  };
  const onDate = indexEvents(events);
  const today = dayKey(new Date());
  const edit = (event={}) => editor(event,hooks,()=>calendarView(host,hooks));
  function upcoming() {
    const {dialog,modal} = hooks;
    const search=node("input","palette-input");
    search.type="search";
    search.placeholder="Поиск по названию и заметкам";
    search.setAttribute("aria-label",search.placeholder);
    const results=node("div","notice-list");
    const start=new Date(today+"T12:00");
    const end=new Date(start);
    end.setFullYear(end.getFullYear()+1);
    function refresh(){
      const query=search.value.trim().toLocaleLowerCase("ru");
      const matches=indexEvents(events.filter(event=>[event.title,event.description,event.source?.subject].join(" ").toLocaleLowerCase("ru").includes(query)));
      results.replaceChildren();
      const cursor=new Date(start);
      let pending=[];
      function more(){
        let added=0;
        while(cursor<end && added<30) {
          const key=dayKey(cursor);
          if (!pending.length) pending=matches(key);
          while(pending.length && added<30) {
            const event=pending.shift();
            const row=button(event.title,()=>{
              modal.close();focusDate(key);calendarView(host,hooks);
              host.querySelector(".calendar-agenda")?.scrollIntoView({block:"nearest"});
            },"notice-row");
            row.append(node("time","",event.allDay ? "Весь день" : event.time),node("small","",dayFormat.format(cursor)+(event.repeat && event.repeat!=="none" ? " / "+repeats[event.repeat] : "")));
            results.append(row);
            added++;
          }
          if(!pending.length) cursor.setDate(cursor.getDate()+1);
        }
        if(cursor<end){
          const next=button("Показать ещё",()=>{next.remove();more();});
          results.append(next);
        }
      }
      more();
      if(!results.childElementCount) results.append(node("p","dialog-note","На ближайший год событий не найдено."));
      results.scrollTop=0;
    }
    search.oninput=refresh;
    refresh();
    dialog([node("h2","","События на ближайший год"),search,results,button("Закрыть",()=>modal.close())],true);
    search.focus();
  }
  const header = node("div","calendar-header");
  const navigation = node("div","controls");
  for (const [label,step] of [["←",-1],["→",1]]) {
    const control = button(label,() => { jump(new Date(month.getFullYear(),month.getMonth()+step,1)); });
    control.setAttribute("aria-label",step < 0 ? "Предыдущий месяц" : "Следующий месяц");
    navigation.append(control);
  }
  navigation.append(button("Сегодня",() => jump(new Date())));
  header.append(node("h2","",monthFormat.format(month)),navigation);
  const actions = node("div","controls");
  actions.append(button("Новое событие",() => edit(),"button primary"),
    button("Ближайшие события",upcoming),
    button("Экспорт .ics",() => download(new Blob([exportCalendar(events)],{type:"text/calendar;charset=utf-8"}),"xMail-calendar.ics")));
  const scroll = node("div","calendar-scroll");
  scroll.tabIndex = 0;
  scroll.setAttribute("aria-label","Непрерывный календарь, прокрутите для выбора месяца");
  const weekday = node("div","calendar-weekdays");
  for (const day of ["Пн","Вт","Ср","Чт","Пт","Сб","Вс"]) weekday.append(node("div","calendar-weekday",day));
  const months = node("div","calendar-months");
  function monthBlock(date) {
    const section = node("section","calendar-month");
    section.dataset.month = dayKey(date).slice(0,7);
    section.append(node("h3","",monthFormat.format(date)));
    const grid = node("div","calendar-grid");
    const offset = (date.getDay()+6)%7;
    for (let i=0;i<offset;i++) grid.append(node("div","calendar-blank"));
    const days = new Date(date.getFullYear(),date.getMonth()+1,0).getDate();
    for (let day=1;day<=days;day++) {
      const current = new Date(date.getFullYear(),date.getMonth(),day);
      const dateKey = dayKey(current);
      const cell = button("",() => {
        months.querySelector('[aria-pressed="true"]')?.setAttribute("aria-pressed","false");
        selected = dateKey;
        cell.setAttribute("aria-pressed","true");
        drawAgenda();
      },"calendar-day");
      cell.classList.toggle("today",dateKey===today);
      cell.setAttribute("aria-pressed",String(dateKey===selected));
      const daily = onDate(dateKey);
      cell.setAttribute("aria-label",dayFormat.format(current)+", событий "+daily.length);
      cell.append(node("span","",day));
      for (const event of daily.slice(0,2)) cell.append(node("small","calendar-label",(event.allDay ? "" : event.time+" ")+event.title));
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
      if (visible && visible.dataset.month !== dayKey(month).slice(0,7)) {
        month = new Date(visible.dataset.month+"-01T12:00");
        header.querySelector("h2").textContent = monthFormat.format(month);
      }
  };
  const agenda = node("section","calendar-agenda");
  function drawAgenda() {
    agenda.replaceChildren(node("h3","",dayFormat.format(new Date(selected+"T12:00"))));
    const daily = onDate(selected);
    for (const event of daily) {
      const recurring = event.repeat && event.repeat !== "none";
      const row = node("div","calendar-event");
      const detail = node("div");
      const when = event.allDay ? "Весь день" : event.time+" — "+event.duration+" мин";
      detail.append(node("strong","",event.title),node("p","mail-meta",when+(recurring ? " / "+repeats[event.repeat] : "")));
      if (event.description) detail.append(node("p","",event.description));
      if (event.source) {
        const link = button("К письму — "+(event.source.subject || "Без темы"),()=>hooks.openSource(event.source),"button quiet calendar-source","mail");
        link.title = event.source.address;
        detail.append(link);
      }
      const controls = node("div","controls");
      controls.append(button(recurring ? "Изменить серию" : "Изменить",()=>edit(event)));
      if (recurring) controls.append(button("Пропустить дату",()=>{
        const occurrence = selected;
        hooks.confirmAction("Пропустить "+dayFormat.format(new Date(occurrence+"T12:00"))+"?",event.title+" — остальные даты сохранятся.",()=>{
          if (save(load().map(item=>item.id===event.id ? {...item,skip:[...(item.skip||[]),occurrence]} : item),hooks)) render();
        },"Пропустить");
      },"button quiet"));
      controls.append(button(recurring ? "Удалить серию" : "Удалить",()=>{
        hooks.confirmAction(recurring ? "Удалить все события серии?" : "Удалить событие?",event.title,()=>{
          if (save(load().filter(item=>item.id!==event.id),hooks)) render();
        },"Удалить");
      },"button quiet"));
      row.append(detail,controls);
      agenda.append(row);
    }
    if (!daily.length) agenda.append(node("p","dialog-note","На этот день событий нет."));
  }
  drawAgenda();
  article.append(header,node("p","dialog-note","События хранятся на этом устройстве. Для переноса используйте экспорт .ics."),actions,scroll,agenda);
  host.replaceChildren(article);
  scroll.scrollTop = scrollPosition ?? Math.max(0,(months.querySelector('[data-month="'+dayKey(month).slice(0,7)+'"]')?.offsetTop ?? 0)-weekday.offsetHeight);
}
