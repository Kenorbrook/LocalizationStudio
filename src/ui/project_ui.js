// Project navigation and connection state; preserve editors during live polling.
const style = element("style");
style.textContent = `[hidden]{display:none!important}.project-actions{display:flex;gap:16px;margin:26px 0}.project-actions button{padding:26px;flex:1;text-align:left;font-size:18px}.project-actions small{display:block;font-size:12px;color:var(--muted);margin-top:9px}.spinner{display:inline-block;width:13px;height:13px;border:2px solid #33594b;border-top-color:var(--accent);border-radius:50%;animation:spin 1s linear infinite;margin-right:8px;vertical-align:middle}@keyframes spin{to{transform:rotate(360deg)}}#projectActivity{margin:15px 0;min-height:22px}#projectSummary{line-height:1.9}#projectBack{margin-bottom:18px}#mcpStatus{white-space:pre-line}`;
document.head.append(style);
const center = document.querySelector(".center");
const textPane = element("div");
textPane.id = "textPane";
for (const selector of [".toolbar", ".pagination", "#rows"])
  textPane.append(center.querySelector(selector));
center.append(textPane);
const back = element("button", "← Проект");
back.id = "projectBack";
const projectNav = element("div");
projectNav.id = "projectNav";
projectNav.append(back);
center.prepend(projectNav);
style.textContent +=
  "#projectNav{position:sticky;top:-24px;z-index:20;background:var(--bg);margin:-24px -28px 18px;padding:12px 28px;border-bottom:1px solid var(--line)}#projectNav #projectBack{margin-bottom:0}";
const home = element("div");
home.id = "projectHome";
const activity = element("div");
activity.id = "projectActivity";
$("stats").before(activity);
const summary = element("div", undefined, "sub");
summary.id = "projectSummary";
home.append(summary);
const choices = element("div", undefined, "project-actions");
const all = element("button", "Просмотр всего текста");
all.id = "viewAll";
all.append(element("small", "Все файлы, блоки и сохранённые переводы"));
const queue = element("button", "Процесс перевода");
queue.id = "viewQueue";
queue.append(element("small", "Очередь будущих строк и история результатов"));
choices.append(all, queue);
home.append(choices);
const projectTools = element("div", undefined, "flex wrap");
projectTools.append($("errorsButton"), proposalsButton);
home.append(projectTools);
center.append(home);
const mcpStatus = element("p", "MCP не подключён", "sub");
mcpStatus.id = "mcpStatus";
$("mcpButton").before(mcpStatus);
const projectPulse = element("div", undefined, "sub");
projectPulse.id = "projectPulse";
$("projects").after(projectPulse);
let activityVersion = "",
  pulseVersion = "";
