const colors = {
  bg:"Фон окна", nav:"Папки и вкладки", list:"Список писем", reader:"Панель чтения",
  panel:"Панели и диалоги", field:"Поля", line:"Разделители", "strong-line":"Активные рамки",
  text:"Основной текст", mid:"Дополнительный текст", muted:"Приглушённый текст",
  accent:"Акцент", "accent-text":"Текст на акценте", selection:"Выделение",
  hover:"Наведение", tint:"Разделитель при наведении", toolbar:"Верхняя панель",
};
const basePalettes = {
  light:{bg:"#f4f4f2",nav:"#eeefec",list:"#fafbf8",reader:"#fdfefa",panel:"#fdfefa",field:"#fbfcf8",line:"#dfe2dc","strong-line":"#c7ccc3",text:"#30352f",mid:"#62695f",muted:"#858d82",accent:"#637b6a","accent-text":"#fff",selection:"#e1eae2",hover:"#e9eee7",tint:"#9aaf9f",toolbar:"#f0f3ed"},
  dark:{bg:"#1a1b20",nav:"#202127",list:"#24252c",reader:"#282930",panel:"#303139",field:"#23242b",line:"#383a43","strong-line":"#505361",text:"#e9e9ee",mid:"#b7b9c5",muted:"#9295a5",accent:"#b4a7ed","accent-text":"#242033",selection:"#3a354e",hover:"#33343f",tint:"#8d81b6",toolbar:"#212229"}
};
function paletteFor(theme,tone) {
  const base = basePalettes[theme === "dark" ? "dark" : "light"];
  const tones = {
    light:{
      green:{bg:"#eff3ee",nav:"#e6eee3",list:"#f4f8ef",reader:"#fcfff7",panel:"#fcfff7",field:"#fcfff7",accent:"#427560",selection:"#d7e9db",hover:"#e3eddf",line:"#d5e0d0",toolbar:"#e9f1e4"},
      purple:{bg:"#e7e1f4",nav:"#e5dcf4",list:"#f3edfc",reader:"#fcf8ff",panel:"#fcf8ff",field:"#faf4ff",accent:"#8554b9",selection:"#d7c6ef",hover:"#e7d9f4",line:"#d0bfe3",text:"#362440",mid:"#66516e",muted:"#897391",toolbar:"#e9def6"}
    },
    dark:{
      green:{bg:"#18211f",nav:"#1e2926",list:"#24312c",reader:"#293730",panel:"#304137",field:"#202d27",accent:"#a1c6a9",selection:"#384e3f",hover:"#33463a",line:"#394b40",toolbar:"#202c27"},
      purple:{bg:"#211c2b",nav:"#292333",list:"#30283c",reader:"#352d42",panel:"#3b3249",field:"#282131",accent:"#c6a7ef",selection:"#4d3e61",hover:"#41354f",line:"#514260",toolbar:"#2a2335"}
    }
  };
  return {...base,...tones[theme]?.[tone]};
}
const storageKey = "appearance";
const defaults = { colors:{}, folders:"left", reader:"right", font:"system-ui", size:14, tone:"neutral", accent:"palette", css:"" };
const fonts = ["system-ui","Segoe UI","Arial","Georgia","Consolas"];
const sheet = new CSSStyleSheet();
document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
let design;
let systemAccent = "Highlight";
window.multipostDesktop?.systemAccent?.().then(color => { if (/^#[0-9a-f]{6}$/i.test(color)) { systemAccent = color; applyAppearance(); } }).catch(() => {});

function normalize(config) {
  const valid = config && typeof config === "object" ? config : defaults;
  const knownPreset = !valid.tone && ["#eee6d8","#f4f3f0","#eef3ec","#e5dcf4","#202127","#1b2431","#1e2926"].includes(valid.colors?.nav);
  const oldTone = ["#eef3ec","#1e2926"].includes(valid.colors?.nav) ? "green" : valid.colors?.nav === "#e5dcf4" ? "purple" : "neutral";
  return {
    gradient: valid.gradient !== false,
    tone: ["neutral","green","purple"].includes(valid.tone) ? valid.tone : oldTone,
    theme: ["light","dark"].includes(valid.theme) ? valid.theme : null,
    accent: ["palette","system"].includes(valid.accent) || /^#[0-9a-f]{6}$/i.test(valid.accent) ? valid.accent : "palette",
    folders: valid.folders === "right" ? "right" : "left",
    reader: ["left","right","bottom"].includes(valid.reader) ? valid.reader : "right",
    font: fonts.includes(valid.font) ? valid.font : defaults.font,
    size: Number.isInteger(valid.size) && valid.size >= 11 && valid.size <= 22 ? valid.size : 14,
    css: typeof valid.css === "string" ? valid.css.slice(0, 50000) : "",
    colors: Object.fromEntries(Object.keys(colors).flatMap(key => {
      const color = knownPreset ? undefined : valid.colors?.[key];
      return /^#[0-9a-f]{6}$/i.test(color) ? [[key,color]] : [];
    })),
  };
}

export function applyAppearance() {
  if (!design) {
    try { design = normalize(JSON.parse(localStorage.getItem("multipost." + storageKey))); }
    catch { design = normalize(null); }
  }
  const root = document.documentElement;
  root.dataset.gradient = String(design.gradient);
  root.dataset.folderSide = design.folders;
  root.dataset.readerSide = design.reader;
  const theme = root.dataset.theme === "dark" ? "dark" : "light";
  const overrides = !design.theme || design.theme === theme ? design.colors : {};
  const palette = Object.entries({...paletteFor(theme,design.tone),...overrides}).map(([name,value]) => `--${name}: ${value};`).join("");
  const accent = design.accent === "system" ? systemAccent : /^#[0-9a-f]{6}$/i.test(design.accent) ? design.accent : null;
  const accentCss = accent ? "--accent:"+accent+";--accent-text:#fff;--selection:color-mix(in srgb,"+accent+" 17%,var(--panel));--tint:"+accent+";" : "";
  sheet.replaceSync(`:root { ${palette} ${accentCss} font-family: "${design.font}", system-ui, sans-serif; } body {font-size:${design.size}px;}\n${design.css}`);
  document.dispatchEvent(new Event("multipost-appearance-changed"));
}

export function appearanceEditor({node,field,button,option,persist,download,preferences,updateView}) {
  const editor = node("section","appearance-editor");
  const presets = node("div","theme-presets");
  const themes = [
    {name:"Светлая",theme:"light",colors:paletteFor("light",design.tone)},
    {name:"Тёмная",theme:"dark",colors:paletteFor("dark",design.tone)},
  ];
  for (const preset of themes) {
    const card = button("",() => {
      design = normalize({...design,theme:preset.theme,colors:{}});
      preferences.theme = preset.theme;
      persist(storageKey,design);
      updateView();
    },"theme-preset");
    card.dataset.theme = preset.theme;
    card.setAttribute("aria-label",preset.name);
    card.setAttribute("aria-pressed",String(preferences.theme === preset.theme));
    const preview = node("span","theme-miniature");
    preview.style.backgroundColor = preset.colors.bg;
    const sidebar = node("i","mini-sidebar");
    const messages = node("i","mini-messages");
    const letter = node("i","mini-letter");
    sidebar.style.backgroundColor = preset.colors.selection;
    messages.style.borderColor = preset.colors.accent;
    preview.append(sidebar,messages,letter);
    card.append(preview,node("strong","",preset.name));
    presets.append(card);
  }
  const tones = node("section","tone-settings");
  tones.append(node("h3","","Тон интерфейса"),node("p","dialog-note","Окрашивает панели и фон. Акцентный цвет настраивается отдельно."));
  const toneOptions = node("div","tone-options");
  for (const [value,label] of [["neutral","Нейтральный"],["green","Зелёный"],["purple","Фиолетовый"]]) {
    const swatch = button(label,() => {
      design = normalize({...design,tone:value,colors:{}});
      persist(storageKey,design); updateView();
    },"button tone-option");
    swatch.dataset.tone = value;
    swatch.setAttribute("aria-pressed",String(design.tone === value));
    toneOptions.append(swatch);
  }
  tones.append(toneOptions);
  const accents = node("section","accent-settings");
  accents.append(node("h3","","Акцентный цвет"),node("p","dialog-note","Цвет основной кнопки, выделения и линии активной вкладки."));
  const accentSelect = node("select","chip");
  accentSelect.setAttribute("aria-label","Источник акцентного цвета");
  accentSelect.append(option("palette","Из выбранной палитры"),option("system","Следовать операционной системе"),option("custom","Свой цвет"));
  accentSelect.value = ["palette","system"].includes(design.accent) ? design.accent : "custom";
  const custom = node("input");
  custom.type = "color"; custom.setAttribute("aria-label","Свой акцентный цвет");
  custom.value = /^#[0-9a-f]{6}$/i.test(design.accent) ? design.accent : "#7465c4";
  custom.hidden = accentSelect.value !== "custom";
  accentSelect.onchange = () => {
    custom.hidden = accentSelect.value !== "custom";
    design.accent = accentSelect.value === "custom" ? custom.value : accentSelect.value;
    persist(storageKey,design); applyAppearance();
  };
  custom.oninput = () => { design.accent = custom.value; persist(storageKey,design); applyAppearance(); };
  const accentRow = node("div","controls");
  accentRow.append(accentSelect,custom);
  const swatches = node("div","accent-swatches");
  for (const [label,color] of [["Синий","#3278c7"],["Фиолетовый","#8055c9"],["Розовый","#be4c87"],["Красный","#bf4d50"],["Оранжевый","#ae642a"],["Зелёный","#36785c"],["Бирюзовый","#267d87"]]) {
    const swatch = button("",() => {
      design.accent = color; custom.value = color; custom.hidden = false; accentSelect.value = "custom";
      persist(storageKey,design); applyAppearance();
      for (const child of swatches.children) child.setAttribute("aria-pressed",String(child === swatch));
    },"accent-swatch");
    swatch.style.backgroundColor = color; swatch.title = label;
    swatch.setAttribute("aria-label",label+" акцент");
    swatch.setAttribute("aria-pressed",String(design.accent === color));
    swatches.append(swatch);
  }
  accents.append(accentRow,swatches);
  const gradient = node("input");
  gradient.type = "checkbox"; gradient.checked = design.gradient;
  gradient.onchange = () => { design.gradient = gradient.checked; persist(storageKey,design); applyAppearance(); };
  const gradientField = field("Мягкий градиент верхней панели",gradient);
  gradientField.classList.add("gradient-field");
  editor.append(presets,tones,accents,gradientField,node("h3","","Список сообщений"));
  const styles = node("div","message-style-options");
  for (const [value,label,description] of [["cards","Карточки","Отправитель, тема и ящик в отдельных строках"],["table","Компактная таблица","Тема, отправитель и дата в одной строке"]]) {
    const card = button("",() => { preferences.messageStyle = value; updateView(); },"message-style-option");
    card.setAttribute("aria-pressed",String((preferences.messageStyle || "cards") === value));
    const miniature = node("span","list-miniature " + value);
    for (let i=0;i<3;i++) miniature.append(node("i"));
    card.append(miniature,node("strong","",label),node("small","",description));
    styles.append(card);
  }
  const lines = node("select","chip");
  lines.setAttribute("aria-label","Количество строк в карточке");
  lines.append(option("2","Две строки"),option("3","Три строки"));
  lines.value = preferences.messageLines || "3";
  lines.onchange = () => { preferences.messageLines = lines.value; updateView(); };
  editor.append(styles,field("Количество строк в карточке",lines),node("h3","","Компоновка и текст"));
  const grid = node("div","appearance-grid");
  const save = () => { persist(storageKey,design); applyAppearance(); };
  function choice(key,label,choices) {
    const select = node("select","chip");
    select.append(...choices.map(([value,name]) => option(value,name)));
    select.value = design[key];
    select.onchange = () => { design[key] = select.value; save(); };
    grid.append(field(label,select));
  }
  choice("folders","Папки",[["left","Слева"],["right","Справа"]]);
  choice("reader","Чтение",[["left","Слева"],["right","Справа"],["bottom","Снизу"]]);
  choice("font","Шрифт",fonts.map(font => [font,font === "system-ui" ? "Системный" : font]));
  const size = node("input","chip");
  Object.assign(size,{type:"number",min:"11",max:"22",value:design.size});
  size.oninput = () => { if (size.validity.valid && size.value) { design.size = Number(size.value); save(); } };
  grid.append(field("Размер текста",size));
  for (const [key,label,min,max] of [["navWidth","Ширина папок",155,340],["listWidth","Ширина списка",260,570]]) {
    const input = node("input","chip");
    Object.assign(input,{type:"number",min,max,value:preferences[key]});
    input.onchange = () => {
      if (!input.validity.valid || !input.value) return;
      preferences[key] = Number(input.value);
      save();
      persist("view",preferences);
      document.documentElement.style.setProperty(key === "navWidth" ? "--nav-width" : "--list-width", input.value + "px");
    };
    grid.append(field(label,input));
  }
  const advanced = node("details","appearance-advanced");
  advanced.append(node("summary","","Тонкая настройка цветов и CSS"));
  const paletteGrid = node("div","appearance-grid");
  for (const [key,label] of Object.entries(colors)) {
    const color = node("input");
    color.type = "color";
    const fallback = getComputedStyle(document.documentElement).getPropertyValue("--" + key).trim().slice(0,7);
    color.value = design.colors[key] ?? (/^#[0-9a-f]{6}$/i.test(fallback) ? fallback : "#ffffff");
    color.oninput = () => { design.colors[key] = color.value; save(); };
    paletteGrid.append(field(label,color));
  }
  const css = node("textarea","appearance-css");
  css.rows = 7;
  css.maxLength = 50000;
  css.value = design.css;
  css.placeholder = ".tab { border-radius: 0; }";
  const actions = node("div","controls");
  const notice = node("p","dialog-note");
  notice.setAttribute("role","status");
  const input = node("input");
  Object.assign(input,{type:"file",accept:".json,application/json",hidden:true});
  function resetEditor() {
    const replacement = appearanceEditor({node,field,button,option,persist,download,preferences,updateView});
    editor.replaceWith(replacement);
  }
  input.onchange = async () => {
    try {
      const file = input.files[0];
      if (!file) return;
      if (file.size > 400000) throw Error();
      const preset = JSON.parse(await file.text());
      if (preset.version !== 1 || !preset.appearance || typeof preset.appearance !== "object") throw Error();
      design = normalize(preset.appearance);
      const view = preset.view ?? {};
      if (["dark","light"].includes(view.theme)) preferences.theme = view.theme;
      for (const key of ["nav","preview","compact"]) {
        if (typeof view[key] === "boolean") preferences[key] = view[key];
      }
      if (["cards","table"].includes(view.messageStyle)) preferences.messageStyle = view.messageStyle;
      if (["2","3"].includes(view.messageLines)) preferences.messageLines = view.messageLines;
      for (const [key,min,max] of [["navWidth",155,340],["listWidth",260,570]]) {
        if (Number.isInteger(view[key]) && view[key] >= min && view[key] <= max) preferences[key] = view[key];
      }
      save();
      updateView();
    } catch { notice.textContent = "Не удалось открыть пресет Конверта."; }
    finally { input.value = ""; }
  };
  actions.append(button("Применить CSS",() => { design.css = css.value; save(); notice.textContent = "CSS применён."; }),
    button("Экспорт",() => download(new Blob([JSON.stringify({version:1,appearance:design,view:preferences},null,2)],{type:"application/json"}),"multipost-appearance.json")),
    button("Импорт",() => input.click()),button("Сбросить",() => { design = normalize(null); save(); resetEditor(); }));
  advanced.append(paletteGrid,field("Пользовательский CSS",css),button("Применить CSS",() => { design.css = css.value; save(); notice.textContent = "CSS применён."; }));
  actions.firstElementChild.remove();
  editor.append(grid,advanced,actions,notice,input);
  return editor;
}

document.addEventListener("keydown",event => {
  if (!event.ctrlKey || !event.shiftKey || event.code !== "F12") return;
  event.preventDefault();
  design = normalize(null);
  localStorage.removeItem("multipost." + storageKey);
  location.reload();
});
