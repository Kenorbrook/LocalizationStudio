function openGgufModels() {
  ggufDialog.showModal();
  refreshGguf().catch((error) => toast(error.message));
}

const ggufPanel = element("section", undefined, "app-setting-row");
const ggufOpen = element("button", "Настроить GGUF");
ggufPanel.append(element("strong", "Локальные модели"), ggufOpen);
updatesBody.prepend(ggufPanel);
ggufOpen.onclick = openGgufModels;

const ggufBody = element("div");
const ggufDialog = settingsPopup(
  "ggufDialog",
  "Локальные модели GGUF",
  ggufBody,
);
const ggufPicker = element("select");
ggufPicker.setAttribute("aria-label", "Модель GGUF");
const ggufStatus = element("p", undefined, "sub");
ggufStatus.setAttribute("role", "status");
const ggufFields = element("form", undefined, "parallel-form");
const ggufInputs = {};
for (const [key, label, number] of [
  ["name", "Название"],
  ["weights", "Файл модели GGUF"],
  ["runtime", "Исполняемый файл llama-server.exe"],
  ["context", "Окно контекста, токенов", true],
  ["layers", "Количество слоёв на GPU", true],
]) {
  const row = element("label", label);
  const input = element("input");
  input.type = number ? "number" : "text";
  ggufInputs[key] = input;
  row.append(input);
  ggufFields.append(row);
  if (key === "weights" || key === "runtime") {
    const browse = element("button", "Выбрать файл");
    browse.type = "button";
    browse.onclick = guard(async () => {
      const path = await window.pywebview.api.choose_gguf_file(
        key === "runtime",
      );
      if (path) input.value = path;
    });
    ggufFields.append(browse);
  }
}
const ggufSave = element("button", "Сохранить модель");
ggufSave.type = "submit";
ggufFields.append(ggufSave);
const ggufStart = element("button", "Запустить модель", "primary");
const ggufStop = element("button", "Остановить");
const ggufLog = element("button", "Журнал запуска");
const ggufActions = element("div", undefined, "flex wrap");
ggufActions.append(ggufStart, ggufStop, ggufLog);
ggufBody.append(ggufPicker, ggufStatus, ggufActions, ggufFields);

let ggufState;
function renderGguf() {
  const selected = ggufPicker.value;
  const model = ggufState.models[selected] || {
    context: 8192,
    layers: 12,
    runtime: Object.values(ggufState.models)[0]?.runtime,
  };
  for (const [key, input] of Object.entries(ggufInputs))
    input.value = model[key] ?? "";
  updateGgufState();
}
function updateGgufState() {
  const selected = ggufPicker.value;
  const active = ggufState.active;
  const isActive = !!selected && selected === active;
  const labels = {
    ready: "Модель готова",
    loading: "Модель загружается…",
    stopped: "Модель остановлена",
    failed: ggufState.error,
  };
  setText(
    ggufStatus,
    isActive
      ? labels[ggufState.state]
      : active
        ? "Запущена другая GGUF-модель"
        : labels.stopped,
  );
  ggufStart.disabled =
    !selected || (isActive && ["ready", "loading"].includes(ggufState.state));
  ggufStop.disabled = !active;
  ggufSave.disabled =
    isActive && ["ready", "loading"].includes(ggufState.state);
}
async function refreshGguf(selected = ggufPicker.value, fields = true) {
  ggufState = await window.pywebview.api.gguf_state();
  if (fields) {
    const add = element("option", "Добавить модель");
    add.value = "";
    ggufPicker.replaceChildren(add);
    for (const [id, model] of Object.entries(ggufState.models)) {
      const item = element("option", model.name);
      item.value = id;
      ggufPicker.append(item);
    }
    ggufPicker.value =
      selected || ggufState.active || Object.keys(ggufState.models)[0] || "";
    renderGguf();
  } else {
    updateGgufState();
  }
}
ggufPicker.onchange = renderGguf;
ggufFields.onsubmit = guard(async (event) => {
  event.preventDefault();
  const values = Object.fromEntries(
    Object.entries(ggufInputs).map(([key, input]) => [key, input.value]),
  );
  values.id = ggufPicker.value;
  await refreshGguf(await window.pywebview.api.save_gguf(values));
});
ggufStart.onclick = guard(async () => {
  const selected = ggufPicker.value;
  ggufState = await window.pywebview.api.start_gguf(selected);
  updateGgufState();
});
ggufStop.onclick = guard(async () => {
  ggufState = await window.pywebview.api.stop_gguf();
  updateGgufState();
});
ggufLog.onclick = guard(() => window.pywebview.api.open_gguf_log());
let ggufPolling = false;
setInterval(async () => {
  if (!ggufDialog.open || ggufPolling || ggufState?.state !== "loading") return;
  ggufPolling = true;
  try {
    await refreshGguf(ggufPicker.value, false);
  } catch (error) {
    toast(error.message);
  } finally {
    ggufPolling = false;
  }
}, 3000);