const localConnection = (() => {
  let pending = false;
  function show(value) {
    const connection = $("connection");
    connection.hidden = true;
    connection.dataset.ollama = value.online ? "online" : "offline";
  }
  async function refresh() {
    if (pending) return;
    pending = true;
    try {
      show(await request("local-status"));
    } catch {
      // The regular application refresh reports a disconnected Studio server.
    } finally {
      pending = false;
    }
  }
  studioLifecycle.register("localModels", "connectionHealth", show);
  window.addEventListener("DOMContentLoaded", () =>
    setInterval(refresh, 30000),
  );
  return { refresh };
})();
studioLifecycle.register("mcpInfo", "connectionStatus", () => {
  $("infoContent").prepend(element("p", mcpStatus.textContent));
});
function showView(mode) {
  studioState.viewMode = mode;
  home.hidden = mode !== "home";
  textPane.hidden = ["home", "errors", "plugins"].includes(mode);
  back.hidden = mode === "home";
  projectNav.hidden = mode === "home";
  $("files").hidden = mode !== "text";
  $("files").previousElementSibling.hidden = mode !== "text";
  textPane.querySelector(".toolbar").hidden = mode !== "text";
  textPane
    .querySelector(".pagination")
    .querySelectorAll("button")
    .forEach(
      (b) =>
        (b.hidden = mode === "queue" && studioState.processTab !== "history"),
    );
  if (studioState.snapshot) updateProjectScreen();
  studioLifecycle.notify("navigate", { mode });
}
function updateProjectScreen() {
  const p = studioState.snapshot.projects.find(
    (p) => p.id == studioState.project,
  );
  const active = !!p?.active;
  projectActivityIndicator.hidden = !active;
  if (active)
    $("projects").setAttribute("aria-describedby", projectActivityIndicator.id);
  else $("projects").removeAttribute("aria-describedby");
  const waitingForApi =
    studioState.job?.state === "running" && !!studioState.job.retry_at;
  const av = JSON.stringify([
    studioState.project,
    active,
    studioState.job?.state,
    waitingForApi,
  ]);
  if (av !== activityVersion) {
    activity.replaceChildren();
    if (active) activity.append(element("span", undefined, "spinner"));
    activity.append(
      element(
        "span",
        waitingForApi
          ? "Ожидание API"
          : active
            ? "Перевод или проверка выполняется"
            : ["paused", "held"].includes(studioState.job?.state)
              ? "Задача на паузе"
              : "Нет работающих задач",
      ),
    );
    activityVersion = av;
  }
  const names = studioState.snapshot.projects
    .filter((p) => p.active)
    .map((p) => p.name);
  const pv = JSON.stringify(names);
  if (pv !== pulseVersion) {
    projectPulse.replaceChildren();
    if (names.length)
      projectPulse.append(
        element("span", undefined, "spinner"),
        element("span", "Работает: " + names.join(", ")),
      );
    pulseVersion = pv;
  }
  const counts = studioState.snapshot.counts;
  const total = Object.values(counts).reduce((a, b) => a + b, 0);
  setText(
    summary,
    `${countLabel(total, "строка", "строки", "строк")} · ${countLabel(studioState.snapshot.files.length, "файл", "файла", "файлов")}`,
  );
  setText("errorsButton", "Ошибки · " + (studioState.snapshot.errors || 0));
  if (studioState.viewMode === "home") {
    setText("fileTitle", p?.name || "Откройте проект");
    setText(
      "description",
      "Выберите просмотр всего текста или текущей очереди",
    );
    setText("breadcrumb", "ПРОЕКТ");
  }
  if (studioState.viewMode === "errors") {
    setText("fileTitle", "Ошибки этого проекта");
    setText(
      "description",
      "Повторы добавляются отдельными очередями. Закрытие формы повтора возвращает к списку ошибок.",
    );
    setText("breadcrumb", (p?.name || "") + " / ОШИБКИ");
  }
  if (studioState.viewMode === "queue") {
    setText("fileTitle", "Процесс перевода");
    setText(
      "description",
      studioState.processTab === "history"
        ? "Недавние переведённые фразы. Ограничения влияют только на показ в этом окне."
        : "Следующие записи очереди. Готовые фразы доступны во вкладке «История».",
    );
    setText("breadcrumb", (p?.name || "") + " / ПРОЦЕСС");
  }
  if (studioState.viewMode === "flags") {
    setText(
      "fileTitle",
      studioState.markKind === "bad" ? "Брак" : "Ручная проверка",
    );
    setText(
      "description",
      "Помеченные строки этого проекта. Редактура разрешена; пометки снимаются только вручную.",
    );
    setText("breadcrumb", (p?.name || "") + " / ПОМЕТКИ");
  }
  if (studioState.viewMode === "preserved") {
    setText("fileTitle", "Сохранено без перевода");
    setText(
      "description",
      "Символы, паузы и намеренно оставленный другой язык. Причина указана у каждой строки; обычная очередь и редактура их пропускают.",
    );
    setText("breadcrumb", (p?.name || "") + " / ОРИГИНАЛ");
  }
  if (studioState.viewMode === "text") {
    const f = studioState.snapshot.files.find((f) => f.id === studioState.file);
    if (f) {
      setText("fileTitle", f.path.split(/[\\/]/).pop());
      setText(
        "description",
        f.total +
          " строк · " +
          f.kind +
          " · правки сохраняются в базе приложения",
      );
      setText("breadcrumb", (p?.name || "") + " / ТЕКСТ");
    }
  }
}
all.onclick = guard(async () => {
  showView("text");
  await loadRows();
});
queue.onclick = guard(async () => {
  showView("queue");
  await loadRows();
});
back.onclick = guard(async () => {
  if (studioState.dirty.size)
    throw Error("Сохраните или отмените правки перед выходом");
  showView("home");
});
$("files").addEventListener("click", () => showView("text"), true);
studioLifecycle.register("projectNavigation", "projectHome", () =>
  showView("home"),
);
let connectionVersion = "";
studioLifecycle.register(
  "refresh",
  "projectRefresh",
  async ({ initial, previousProject: oldProject }) => {
    updateProjectScreen();
    const connections = await request("connections");
    const version = JSON.stringify(connections);
    studioState.connectionSnapshot = connections.mcp;
    if (version !== connectionVersion) {
      const message = connections.mcp.length
        ? connections.mcp
            .map(
              (c) =>
                `● Подключён: ${c.client}${c.version ? " " + c.version : ""}\nMCP: stdio · без сетевого порта`,
            )
            .join("\n")
        : "MCP не подключён";
      setText(mcpStatus, message + "\nПриложение: " + connections.application);
      connectionVersion = version;
    }
  },
);
showView("home");
const characters = element("button", "Правила для персонажей…");
projectTools.append(characters);
const profileDialog = element("dialog");
profileDialog.id = "speakerDialog";
profileDialog.append(element("h1", "Правила для персонажей"));
const profileList = element("div");
profileDialog.append(profileList);
const profileActions = element("div", undefined, "flex wrap");
const addProfile = element("button", "+ Добавить персонажа"),
  saveProfiles = element("button", "Сохранить профили", "primary"),
  closeProfiles = element("button", "Закрыть");
