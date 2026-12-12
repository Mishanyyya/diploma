import React, { useEffect, useMemo, useState } from "react";
import DOMPurify from "dompurify";

const imageType = attachment => {
  const mime = attachment.mime || "";
  if (/^image\/(png|jpeg|gif|webp|avif|bmp)$/i.test(mime)) return mime;
  const extension = attachment.name?.split(".").pop().toLowerCase();
  return {png:"image/png",jpg:"image/jpeg",jpeg:"image/jpeg",gif:"image/gif",webp:"image/webp",avif:"image/avif",bmp:"image/bmp"}[extension];
};

export function MailBody({view,fetchAttachment,conversation=false}) {
  const [original,setOriginal]=useState(false);
  if (!conversation) return <OriginalBody view={view} fetchAttachment={fetchAttachment}/>;
  const {data}=view;
  const hasImages=(data.attachments || data.files.map(name=>({name}))).some(imageType);
  return <>
    {original ? <OriginalBody view={view} fetchAttachment={fetchAttachment} requested/> :
      <div className="letter-body">{data.body || (hasImages ? "В письме есть изображения" : "Письмо без текста")}</div>}
    {(data.html || hasImages) && <button type="button" className="button quiet show-original"
      aria-pressed={original} title={original ? "Вернуться к тексту" : "Внешние изображения могут сообщить отправителю об открытии письма"}
      onClick={()=>setOriginal(!original)}>
      {original ? "Вернуться к тексту" : data.html ? "Загрузить оригинал с изображениями" : "Показать изображения"}
    </button>}
  </>;
}

function OriginalBody({view,fetchAttachment,requested=false}) {
  const {data} = view;
  const [images,setImages] = useState({});
  const [failed,setFailed] = useState([]);
  const [remote,setRemote] = useState(requested);
  const [plain,setPlain] = useState(false);
  const attachments = data.attachments || data.files.map(name => ({name}));
  const identity = JSON.stringify([view.item.address,view.item.folder,view.item.version,view.item.uid]);
  useEffect(() => {
    let cancelled = false;
    setImages({});setFailed([]);setRemote(requested);setPlain(false);
    const candidates = attachments.map((part,index)=>({part,index})).filter(({part})=>imageType(part)).slice(0,12);
    let next = 0;
    async function worker() {
      while (next < candidates.length && !cancelled) {
        const {part,index} = candidates[next++];
        try {
          const blob = await fetchAttachment(view,index);
          if (blob.size > 15*1024*1024) throw Error("Изображение слишком большое");
          const value = await new Promise((resolve,reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(reader.result);
            reader.onerror = reject;
            reader.readAsDataURL(new Blob([blob],{type:imageType(part)}));
          });
          if (!cancelled) setImages(current=>({...current,[index]:value}));
        } catch { if (!cancelled) setFailed(current=>[...current,index]); }
      }
    }
    void worker(); void worker();
    return () => { cancelled = true; };
  },[identity,data.html]);
  const html = useMemo(() => {
    if (!data.html) return {source:"",blockedImages:0};
    const clean = DOMPurify.sanitize(data.html,{
      WHOLE_DOCUMENT:true,USE_PROFILES:{html:true},
      FORBID_TAGS:["script","iframe","object","embed","form","input","button","textarea","select","video","audio","source","base","meta","link"],
      FORBID_ATTR:["srcset","background","ping","autofocus"],
    });
    const doc = new DOMParser().parseFromString(clean,"text/html");
    let blockedImages = 0;
    for (const image of doc.querySelectorAll("img")) {
      const source = image.getAttribute("src") || "";
      if (source.toLowerCase().startsWith("cid:")) {
        let cid = source.slice(4);
        try { cid = decodeURIComponent(cid); } catch {}
        const index = attachments.findIndex(part=>part.cid === cid.replace(/^<|>$/g,""));
        if (images[index]) image.src = images[index];
        else { image.removeAttribute("src"); image.alt = image.alt || "Изображение загружается"; }
      } else if (!remote && /^https?:/i.test(source)) {
        blockedImages++;
        const placeholder = doc.createElement("span");
        placeholder.textContent = image.alt || "Внешнее изображение";
        placeholder.setAttribute("style","display:inline-block;padding:8px 12px;border:1px solid #e4e0ea;border-radius:6px;color:#777;font:12px Arial,sans-serif;background:#f8f7fa");
        image.replaceWith(placeholder);
      } else if (!/^https?:|^data:image\/(png|jpeg|gif|webp|avif|bmp);base64,/i.test(source)) image.removeAttribute("src");
    }
    for (const link of doc.querySelectorAll("a")) {
      if (!/^https?:|^mailto:/i.test(link.getAttribute("href") || "")) link.removeAttribute("href");
      link.target = "_blank";link.rel = "noopener noreferrer";
    }
    const policy = "default-src 'none'; script-src 'none'; style-src 'unsafe-inline'; img-src data:"+(remote?" https: http:":"")+"; font-src 'none'; base-uri 'none'; form-action 'none'";
    const meta = doc.createElement("meta");
    meta.httpEquiv = "Content-Security-Policy"; meta.content = policy;
    const base = doc.createElement("style");
    base.textContent = "html{color-scheme:light}body{overflow-wrap:anywhere}img,table{max-width:100%}pre{white-space:pre-wrap}";
    doc.head.prepend(meta,base);
    const source = "<!doctype html>" + doc.documentElement.outerHTML;
    return {source,blockedImages};
  },[data.html,images,remote]);
  const previews = attachments.map((part,index)=>({part,index})).filter(({part})=>imageType(part) && (plain || !data.html || !part.cid));
  return <section className="mail-content">
    {!requested && data.html && <div className="mail-display-options">
      <button className="button quiet" onClick={()=>setPlain(value=>!value)}>{plain ? "Показать оформление" : "Показать текст"}</button>
      {html.blockedImages > 0 && !plain && <button className="button quiet" onClick={()=>setRemote(true)}>Загрузить внешние изображения</button>}
    </div>}
    {data.html && !plain
      ? <iframe className="mail-html" title="Содержимое письма" sandbox="allow-popups allow-popups-to-escape-sandbox" referrerPolicy="no-referrer" srcDoc={html.source}/>
      : <div className="letter-body">{data.body || (previews.length ? "" : "Письмо без текста")}</div>}
    {!!previews.length && <div className="image-attachments">{previews.map(({part,index})=><figure key={index}>
      {images[index] ? <img src={images[index]} alt={part.name} onError={() => { setImages(current => { const next = {...current}; delete next[index]; return next; }); setFailed(current=>[...current,index]); }}/> : <p>{failed.includes(index) ? "Не удалось показать изображение. Его можно скачать ниже." : index >= 12 ? "Изображение доступно для скачивания ниже." : "Загрузка изображения…"}</p>}
      <figcaption>{part.name}</figcaption>
    </figure>)}</div>}
  </section>;
}
