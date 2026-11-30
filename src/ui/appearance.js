const themeSelect = element("select");
themeSelect.id = "appTheme";
let themeStyles = new Map([["print", ""]]);
function applyTheme(key) {
  const path = themeStyles.get(key);
  let link = $("activeThemeCss");
  if (path) {
    if (!link) {
      link = document.createElement("link");
      link.id = "activeThemeCss";
      link.rel = "stylesheet";
      document.head.append(link);
    }
    if (link.getAttribute("href") !== path) link.href = path;
  } else link?.remove();
  document.documentElement.dataset.theme = themeSelect.value = key;
}
let themeSignature;
studioLifecycle.register("pluginsChanged", "appearance", ({ plugins }) => {
  const entries = [["print", "Типография", ""]];
  for (const item of plugins)
    if (item.enabled)
      for (const t of item.themes || [])
        entries.push([
          item.id + "--" + t.id,
          t.name,
          "/plugins/" + item.id + "/" + item.generation + "/" + t.css,
        ]);
  const signature = JSON.stringify(entries);
  if (signature === themeSignature) return;
  themeSignature = signature;
  themeStyles = new Map(entries.map(([k, , url]) => [k, url]));
  themeSelect.replaceChildren(
    ...entries.map(([key, title]) => new Option(title, key)),
  );
  const preferred = document.documentElement.dataset.preferredTheme;
  applyTheme(themeStyles.has(preferred) ? preferred : "print");
});
const themeLabel = element("label", "Тема приложения");
themeLabel.htmlFor = themeSelect.id;
const themeRow = element(
  "div",
  undefined,
  "app-setting-row appearance-setting",
);
themeRow.append(themeLabel, themeSelect);
updatesBody.prepend(themeRow);

themeSelect.onchange = guard(async () => {
  const root = document.documentElement;
  const previous = root.dataset.theme;
  const requested = themeSelect.value;
  applyTheme(requested);
  themeSelect.disabled = true;
  try {
    const save = window.pywebview?.api?.set_app_theme;
    if (save) await save(requested);
    root.dataset.preferredTheme = requested;
  } catch (error) {
    applyTheme(previous);
    throw error;
  } finally {
    themeSelect.disabled = false;
  }
});