profileActions.append(addProfile, saveProfiles, closeProfiles);
profileDialog.append(profileActions);
document.body.append(profileDialog);
function profileCard(id = "", profile = {}) {
  const card = element("div", undefined, "error");
  const fields = [
    ["id", "Имя говорящего в исходном тексте", id],
    ["name", "Имя", profile.name],
    ["kind", "Тип реплик", profile.kind],
    [
      "self_reference_gender",
      "Род, когда персонаж говорит о себе",
      profile.self_reference_gender,
    ],
    [
      "reference_gender",
      "Род, когда о нём говорят другие",
      profile.reference_gender,
    ],
    ["notes", "Обращения и манера речи", profile.notes],
  ];
  for (const [key, label, value] of fields) {
    card.append(element("label", label));
    const choices =
      key === "kind"
        ? [
            ["", "Не указан"],
            ["dialogue", "Диалог"],
            ["thought", "Мысли"],
            ["narrator", "Рассказчик"],
            ["unknown", "Неизвестно"],
          ]
        : key.endsWith("_gender")
          ? [
              ["", "Не указан"],
              ["мужской", "Мужской"],
              ["женский", "Женский"],
            ]
          : null;
    const input = element(choices ? "select" : "input");
    if (choices) {
      if (value && !choices.some(([id]) => id === value))
        choices.push([value, value]);
      for (const [id, text] of choices) {
        const option = element("option", text);
        option.value = id;
        input.append(option);
      }
    }
    input.dataset.field = key;
    input.value = value || "";
    card.append(input);
  }
  const remove = element("button", "Удалить профиль");
  remove.onclick = () => card.remove();
  card.append(remove);
  profileList.append(card);
}
characters.onclick = guard(async () => {
  await refresh();
  const p = studioState.snapshot.projects.find(
    (p) => p.id == studioState.project,
  );
  const profiles = JSON.parse(p.settings || "{}").speaker_profiles || {};
  profileList.replaceChildren();
  Object.entries(profiles).forEach(([id, p]) => profileCard(id, p));
  profileDialog.showModal();
});
addProfile.onclick = () => profileCard();
closeProfiles.onclick = () => profileDialog.close();
saveProfiles.onclick = guard(async () => {
  const profiles = {};
  for (const card of profileList.children) {
    const values = {};
    card
      .querySelectorAll("input,select")
      .forEach((i) => (values[i.dataset.field] = i.value.trim()));
    const id = values.id;
    delete values.id;
    if (!id) throw Error("Укажите имя говорящего для каждой записи");
    if (profiles[id]) throw Error("Идентификатор повторяется: " + id);
    profiles[id] = values;
  }
  await request("speaker-profiles", { project: studioState.project, profiles });
  profileDialog.close();
  await refresh();
  toast("Правила сохранены");
});

