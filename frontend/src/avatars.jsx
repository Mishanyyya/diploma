import React, { useEffect, useState } from "react";

const storageKey = "multipost.sender-avatars";
const changed = "multipost-avatars-changed";
function addressOf(sender) {
  return (sender.match(/<([^>]+)>/)?.[1] || sender).trim().toLowerCase();
}
let cachedPhotos;
window.addEventListener("storage",event=>{
  if (event.key === storageKey || event.key === null) { cachedPhotos = undefined; window.dispatchEvent(new Event(changed)); }
});
function photos() {
  if (cachedPhotos) return cachedPhotos;
  try {
    const data = JSON.parse(localStorage.getItem(storageKey) || "{}");
    cachedPhotos = data && typeof data === "object" && !Array.isArray(data) ? data : {};
    return cachedPhotos;
  } catch { return {}; }
}
function photoFor(address) {
  const value = photos()[address];
  return typeof value === "string" && value.length < 100000 && /^data:image\/jpeg;base64,[a-z0-9+/=]+$/i.test(value) ? value : null;
}

export function SenderAvatar({sender,interactive=false}) {
  const address = addressOf(sender);
  const [photo,setPhoto] = useState(()=>photoFor(address));
  const [menu,setMenu] = useState(false);
  const [error,setError] = useState("");
  const [remote,setRemote] = useState(null);
  useEffect(()=>{
    let revision = 0;
    async function refresh() {
      const current = ++revision;
      setRemote(null);
      if (photo || localStorage.getItem("multipost.remote-avatars") !== "true" || !address.includes("@")) return;
      const bytes = await crypto.subtle.digest("SHA-256",new TextEncoder().encode(address));
      const hash = Array.from(new Uint8Array(bytes),n=>n.toString(16).padStart(2,"0")).join("");
      if (current === revision) setRemote("https://gravatar.com/avatar/"+hash+"?s=96&d=404");
    }
    refresh();
    window.addEventListener("avatar-preference",refresh);
    return ()=>{ revision++; window.removeEventListener("avatar-preference",refresh); };
  },[address,photo]);
  useEffect(()=>{
    const update=()=>setPhoto(photoFor(address));
    update();
    window.addEventListener(changed,update);
    return ()=>window.removeEventListener(changed,update);
  },[address]);
  useEffect(()=>{
    if (!menu) return;
    const close = () => setMenu(false);
    document.addEventListener("click",close);
    return ()=>document.removeEventListener("click",close);
  },[menu]);
  const save = value => {
    try {
      const current = {...photos()};
      if (value) current[address]=value;else delete current[address];
      localStorage.setItem(storageKey,JSON.stringify(current));
      cachedPhotos = current;
      window.dispatchEvent(new Event(changed));
      setError("");
    } catch { setError("Не удалось сохранить фото."); }
  };
  function choose() {
    setMenu(false);
    const input=document.createElement("input");
    input.type="file";input.accept="image/png,image/jpeg,image/webp,image/gif";
    input.hidden=true;
    document.body.append(input);
    input.oncancel=()=>input.remove();
    input.onchange=async()=>{
      const file=input.files[0];
      input.remove();
      if (!file) return;
      let bitmap;
      try {
        if (file.size>8*1024*1024 || !/^image\/(png|jpeg|webp|gif)$/.test(file.type)) throw Error();
        bitmap=await createImageBitmap(file);
        const size=Math.min(bitmap.width,bitmap.height);
        const canvas=document.createElement("canvas");canvas.width=128;canvas.height=128;
        const context=canvas.getContext("2d");
        context.fillStyle="#fff";context.fillRect(0,0,128,128);
        context.drawImage(bitmap,(bitmap.width-size)/2,(bitmap.height-size)/2,size,size,0,0,128,128);
        save(canvas.toDataURL("image/jpeg",.85));
      } catch {setError("Выберите PNG, JPEG, GIF или WebP до 8 МБ.");}
      finally {bitmap?.close();}
    };
    input.click();
  }
  const name=sender.replace(/<.*>/,"").replace(/"/g,"").trim() || address;
  const initials=name.split(/[\s@._-]+/).filter(Boolean).slice(0,2).map(word=>word[0]).join("").toUpperCase();
  const hash=[...address].reduce((value,character)=>(value*31+character.charCodeAt(0))>>>0,0);
  const brand = /@(accounts\.)?google\.com$/.test(address) ? "google" : /@(?:[^@.]+\.)?yandex\.(ru|com)$/.test(address) ? "yandex" : "";
  const content = photo || remote ? <img src={photo || remote} loading="lazy" referrerPolicy="no-referrer" alt={"Фото "+name} onError={()=>photo ? setPhoto(null) : setRemote(null)}/> : <span aria-hidden="true">{brand==="google" ? "G" : brand==="yandex" ? "Я" : initials || "?"}</span>;
  return <span className="avatar-wrap">
    {interactive ? <button type="button" className={"avatar avatar-control avatar-color-"+hash%6+" "+brand}
      title="Выбрать фото отправителя. Правая кнопка — действия с фото." aria-label={"Выбрать фото для "+name}
      onClick={choose} onContextMenu={event=>{event.preventDefault();setMenu(value=>!value);}}>{content}</button>
      : <span className={"avatar avatar-color-"+hash%6+" "+brand} title={name}>{content}</span>}
    {menu && <span className="avatar-menu"><button type="button" className="button" onClick={choose}>Выбрать фото</button>
      {photo && <button type="button" className="button" onClick={()=>{save(null);setMenu(false);}}>Убрать фото</button>}</span>}
    {error && <span className="avatar-notice" role="status">{error}</span>}
  </span>;
}
