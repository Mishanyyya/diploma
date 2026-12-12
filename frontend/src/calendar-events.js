export const repeats = {none:"Не повторять",daily:"Ежедневно",weekdays:"По будням",weekly:"Еженедельно",monthly:"Ежемесячно",yearly:"Ежегодно"};
export const dayKey = date => [String(date.getFullYear()).padStart(4,"0"),String(date.getMonth()+1).padStart(2,"0"),String(date.getDate()).padStart(2,"0")].join("-");

// Index by calendar date, not elapsed local hours across daylight saving changes.
const bucket = (date, frequency) => {
  switch (frequency) {
    case "weekdays": return "weekdays";
    case "daily": return "*";
    case "weekly": return "w"+new Date(date+"T00:00Z").getUTCDay();
    case "monthly": return date.slice(8);
    case "yearly": return date.slice(5);
    default: return date;
  }
};
export function indexEvents(events) {
  const groups = new Map();
  for (const event of events) {
    const key = bucket(event.date,event.repeat);
    if (!groups.has(key)) groups.set(key,[]);
    groups.get(key).push(event);
  }
  return date => {
    const daily = [];
    for (const frequency of Object.keys(repeats)) {
      if (frequency==="weekdays" && [0,6].includes(new Date(date+"T00:00Z").getUTCDay())) continue;
      for (const event of groups.get(bucket(date,frequency)) || []) {
        if (event.date <= date && (!event.until || date <= event.until) && !event.skip?.includes(date)) daily.push(event);
      }
    }
    return daily.sort((a,b)=>Number(!!b.allDay)-Number(!!a.allDay) || (a.time||"").localeCompare(b.time||""));
  };
}

const escape = text => String(text ?? "").replace(/\\/g,"\\\\").replace(/\r\n?|\n/g,"\\n").replace(/[,;]/g,"\\$&");
const stamp = date => date.toISOString().replace(/[-:]/g,"").replace(/\.\d{3}Z$/,"Z");
const compact = date => date.replaceAll("-","");
const encoder = new TextEncoder();
function fold(line) {
  let result = "", bytes = 0;
  for (const character of line) {
    const size = encoder.encode(character).length;
    if (bytes+size>75) { result+="\r\n "; bytes=1; }
    result+=character;
    bytes+=size;
  }
  return result;
}

export function exportCalendar(events) {
  const lines = ["BEGIN:VCALENDAR","VERSION:2.0","PRODID:-//xMail//Calendar//RU","CALSCALE:GREGORIAN"];
  const now = stamp(new Date());
  for (const event of events) {
    const recurring = event.repeat && event.repeat !== "none";
    const type = event.allDay ? ";VALUE=DATE:" : ":";
    const local = date => compact(date)+(event.allDay ? "" : "T"+event.time.replace(":","")+"00");
    lines.push("BEGIN:VEVENT","UID:"+event.id+"@multipost.local","DTSTAMP:"+now);
    if (event.allDay || recurring) {
      // Floating time preserves the wall clock on every occurrence.
      const end = new Date(event.date+"T"+(event.allDay ? "00:00" : event.time)+"Z");
      end.setUTCMinutes(end.getUTCMinutes()+(event.allDay ? 1440 : event.duration));
      lines.push("DTSTART"+type+local(event.date),"DTEND"+type+stamp(end).slice(0,event.allDay ? 8 : 15));
    } else {
      const start = new Date(event.date+"T"+event.time);
      lines.push("DTSTART:"+stamp(start),"DTEND:"+stamp(new Date(+start+event.duration*60000)));
    }
    if (recurring) {
      lines.push("RRULE:FREQ="+(event.repeat==="weekdays" ? "WEEKLY;BYDAY=MO,TU,WE,TH,FR" : event.repeat.toUpperCase())+(event.until ? ";UNTIL="+local(event.until) : ""));
      for (const date of event.skip || []) lines.push("EXDATE"+type+local(date));
    }
    lines.push("SUMMARY:"+escape(event.title),"DESCRIPTION:"+escape(event.description),"END:VEVENT");
  }
  return [...lines,"END:VCALENDAR"].map(fold).join("\r\n")+"\r\n";
}