// One primary action; secondary operations stay available in named submenus.
const right = document.querySelector(".right");
const originalControls = $("pause").parentElement;
const mainAction = element("button", "Перевести оставшееся", "full primary");
mainAction.id = "mainAction";
const actionHint = element("p", undefined, "sub");
actionHint.id = "actionHint";
const activeSettings = element("p", undefined, "sub");
activeSettings.id = "activeSettings";
const taskMenu = element("details");
taskMenu.id = "taskMenu";
taskMenu.append(
  element("summary", "Действия с задачей"),
  $("cancel"),
  $("retry"),
);
originalControls.before(mainAction, actionHint, activeSettings, taskMenu);
originalControls.hidden = true;
const translateButton = right.querySelector('[data-stage="translate"]');
translateButton.hidden = true;
const settingsTitle = right.querySelector("h2");
const settingsMenu = element("details");
settingsMenu.id = "translationSettings";
settingsMenu.append(element("summary", "Настройки нового запуска"));
settingsTitle.before(settingsMenu);
let settingNode = settingsTitle.nextSibling;
while (settingNode && settingNode !== translateButton) {
  const next = settingNode.nextSibling;
  settingsMenu.append(settingNode);
  settingNode = next;
}
settingsTitle.remove();
const reviewMenu = element("details");
reviewMenu.id = "reviewMenu";
reviewMenu.append(element("summary", "Редактура и проверка"));
const reviewHint = element("p", undefined, "sub");
reviewHint.id = "reviewHint";
reviewMenu.append(
  reviewHint,
  right.querySelector('[data-stage="review"]'),
  right.querySelector('[data-stage="cloud"]'),
);
const cloudConnection = $("endpoint").closest("details");
const cloudAdvanced = element("details");
cloudAdvanced.id = "cloudAdvanced";
cloudAdvanced.append(element("summary", "Дополнительно: облачные модели"));
const cloudEnabled = element("input");
cloudEnabled.type = "checkbox";
cloudEnabled.id = "cloud_enabled";
cloudEnabled.style.width = "auto";
const cloudEnabledLabel = element("label");
cloudEnabledLabel.append(
  cloudEnabled,
  document.createTextNode(" Использовать облачные модели в этом проекте"),
);
cloudAdvanced.append(cloudEnabledLabel, cloudConnection, $("saveSettings"));
settingsMenu.before(cloudAdvanced);
const cloudReviewButton = reviewMenu.querySelector('[data-stage="cloud"]');
function updateCloudAvailability() {
  const enabled = cloudEnabled.checked;
  const option = $("provider").querySelector('option[value="cloud"]');
  option.hidden = !enabled;
  option.disabled = !enabled;
  cloudConnection.hidden = !enabled;
  cloudReviewButton.hidden = !enabled;
  if (!enabled && $("provider").value === "cloud") {
    $("provider").value = "local";
    $("provider").dispatchEvent(new Event("change"));
  }
  studioLifecycle.notify("executionOptionsChanged");
}
cloudEnabled.onchange = updateCloudAvailability;
studioLifecycle.register("settings", "cloudOptIn", () => ({
  cloud_enabled: cloudEnabled.checked,
}));
let cloudProject = 0;
studioLifecycle.register("refresh", "cloudOptIn", () => {
  if (cloudProject !== studioState.project) {
    cloudProject = studioState.project;
    const project = studioState.snapshot.projects.find(
      (p) => p.id === cloudProject,
    );
    cloudEnabled.checked =
      JSON.parse(project?.settings || "{}").cloud_enabled === true;
  }
  updateCloudAvailability();
});
updateCloudAvailability();
settingsMenu.before(reviewMenu);
setText(right.querySelector('[data-stage="review"]'), "Литературная редакция");
setText(right.querySelector('[data-stage="cloud"]'), "Облачная проверка");
mainAction.onclick = guard(async () => {
  const job = studioState.job;
  if (job?.state === "held") {
    await request("control", {
      id: job.id,
      mode: "resume",
      preserve_project_settings: true,
    });
    await refresh();
  } else if (job?.state === "paused") await $("resume").onclick();
  else if (job?.state === "running") await $("pause").onclick();
  else if (job?.state !== "queued")
    await (await getProjectQueues()).open(false, null, "translate");
});
function updateTaskActions() {
  const active =
    !!studioState.job &&
    ["running", "queued", "paused", "held"].includes(studioState.job.state);
  const stageName =
    {
      translate: "перевод",
      review: "редактуру",
      cloud: "облачную проверку",
      analyze: "анализ проекта",
    }[studioState.job?.stage] || "задачу";
  const primary = ["paused", "held"].includes(studioState.job?.state)
    ? "Продолжить " + stageName
    : studioState.job?.state === "running"
      ? "Приостановить " + stageName
      : studioState.job?.state === "queued"
        ? "Запуск задачи…"
        : "Перевести оставшееся";
  setText(mainAction, primary);
  mainAction.disabled =
    studioState.job?.state === "queued" ||
    (!active && !(studioState.snapshot?.counts.empty || 0));
  setText(
    actionHint,
    ["paused", "held"].includes(studioState.job?.state)
      ? JSON.parse(studioState.job.settings || "{}")._retry_origin ||
        studioState.job.state === "held"
        ? "Продолжит эту очередь с её сохранённой моделью и параметрами."
        : "Начнёт новый отсчёт по параметрам следующего продолжения. Число соседних фраз берётся из настроек ниже."
      : studioState.job?.state === "running"
        ? "Приостановит задачу после текущего запроса."
        : studioState.job?.state === "queued"
          ? "Обработчик запускается."
          : !(studioState.snapshot?.counts.empty || 0)
            ? "В проекте нет строк без перевода."
            : "Создаст новую задачу для строк без перевода.",
  );
  const savedJob = active ? JSON.parse(studioState.job.settings || "{}") : {};
  const currentSettings = active
    ? savedJob
    : Object.fromEntries(
        [
          "model",
          "cloud_model",
          "cloud_connection",
          "mcp_model_hint",
          "source_language",
          "target_language",
          "context_before",
          "context_after",
        ].map((id) => [id, $(id)?.value]),
      );
  const provider = active ? studioState.job.provider : $("provider").value;
  const model =
    provider === "cloud"
      ? currentSettings.cloud_model
      : provider === "mcp"
        ? currentSettings.mcp_model_hint
        : currentSettings.model;
  activeSettings.dataset.fullDescription =
    (active ? "Текущая задача: " : "Новый запуск: ") +
    (model || "модель не выбрана") +
    " · " +
    (currentSettings.source_language || "English") +
    " → " +
    (currentSettings.target_language || "Russian") +
    " · соседей: " +
    (currentSettings.context_before ?? (active ? 4 : 12)) +
    " до / " +
    (currentSettings.context_after ?? (active ? 4 : 8)) +
    " после";
  const executor =
    provider === "cloud"
      ? "API-ключ «" + apiConnectionName(currentSettings.cloud_connection) + "»"
      : provider === "mcp"
        ? "MCP"
        : "Локально";
  setText(activeSettings, `${executor} · ${model || "модель не выбрана"}`);
  $("cancel").hidden = !active;
  $("retry").disabled = active || !(studioState.snapshot?.errors || 0);
  const review = right.querySelector('[data-stage="review"]');
  const cloud = right.querySelector('[data-stage="cloud"]');
  review.disabled = active || !(studioState.snapshot?.counts.translated || 0);
  cloud.disabled =
    active ||
    !(
      (studioState.snapshot?.counts.translated || 0) +
      (studioState.snapshot?.counts.edited || 0)
    );
  setText(
    reviewHint,
    active
      ? "Сначала завершите или отмените текущую задачу."
      : "Проверка запускается отдельно для уже переведённых строк.",
  );
}
studioLifecycle.register(
  "refresh",
  "actionsRefresh",
  async ({ initial, previousProject: oldProject }) => {
    updateTaskActions();
  },
);
settingsMenu.addEventListener("input", updateTaskActions);
settingsMenu.addEventListener("change", updateTaskActions);

