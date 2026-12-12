import {dayKey} from "./calendar-events.js";

const months="января февраля марта апреля мая июня июля августа сентября октября ноября декабря".split(" ");
const weekdays=["воскресенье","понедельник","вторник","среду","четверг","пятницу","субботу"];
const pattern=/(?<![\p{L}\d./-])(?:(?<relative>сегодня|завтра|послезавтра)|(?<weekday>понедельник|вторник|сред[ау]|четверг|пятниц[ау]|суббот[ау]|воскресенье)|(?<iso>20\d\d)-(?<im>\d\d)-(?<id>\d\d)|(?<d>\d{1,2})\s+(?<m>января|февраля|марта|апреля|мая|июня|июля|августа|сентября|октября|ноября|декабря)(?:\s+(?<y>20\d\d))?|(?<nd>\d{1,2})[./](?<nm>\d{1,2})(?:[./](?<ny>20\d\d|\d\d))?)(?![\p{L}\d]|[./]\d)/giu;
const clock=/(?:^|[\s,;(])(?:(?:в|к|с|во)\s+)?([01]?\d|2[0-3]):([0-5]\d)(?!\d)(?:\s*(?:[-–—]|до)\s*([01]?\d|2[0-3]):([0-5]\d))?/iu;
const hourOnly=/(?:^|\s)(?:в|к|с)\s+([01]?\d|2[0-3])(?:\s*час(?:а|ов)?)?(?![\p{L}\d:])/iu;

function resolve(g,base) {
  const date=new Date(base);
  date.setHours(12,0,0,0);
  if(g.relative) date.setDate(date.getDate()+["сегодня","завтра","послезавтра"].indexOf(g.relative));
  else if(g.weekday){
    const target=weekdays.indexOf(g.weekday.replace(/а$/,"у"));
    date.setDate(date.getDate()+(target-date.getDay()+7)%7);
  } else {
    const year=g.iso || g.y || g.ny;
    const month=g.m ? months.indexOf(g.m)+1 : Number(g.im || g.nm);
    const day=Number(g.d || g.id || g.nd);
    const start=year ? Number(year)+(year.length===2 ? 2000 : 0) : date.getFullYear();
    for(let i=0;i<=(year ? 0 : 8);i++){
      const candidate=new Date(start+i,month-1,day,12);
      if(candidate.getMonth()!==month-1 || candidate.getDate()!==day) continue;
      if(year || candidate>=date) return dayKey(candidate);
    }
    return null;
  }
  return dayKey(date);
}

// Quoted text can contain proposals. The attribution line itself is not a proposal.
const mailHeader=/^(?:от|дата|отправлено|sent|from|date|кому|to|копия|cc|тема|subject)\s*:/iu;
const replyHeading=/^(?:on .+ wrote:|.+(?:писал[аи]?|написал[аи]?)\s*:|\d{1,2}[./]\d{1,2}[./]\d{2,4}.{0,100}@.+:)\s*$/iu;
const sharedMonth=/(?<![\d:./-])((?:\d{1,2}(?:\s*,\s*|\s+(?:и|или)\s+))+)(\d{1,2})\s+(января|февраля|марта|апреля|мая|июня|июля|августа|сентября|октября|ноября|декабря)(\s+20\d\d)?(?!\p{L})/giu;

export function detectDates(value,base=new Date()) {
  const results=new Map();
  let reference=base;
  let lines=[];
  function flush(){
    if(!lines.length) return;
    const text=lines.join(" ").replace(/\s+/g," ").toLowerCase()
      .replace(sharedMonth,(_,days,last,month,year="")=>
        days.replace(/\d{1,2}/g,day=>day+" "+month+year)+last+" "+month+year);
    lines=[];
    collectDates(text,reference,results);
  }
  let depth=0;
  for(const raw of String(value||"").split(/\r\n?|\n/)){
    const prefix=raw.match(/^\s*(?:>\s*)*/)[0];
    const level=prefix.split(">").length-1;
    const line=raw.slice(prefix.length).trim();
    if(level!==depth){flush();depth=level;}
    if(!line || /^-{3,}/.test(line)){flush();continue;}
    if(mailHeader.test(line) || replyHeading.test(line)){
      flush();
      const stamp=line.toLowerCase().matchAll(pattern).next().value?.groups;
      if(stamp && (stamp.iso || stamp.y || stamp.ny)){
        const key=resolve(stamp,base);
        if(key) reference=new Date(key+"T12:00");
      }
      continue;
    }
    lines.push(line.replace(/https?:\/\/\S+/gi," "));
  }
  flush();
  return [...results.values()];
}

function collectDates(text,base,results){
  const matches=[...text.matchAll(pattern)];
  for(const [index,match] of matches.entries()){
    const date=resolve(match.groups,base);
    if(!date) continue;
    const start=match.index+match[0].length;
    const tail=text.slice(start,Math.min(matches[index+1]?.index ?? Infinity,start+65)).split(/[!?;]|\.\s/)[0];
    const before=text.slice(Math.max(index ? matches[index-1].index+matches[index-1][0].length : 0,match.index-15),match.index);
    const preceding=before.match(/(?:^|\s)(\d{1,2}:\d\d)\s*,?\s*$/);
    let time=tail.match(clock) || tail.match(hourOnly) || (!index && preceding && preceding[1].match(clock));
    function record(t){
      const option={date};
      if(t){
        option.time=t[1].padStart(2,"0")+":"+(t[2]||"00");
        const duration=(Number(t[3])-Number(t[1]))*60+Number(t[4])-Number(t[2]);
        if(duration>0 && duration%5===0) option.duration=duration;
      }
      const key=date+"/"+(option.time||"");
      if(!results.has(key) || option.duration) results.set(key,option);
    }
    record(time);
    if(time && time.input===tail){
      const alternative=tail.slice(time.index+time[0].length).match(/^\s*(?:или|либо)\s+(.+)/);
      if(alternative && clock.test(alternative[1])) record(alternative[1].match(clock));
    }
  }
}