// Ollama metadata is local. Parameter count is a size metric, not a quality score.
let modelInventory = [];
const modelSortLabel = element("label", "Сортировка моделей");
const modelSort = element("select");
modelSort.id = "model_sort";
for (const [value, label] of [
  ["name", "По имени"],
  ["parameters", "По числу параметров"],
  ["size", "По размеру на диске"],
  ["modified", "По дате изменения (новые сверху)"],
]) {
  const option = element("option", label);
  option.value = value;
  modelSort.append(option);
}
const modelInfo = element("p", undefined, "sub");
modelInfo.id = "modelInfo";
$("model").after(modelSortLabel, modelSort, modelInfo);
if (studioState.snapshot) updateTaskActions();
function parameterCount(value) {
  const match = String(value || "").match(/([\d.]+)\s*([BKM])/i);
  return match
    ? Number(match[1]) *
        ({ B: 1e9, M: 1e6, K: 1e3 }[match[2].toUpperCase()] || 1)
    : 0;
}
function applyModelList(inventory, preferredName = $("model").value) {
  modelInventory = inventory;
  const current = preferredName;
  const groups = new Map();
  for (const model of inventory) {
    const key = model.digest || model.name;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(model);
  }
  const representatives = [...groups.values()].map((group) => {
    const preferred =
      group.find((m) => m.name === current) ||
      group.find((m) => m.name === "qwen3:4b") ||
      [...group].sort((a, b) => a.name.localeCompare(b.name))[0];
    return { ...preferred, aliases: group.map((m) => m.name) };
  });
  representatives.sort((a, b) => {
    const byName = a.name.localeCompare(b.name);
    if (modelSort.value === "parameters")
      return (
        parameterCount(b.details?.parameter_size) -
          parameterCount(a.details?.parameter_size) || byName
      );
    if (modelSort.value === "size")
      return (b.size || 0) - (a.size || 0) || byName;
    if (modelSort.value === "modified")
      return (
        (Date.parse(b.modified_at) || 0) - (Date.parse(a.modified_at) || 0) ||
        byName
      );
    return byName;
  });
  $("model").replaceChildren(
    ...representatives.map((m) => {
      const option = element(
        "option",
        m.name +
          (m.details?.parameter_size ? " · " + m.details.parameter_size : "") +
          (m.aliases.length > 1 ? ` · ${m.aliases.length} имени` : ""),
      );
      option.value = m.name;
      return option;
    }),
  );
  if (representatives.some((m) => m.name === current))
    $("model").value = current;
  updateModelInfo();
  updateTaskActions();
}
function updateModelInfo() {
  const selected = modelInventory.find((m) => m.name === $("model").value);
  if (!selected) {
    setText(modelInfo, "");
    return;
  }
  const aliases = modelInventory
    .filter((m) => m.digest && m.digest === selected.digest)
    .map((m) => m.name);
  let text =
    (selected.size ? (selected.size / 1024 ** 3).toFixed(1) + " ГиБ · " : "") +
    (selected.details?.quantization_level || "");
  if (selected.modified_at)
    text +=
      " · Изменена локально: " +
      new Date(selected.modified_at).toLocaleDateString("ru-RU");
  if (aliases.length > 1)
    text += "\nОдна модель под именами: " + aliases.join(", ");
  text +=
    "\nЧисло параметров не является оценкой качества перевода. Дата изменения не является датой выпуска.";
  setText(modelInfo, text);
}
modelSort.onchange = () => applyModelList(modelInventory);
$("model").addEventListener("change", updateModelInfo);
const savedLoadSettings = loadSettings;
loadSettings = function (p) {
  savedLoadSettings(p);
  if (modelInventory.length)
    applyModelList(
      modelInventory,
      JSON.parse(p.settings || "{}").model || $("model").value,
    );
};

// Removing a project from the picker never removes its corpus or jobs.
const archiveMenu = element("dialog");
archiveMenu.id = "projectManager";
archiveMenu.setAttribute("aria-labelledby", "projectManagerTitle");
const hideProject = element("button", "Архивировать выбранный проект");
hideProject.id = "hideProject";
const hiddenProjects = element("button", "Открыть архив проектов");
hiddenProjects.id = "hiddenProjects";
document.body.append(archiveMenu);
async function selectRestoredProject(pid) {
  await switchProject(pid);
}
hideProject.onclick = guard(async () => {
  if (!studioState.project) throw Error("Нет выбранного проекта");
  if (studioState.dirty.size)
    throw Error("Сохраните или отмените правки перед архивированием");
  await request("hide-project", { project: studioState.project });
  await selectRestoredProject(0);
  toast("Проект архивирован");
});
hiddenProjects.onclick = guard(async () => {
  const lists = await Promise.all([
    request("hidden-projects"),
    request("completed-projects"),
  ]);
  const list = lists
    .flat()
    .sort(
      (a, b) =>
        (b.archived_at || 0) - (a.archived_at || 0) ||
        a.name.localeCompare(b.name, "ru"),
    );
  $("infoTitle").textContent = "Архив проектов";
  const cards = element("div", undefined, "project-archive-list");
  for (const p of list) {
    const card = element("article", undefined, "project-archive-card");
    const restore = element("button", "Вернуть в список");
    restore.dataset.restoreProject = p.id;
    restore.disabled = !!p.deleting;
    restore.onclick = guard(async () => {
      if (studioState.dirty.size) throw Error("Сохраните или отмените правки");
      await request("restore-project", { project: p.id });
      $("infoDialog").close();
      await selectRestoredProject(p.id);
      toast("Проект восстановлен с сохранённым прогрессом");
    });
    const remove = element("button", "Удалить из программы");
    remove.className = "archive-remove";
    remove.onclick = guard(() => confirmProjectDeletion(p));
    const details = element("div", undefined, "archive-card-details");
    const date = p.archived_at ? new Date(p.archived_at * 1000) : null;
    const time = date
      ? element("time", date.toLocaleDateString("ru-RU"))
      : element("span", "Дата архивации неизвестна");
    if (date) {
      time.dateTime = date.toISOString();
      time.title = date.toLocaleString("ru-RU");
    }
    const meta = element("div", undefined, "archive-card-meta sub");
    meta.append(time);
    const status = p.deleting
      ? "Удаление не завершено"
      : p.active
        ? "Задача работает"
        : p.completed
          ? "Перевод завершён"
          : "";
    if (status) meta.append(element("span", status));
    details.append(
      element("h2", p.name),
      meta,
      element("p", p.root, "archive-path sub"),
    );
    const actions = element("div", undefined, "archive-card-actions");
    actions.append(restore, remove);
    card.append(details, archiveCommentEditor(p), actions);
    cards.append(card);
  }
  if (!list.length) cards.append(element("p", "Архив пуст", "sub"));
  $("infoContent").replaceChildren(cards);
  $("infoDialog").showModal();
  $("infoContent").scrollTop = 0;
});
function archiveCommentEditor(project) {
  const section = element("section", undefined, "archive-comment");
  const note = element("p", undefined, "archive-note");
  const edit = element("button", undefined, "archive-comment-edit");
  const form = element("form", undefined, "archive-comment-form");
  const label = element("label", "Комментарий");
  const text = element("textarea");
  text.id = `archiveComment${project.id}`;
  text.rows = 3;
  text.maxLength = 4000;
  label.htmlFor = text.id;
  const actions = element("div", undefined, "archive-card-actions");
  const save = element("button", "Сохранить");
  save.className = "primary";
  const cancel = element("button", "Отмена");
  cancel.type = "button";
  const feedback = element("p", undefined, "archive-comment-error");
  feedback.setAttribute("role", "alert");
  feedback.hidden = true;
  actions.append(save, cancel);
  form.append(label, text, feedback, actions);
  section.append(note, edit, form);
  let comment = project.archive_comment || "";
  function showEditor(open) {
    form.hidden = !open;
    edit.hidden = open || !!project.deleting;
    note.hidden = open || !comment;
    setText(note, comment);
    setText(edit, comment ? "Изменить комментарий" : "Добавить комментарий");
    if (!open) feedback.hidden = true;
  }
  edit.onclick = () => {
    text.value = comment;
    showEditor(true);
    text.focus();
  };
  cancel.onclick = () => {
    showEditor(false);
    edit.focus();
  };
  form.onsubmit = async (event) => {
    event.preventDefault();
    save.disabled = cancel.disabled = text.readOnly = true;
    feedback.hidden = true;
    try {
      const result = await request("archive-project-comment", {
        project: project.id,
        comment: text.value,
      });
      comment = result.comment;
      showEditor(false);
      edit.focus();
    } catch (error) {
      setText(feedback, error.message);
      feedback.hidden = false;
    } finally {
      save.disabled = cancel.disabled = text.readOnly = false;
    }
  };
  showEditor(false);
  return section;
}
studioLifecycle.register(
  "refresh",
  "archiveRefresh",
  async ({ initial, previousProject: oldProject }) => {
    hideProject.disabled = !studioState.project;
  },
);

const completeProject = element("button", "Перенести в завершённые");
completeProject.id = "completeProject";
const deleteProject = element("button", "Удалить проект из программы");
deleteProject.id = "deleteProject";
deleteProject.style.color = "var(--red)";
completeProject.onclick = guard(async () => {
  if (studioState.dirty.size) throw Error("Сохраните или отмените правки");
  await request("complete-project", { project: studioState.project });
  await selectRestoredProject(0);
  toast("Проект перенесён в завершённые; данные сохранены");
});
function confirmProjectDeletion(p) {
  if (studioState.dirty.size) throw Error("Сохраните или отмените правки");
  $("infoTitle").textContent = "Удалить проект «" + p.name + "»?";
  $("infoContent").replaceChildren(
    element("p", p.root),
    element(
      "p",
      "Приложение остановит задачи и удалит переводы, историю, настройки и свою скрытую папку .localization-studio. Файлы игры сохранятся. Чтобы оставить прогресс, архивируйте проект.",
    ),
    element("p", "После повторного добавления проект будет создан заново."),
  );
  const confirm = element("button", "Удалить и остановить задачи");
  confirm.id = "confirmDeleteProject";
  confirm.style.color = "var(--red)";
  confirm.onclick = guard(async () => {
    confirm.disabled = true;
    try {
      await request("delete-project", { project: p.id });
      $("infoDialog").close();
      await selectRestoredProject(0);
      toast("Проект удалён из программы; его задачи остановлены");
    } finally {
      confirm.disabled = false;
    }
  });
  $("infoContent").append(confirm);
  if (!$("infoDialog").open) $("infoDialog").showModal();
  $("infoContent").scrollTop = 0;
}
deleteProject.onclick = guard(async () => {
  const p = studioState.snapshot.projects.find(
    (p) => p.id === studioState.project,
  );
  if (!p) throw Error("Выберите проект");
  confirmProjectDeletion(p);
});
studioLifecycle.register(
  "refresh",
  "lifecycleRefresh",
  async ({ initial, previousProject: oldProject }) => {
    deleteProject.disabled = !studioState.project;
    completeProject.disabled =
      !studioState.project ||
      !!studioState.snapshot?.counts?.empty ||
      !studioState.snapshot?.files?.length;
    if (!initial && oldProject && oldProject !== studioState.project) {
      showView("home");
    }
  },
);

// Project lifecycle actions belong in a dialog, never between the picker and its files.
const projectPicker = element("div", undefined, "project-picker");
projectPicker.id = "projectPicker";
$("projects").before(projectPicker);
const projectActivityIndicator = element(
  "span",
  "В проекте есть активная задача",
  "project-status-dot",
);
projectActivityIndicator.id = "projectActivityIndicator";
projectActivityIndicator.hidden = true;
const manageProjects = element("button", "Архив и управление");
manageProjects.id = "projectArchiveMenu";
manageProjects.title = "Управление проектами";
manageProjects.setAttribute("aria-label", "Управление проектами");
projectPicker.append(projectActivityIndicator, $("projects"));
const managerHeader = element("div", undefined, "project-manager-header");
const managerTitle = element("h1", "Управление проектами");
managerTitle.id = "projectManagerTitle";
const managerClose = element("button", "×");
managerClose.id = "projectManagerClose";
managerClose.setAttribute("aria-label", "Закрыть управление проектами");
managerClose.onclick = () => archiveMenu.close();
managerHeader.append(managerTitle, managerClose);
const managerBody = element("div");
managerBody.id = "projectManagerBody";
const managerProject = element("div", undefined, "manager-project");
managerProject.append(element("div", "Выбранный проект", "sub"));
const managerName = element("strong");
managerName.id = "managedProjectName";
const managerPath = element("p", undefined, "sub");
managerPath.id = "managedProjectPath";
managerProject.append(managerName, managerPath);
managerBody.append(managerProject);
function managementGroup(title, hint, buttons, danger = false) {
  const section = element(
    "section",
    undefined,
    "manager-group" + (danger ? " manager-danger" : ""),
  );
  section.append(element("h2", title), element("p", hint, "sub"));
  const actions = element("div", undefined, "manager-actions");
  actions.append(...buttons);
  section.append(actions);
  managerBody.append(section);
}
managementGroup("Положение в списке", "Архив убирает проект из списка.", [
  hideProject,
  completeProject,
]);
managementGroup("Архив", "", [hiddenProjects]);
managementGroup(
  "Удаление данных проекта",
  "Удаляет переводы, историю и настройки Studio. Папка игры сохраняется.",
  [deleteProject],
  true,
);
const managerFooter = element("div", undefined, "project-manager-footer");
const managerDone = element("button", "Закрыть");
managerDone.onclick = () => archiveMenu.close();
managerFooter.append(managerDone);
archiveMenu.replaceChildren(managerHeader, managerBody, managerFooter);
manageProjects.onclick = () => {
  const selected = studioState.snapshot?.projects.find(
    (p) => p.id === studioState.project,
  );
  setText(managerName, selected?.name || "Проект не выбран");
  setText(
    managerPath,
    selected?.root || "Можно восстановить проект из архива.",
  );
  archiveMenu.showModal();
  managerBody.scrollTop = 0;
  managerClose.focus({ preventScroll: true });
};
for (const button of [
  hideProject,
  completeProject,
  hiddenProjects,
  deleteProject,
]) {
  button.addEventListener("click", () => archiveMenu.close(), true);
}
