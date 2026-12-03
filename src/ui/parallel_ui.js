window.projectQueues ??= (() => {
  const area = element("section", undefined, "parallel-queues");
  area.id = "parallelQueues";
  const newTask = element("button", "Новая задача");
  newTask.id = "startParallelQueue";
  const splitTask = element("button", "Разделить очередь");
  splitTask.id = "splitParallelQueue";
  const toolbar = element("div", undefined, "flex wrap");
  const overview = element("div", undefined, "parallel-queue-list");
  toolbar.append(newTask, splitTask);
  area.append(toolbar, overview);
  processTabs.after(area);

  const form = element("form", undefined, "parallel-form");
  const dialog = settingsPopup(
    "parallelQueueDialog",
    "Параллельная задача",
    form,
  );
  const stage = element("select");
  const source = element("select");
  const file = element("select");
  const executor = element("select");
  const model = element("input");
  const suggestions = element("datalist");
  suggestions.id = "parallelCloudModels";
  model.setAttribute("list", suggestions.id);
  const discover = element("button", "Загрузить модели");
  discover.type = "button";
  const count = element("input");
  count.type = "number";
  count.min = 0;
  count.max = 1000000;
  count.required = true;
  const status = element("p", undefined, "sub");
  status.setAttribute("role", "status");
  status.hidden = true;
  const submit = element("button", "Запустить", "primary");
  submit.type = "submit";
  const actions = element("div", undefined, "flex wrap");
  const cancel = element("button", "Отмена");
  cancel.type = "button";
  cancel.onclick = () => dialog.close();
  const log = element("button", "Журнал");
  const remove = element("button", "Удалить очередь", "queue-remove");
  log.type = remove.type = "button";
  actions.append(
    workspaceUi.disabledReason(
      submit,
      () => status.textContent || "Дождитесь загрузки исполнителей",
    ),
    cancel,
    log,
    remove,
  );
  function field(label, input) {
    const box = element("label");
    box.append(element("span", label), input);
    return box;
  }
  function option(value, label) {
    const item = element("option", label);
    item.value = value;
    return item;
  }
  const stageField = field("Задача", stage);
  const sourceField = field("Исходная очередь", source);
  const modelField = field("Модель API", model);
  const countField = field("", count);
  const languagePair = element("div", undefined, "parallel-tuning");
  const originalLanguage = element("select");
  const translatedLanguage = element("select");
  originalLanguage.id = "queueSourceLanguage";
  translatedLanguage.id = "queueTargetLanguage";
  languagePair.append(
    field("Язык оригинала", originalLanguage),
    field("Язык перевода", translatedLanguage),
  );
  const languages = Object.entries({
    English: "Английский",
    Russian: "Русский",
    German: "Немецкий",
    French: "Французский",
    Spanish: "Испанский",
    Italian: "Итальянский",
    Japanese: "Японский",
    Korean: "Корейский",
    Chinese: "Китайский",
    "Simplified Chinese": "Китайский (упрощённый)",
    "Traditional Chinese": "Китайский (традиционный)",
    Portuguese: "Португальский",
    Ukrainian: "Украинский",
    Belarusian: "Белорусский",
    Polish: "Польский",
    Czech: "Чешский",
    Slovak: "Словацкий",
    Turkish: "Турецкий",
    Arabic: "Арабский",
    Hebrew: "Иврит",
    Hindi: "Хинди",
    Dutch: "Нидерландский",
    Swedish: "Шведский",
    Norwegian: "Норвежский",
    Danish: "Датский",
    Finnish: "Финский",
    Greek: "Греческий",
    Hungarian: "Венгерский",
    Romanian: "Румынский",
    Bulgarian: "Болгарский",
    Serbian: "Сербский",
    Croatian: "Хорватский",
    Indonesian: "Индонезийский",
    Thai: "Тайский",
    Vietnamese: "Вьетнамский",
    Persian: "Персидский",
    Armenian: "Армянский",
    Georgian: "Грузинский",
    Kazakh: "Казахский",
    Uzbek: "Узбекский",
    Latin: "Латынь",
  }).sort((a, b) => a[1].localeCompare(b[1], "ru"));
  function chooseLanguage(select, value, fallback) {
    const previous = String(value || fallback).trim() || fallback;
    select.replaceChildren(
      ...languages.map(([id, label]) => option(id, label)),
    );
    const canonical = languages.find(([id, label]) =>
      [id.toLowerCase(), label.toLowerCase()].includes(previous.toLowerCase()),
    );
    if (!canonical)
      select.append(option(previous, previous + " (сохранённое значение)"));
    select.value = canonical?.[0] || previous;
  }
  const languageNote = element(
    "p",
    "В проекте у каждой строки один перевод. Другой язык этой очереди может дать смешанный результат.",
    "sub",
  );
  languageNote.hidden = true;
  translatedLanguage.onchange = () =>
    (languageNote.hidden = translatedLanguage.value === defaultTarget);
  const tuning = element("div", undefined, "parallel-tuning");
  const inputs = Object.fromEntries(
    [
      ["context", "Окно контекста, токенов", 1024, 131072, 8192],
      ["max_output", "Лимит ответа, токенов", 100, 100000, 1200],
      ["max_calls", "Запросов к API или MCP за запуск", 1, 1000000, 1000],
      ["context_before", "Фраз перед строкой", 0, 100, 12],
      ["context_after", "Фраз после строки", 0, 100, 8],
      ["run_lines", "Лимит строк (0 — без лимита)", 0, 1000000, 0],
      ["run_minutes", "Лимит минут (0 — без лимита)", 0, 10080, 0],
    ].map(([key, label, min, max, fallback]) => {
      const input = element("input");
      input.type = "number";
      input.min = min;
      input.max = max;
      input.required = true;
      if (key === "run_minutes") input.step = "any";
      tuning.append(field(label, input));
      return [key, { input, fallback }];
    }),
  );
  const tuningDetails = element("details");
  const localPreset = element("select");
  localPreset.id = "queueLocalPreset";
  const localPresetField = field("Пресет локальной модели", localPreset);
  const localProfiles = [
    { name: "Минимальный", context: 1024, output: 256 },
    { name: "Компактный", context: 2048, output: 512 },
    { name: "Экономный", context: 4096, output: 512 },
    { name: "Сбалансированный", context: 8192, output: 1024 },
    { name: "Расширенный", context: 16384, output: 2048 },
    { name: "Большой", context: 32768, output: 4096 },
  ];
  const tokenLists = {};
  for (const key of ["context", "max_output"]) {
    const list = element("datalist");
    list.id = "queueTokenOptions_" + key;
    tokenLists[key] = list;
    tuningDetails.append(list);
  }
  const cloudTuning = element("select");
  cloudTuning.append(
    option("auto", "Автоматически"),
    option("manual", "Вручную"),
  );
  const cloudTuningField = field("Параметры модели API", cloudTuning);
  const tuningSummary = element("p", undefined, "sub");
  const contextFields = [
    "context",
    "max_output",
    "context_before",
    "context_after",
  ];
  tuningDetails.append(
    element("summary", "Контекст и лимиты"),
    localPresetField,
    cloudTuningField,
    tuningSummary,
    tuning,
  );
  form.append(
    stageField,
    sourceField,
    field("Файл", file),
    countField,
    field("Исполнитель", executor),
    modelField,
    discover,
    suggestions,
    languagePair,
    languageNote,
    tuningDetails,
    status,
    actions,
  );
  function message(value) {
    setText(status, value);
    status.hidden = !value;
  }

  const showStates = new Set([
    "running",
    "queued",
    "paused",
    "held",
    "waiting",
  ]);
  const selectable = new Set(["running", "queued", "paused", "held"]);
  function activeQueues() {
    return (studioState.snapshot?.jobs || []).filter((job) =>
      showStates.has(job.state),
    );
  }
  function splitQueues() {
    return activeQueues().filter(
      (job) =>
        job.stage === "translate" &&
        ["running", "queued", "paused"].includes(job.state) &&
        job.total - job.done > 1,
    );
  }
  function modelLabel(job) {
    const config = JSON.parse(job.settings || "{}");
    if (job.provider === "cloud")
      return (
        apiConnectionName(config.cloud_connection) +
        " · " +
        (config.cloud_model || "API")
      );
    return (
      (job.provider === "mcp" ? config.mcp_model_hint : config.model) ||
      "Локально"
    );
  }
  function queueTitle(job) {
    return (stageTitles[job.stage] || "Задача") + " · " + modelLabel(job);
  }
  function removeQueue(job) {
    dialog.close();
    setText($("infoTitle"), "Удалить очередь #" + job.id + "?");
    const confirm = element("button", "Удалить очередь", "queue-remove");
    confirm.onclick = guard(async () => {
      await request("control", { id: job.id, mode: "cancel" });
      $("infoDialog").close();
      await refresh();
    });
    $("infoContent").replaceChildren(element("p", queueTitle(job)), confirm);
    $("infoDialog").showModal();
  }

  function waitingControls(job, queues) {
    const startNow = element("button", "Запустить");
    startNow.onclick = guard(async () => {
      if (studioState.dirty.size) throw Error("Сохраните или отмените правки");
      await request("control", {
        id: job.id,
        mode: "start",
        preserve_project_settings: true,
      });
      await refresh();
    });
    const waiting = queues.filter((item) => item.state === "waiting");
    return [
      startNow,
      ...[
        ["up", "↑", "Поднять приоритет"],
        ["down", "↓", "Опустить приоритет"],
      ].map(([direction, label, help]) => {
        const priority = element("button", label);
        priority.title = help;
        priority.setAttribute("aria-label", help);
        priority.disabled =
          waiting[direction === "up" ? 0 : waiting.length - 1]?.id === job.id;
        priority.onclick = guard(async () => {
          await request("queue-priority", { id: job.id, direction });
          await refresh();
        });
        return priority;
      }),
    ];
  }

  let rendered = "";
  function render() {
    const queues = activeQueues();
    setText(newTask, queues.length ? "Запустить параллельно" : "Новая задача");
    splitTask.hidden = !splitQueues().length;
    const selected = studioState.job?.id;
    const signature = JSON.stringify(
      queues.map((job) => [
        job.id,
        job.state,
        job.done,
        job.total,
        !!job.retry_at,
        job.worker_active,
        job.stage,
        job.settings,
        modelLabel(job),
        JSON.parse(job.settings || "{}").run_minutes
          ? Math.floor((job.run_elapsed || 0) / 5)
          : 0,
        job.run_done,
        job.error,
        selected === job.id,
      ]),
    );
    if (rendered === signature) return;
    rendered = signature;
    overview.replaceChildren(
      ...queues.map((job) => {
        const row = element("div", undefined, "parallel-queue-row");
        const title = element(
          "button",
          queueTitle(job),
          "parallel-queue-title",
        );
        title.disabled = !selectable.has(job.state);
        title.setAttribute("aria-pressed", String(selected === job.id));
        title.onclick = guard(async () => {
          if (studioState.dirty.size)
            throw Error("Сохраните или отмените правки");
          studioState.selectedJobs.set(studioState.project, job.id);
          await refresh();
        });
        const status = jobPresentation(job);
        const detail = element(
          "span",
          status.label + " · " + jobCount(job),
          "sub",
        );
        const controls = element("div", undefined, "queue-row-controls");
        const parameters = JSON.parse(job.settings || "{}");
        const diagnostics = element(
          "div",
          undefined,
          "queue-row-diagnostics sub",
        );
        if (status.error)
          diagnostics.append(element("span", status.error, "queue-diagnostic"));
        if (parameters.run_lines || parameters.run_minutes) {
          const limit = job.run_started
            ? describeRunProgress(job).text
            : parameters.run_lines
              ? "Лимит запуска: " + parameters.run_lines + " строк"
              : "Лимит запуска: " + parameters.run_minutes + " мин";
          diagnostics.append(element("span", limit, "queue-diagnostic"));
        }
        if (!["queued", "waiting"].includes(job.state)) {
          const running = job.state === "running";
          const button = element("button", running ? "Пауза" : "Продолжить");
          button.disabled = !running && job.worker_active;
          button.onclick = guard(async () => {
            if (!running && studioState.dirty.size)
              throw Error("Сохраните или отмените правки");
            await request("control", {
              id: job.id,
              mode: running ? "pause" : "resume",
              preserve_project_settings: true,
            });
            await refresh();
          });
          controls.append(button);
        }
        if (job.state === "waiting")
          controls.append(...waitingControls(job, queues));
        const more = element("button", "Настройки");
        more.setAttribute("aria-haspopup", "dialog");
        more.onclick = guard(() => open(false, job));
        controls.append(more);
        row.dataset.job = job.id;
        title.title = title.textContent;
        row.append(title, detail, controls, queueParameters(parameters));
        if (diagnostics.childElementCount) row.append(diagnostics);
        return row;
      }),
    );
  }
  studioLifecycle.register("refresh", "parallelQueues", render);
  studioLifecycle.register("navigate", "parallelQueues", render);

  let project = 0;
  let splitting = false;
  let editing = null;
  let connections = [];
  let busy = false;
  let openVersion = 0;
  let defaultTarget = "";
  let mcp = [];
  function chosenConnection() {
    return connections.find((item) => executor.value === "api:" + item.id);
  }
  function contextPreset() {
    const longContext =
      /^(?:deepseek-v4\.1-flash-1017-uncensored(?:-thinking)?|glm-5\.3-(?:flash-)?(?:abliterated|uncensored))$/i.test(
        model.value.trim(),
      );
    return {
      context: longContext ? 32768 : 16384,
      max_output: longContext ? 4096 : 3000,
      context_before: 12,
      context_after: 8,
    };
  }
  function syncLocalPreset() {
    const current = localProfiles.find(
      (p) =>
        p.context === inputs.context.input.valueAsNumber &&
        p.output === inputs.max_output.input.valueAsNumber,
    );
    localPreset.value = String(current?.context || "");
    if (localPreset.selectedIndex < 0) localPreset.value = "";
  }
  function tokenOptions(key, min, max) {
    const options = [];
    for (let value = min; value <= max; value *= 2)
      options.push(option(value, value.toLocaleString("ru-RU")));
    tokenLists[key].replaceChildren(...options);
  }
  function renderLocalPresets() {
    const local = executor.value.startsWith("local:");
    localPresetField.hidden = !local;
    for (const [key, list] of Object.entries(tokenLists)) {
      if (local) inputs[key].input.setAttribute("list", list.id);
      else inputs[key].input.removeAttribute("list");
    }
    if (!local) return;
    const limit = Math.min(
      ggufContexts[executor.value.slice(6)] ?? 131072,
      131072,
    );
    const profiles = localProfiles.filter((p) => p.context <= limit);
    const recommended = profiles.filter((p) => p.context <= 8192).at(-1);
    localPreset.replaceChildren(
      option("", "Свои значения"),
      ...profiles.map((p) =>
        option(
          p.context,
          p.name +
            (p === recommended ? " ★" : "") +
            " · " +
            p.context.toLocaleString("ru-RU") +
            " / " +
            p.output.toLocaleString("ru-RU") +
            (p === recommended ? " (рекомендуется)" : ""),
        ),
      ),
    );
    localPreset.disabled = executor.disabled || !profiles.length;
    tokenOptions("context", 1024, limit);
    tokenOptions(
      "max_output",
      128,
      Math.min(65536, inputs.context.input.valueAsNumber / 2),
    );
    syncLocalPreset();
  }
  localPreset.onchange = () => {
    const profile = localProfiles.find((p) => p.context === +localPreset.value);
    if (!profile) {
      inputs.context.input.focus();
      return;
    }
    inputs.context.input.value = profile.context;
    inputs.max_output.input.value = profile.output;
    renderLocalPresets();
  };
  inputs.context.input.oninput = () => {
    if (executor.value.startsWith("local:")) renderLocalPresets();
  };
  inputs.max_output.input.oninput = syncLocalPreset;
  function renderTuning() {
    renderLocalPresets();
    const recommended = chosenConnection() && cloudTuning.value === "auto";
    cloudTuningField.hidden = !chosenConnection();
    tuningSummary.hidden = !recommended;
    for (const key of contextFields) {
      const input = inputs[key].input;
      input.disabled = executor.disabled || !!recommended;
      input.closest("label").hidden = !!recommended;
    }
    if (recommended) {
      const { context, max_output, context_before, context_after } =
        contextPreset();
      setText(
        tuningSummary,
        `${context.toLocaleString("ru-RU")} токенов контекста · до ${max_output.toLocaleString("ru-RU")} на ответ · ${context_before} фраз до / ${context_after} после`,
      );
    }
  }
  cloudTuning.onchange = () => {
    if (cloudTuning.value === "manual") {
      for (const [key, value] of Object.entries(contextPreset()))
        inputs[key].input.value = value;
    }
    renderTuning();
  };
  model.oninput = renderTuning;
  function renderExecutor(prefill = "") {
    const connection = chosenConnection();
    modelField.hidden = !connection;
    discover.hidden = !connection || executor.disabled;
    model.required = !!connection;
    inputs.max_calls.input.closest("label").hidden =
      !connection && !executor.value.startsWith("mcp:");
    model.value =
      prefill || (connection?.models?.length === 1 ? connection.models[0] : "");
    suggestions.replaceChildren(
      ...(connection?.models || []).map((id) => option(id, id)),
    );
    renderTuning();
  }
  let ggufContexts = {};
  executor.onchange = () => {
    const context = ggufContexts[executor.value.replace(/^local:/, "")];
    if (context && +inputs.context.input.value > context)
      inputs.context.input.value = context;
    renderExecutor();
  };
  function changeSource() {
    const selected = studioState.snapshot.jobs.find(
      (job) => job.id === +source.value,
    );
    if (selected && splitting)
      count.max = Math.max(0, selected.total - selected.done - 1);
    if (selected && splitting)
      loadLanguages(JSON.parse(selected.settings || "{}"));
  }
  function loadLanguages(config) {
    chooseLanguage(originalLanguage, config.source_language, "English");
    chooseLanguage(translatedLanguage, config.target_language, "Russian");
    defaultTarget = translatedLanguage.value;
    languageNote.hidden = true;
  }
  source.onchange = changeSource;
  discover.onclick = async () => {
    const connection = chosenConnection();
    if (!connection) return;
    discover.disabled = true;
    message("");
    try {
      connection.models = await window.pywebview.api.discover_cloud_models(
        connection.id,
      );
      if (chosenConnection() === connection) renderExecutor(model.value);
    } catch (error) {
      message(error.message);
    } finally {
      discover.disabled = false;
    }
  };
  async function open(split, job = null, initialStage = "review") {
    if (studioState.dirty.size) throw Error("Сохраните или отмените правки");
    project = studioState.project;
    const owner = project;
    const version = ++openVersion;
    splitting = split;
    editing = job;
    const readOnly =
      !!job &&
      (job.worker_active || !["paused", "waiting", "held"].includes(job.state));
    log.hidden = remove.hidden = !job;
    log.onclick = guard(() => job && showJobLog(job));
    remove.onclick = () => job && removeQueue(job);
    cancel.hidden = !!job;
    submit.closest(".disabled-reason").hidden = readOnly;
    for (const control of form.querySelectorAll("input, select"))
      control.disabled = readOnly;
    tuningDetails.open = !!job;
    setText(
      $("parallelQueueDialogTitle"),
      job
        ? "Настройки очереди #" + job.id
        : split
          ? "Разделить очередь"
          : initialStage === "analyze"
            ? "Собрать персонажей и термины"
            : "Новая задача",
    );
    setText(submit, job ? "Сохранить" : "Запустить");
    stageField.hidden = split || !!job || initialStage === "analyze";
    sourceField.hidden = !split || !!job;
    file.parentElement.hidden = !!job || initialStage === "analyze";
    countField.hidden = !!job || initialStage === "analyze";
    languageNote.hidden = true;
    stage.replaceChildren(
      option("translate", "Перевести новые строки"),
      option("review", "Редактировать готовый перевод"),
      option("cloud", "Проверить перевод через API"),
      ...(initialStage === "analyze" || job?.stage === "analyze"
        ? [option("analyze", "Собрать персонажей и термины")]
        : []),
    );
    stage.value = job?.stage || (split ? "translate" : initialStage);
    const config = job ? JSON.parse(job.settings || "{}") : null;
    const defaults = config || settings();
    cloudTuning.value =
      config?.cloud_tuning || (job?.provider === "cloud" ? "manual" : "auto");
    loadLanguages(defaults);
    for (const [key, { input, fallback }] of Object.entries(inputs))
      input.value = defaults[key] ?? fallback;
    source.replaceChildren(
      ...splitQueues().map((job) => option(job.id, queueTitle(job))),
    );
    if (splitQueues().some((job) => job.id === studioState.job?.id))
      source.value = studioState.job.id;
    file.replaceChildren(
      option("", "Все файлы"),
      ...studioState.snapshot.files.map((item) =>
        option(item.id, item.path.split(/[\\/]/).pop()),
      ),
    );
    setText(
      countField.firstElementChild,
      split
        ? "Строк во вторую очередь (0 — около половины)"
        : "Строк в задачу (0 — все свободные)",
    );
    count.value = 0;
    count.max = 1000000;
    changeSource();
    submit.disabled = true;
    connections = [];
    mcp = [];
    executor.replaceChildren(option("", "Загрузка…"));
    renderExecutor();
    message("");
    dialog.showModal();
    const [local, cloud, clients] = await Promise.allSettled([
      request("models"),
      window.pywebview?.api?.cloud_connections?.(),
      request("connections"),
    ]);
    if (
      !dialog.open ||
      studioState.project !== owner ||
      version !== openVersion
    )
      return;
    const projectConfig = JSON.parse(
      studioState.snapshot.projects.find((p) => p.id === owner)?.settings ||
        "{}",
    );
    const canUseApi =
      projectConfig.cloud_enabled === true || job?.provider === "cloud";
    connections = (canUseApi ? cloud.value || [] : []).filter(
      (item) => !item.projects || item.projects.includes(owner),
    );
    mcp = (clients.value?.mcp || []).filter((client) => client.sampling);
    ggufContexts = local.value?.gguf_context || {};
    executor.replaceChildren(
      option("", "Выберите исполнителя"),
      ...(local.value?.models || []).map((name) =>
        option(
          "local:" + name,
          local.value?.gguf?.[name]
            ? "GGUF · " + local.value.gguf[name]
            : "Ollama · " + name,
        ),
      ),
      ...connections.map((item) =>
        option("api:" + item.id, "API · " + item.name),
      ),
      ...mcp.map((item) =>
        option("mcp:" + item.session, "MCP · " + item.client),
      ),
    );
    const preferred =
      (job?.provider || defaults.execution_kind) === "cloud"
        ? "api:" + defaults.cloud_connection
        : (job?.provider || defaults.execution_kind) === "mcp"
          ? "mcp:" + defaults.mcp_session
          : "local:" + defaults.model;
    if (
      job?.provider === "local" &&
      defaults.model &&
      ![...executor.options].some((item) => item.value === preferred)
    )
      executor.append(option(preferred, "Ollama · " + defaults.model));
    if ([...executor.options].some((item) => item.value === preferred))
      executor.value = preferred;
    renderExecutor(
      chosenConnection()?.id === defaults.cloud_connection
        ? defaults.cloud_model
        : "",
    );
    submit.disabled = readOnly || executor.options.length < 2;
    if (readOnly) message("Приостановите очередь, чтобы изменить параметры");
    else if (submit.disabled)
      message(
        !canUseApi &&
          (cloud.value || []).some(
            (item) => !item.projects || item.projects.includes(owner),
          )
          ? "Разрешите облачные модели в настройках проекта или запустите Ollama."
          : local.value?.online === false
            ? "Ollama недоступна. Запустите Ollama или добавьте API-ключ."
            : "Нет установленных моделей или доступных API-ключей",
      );
  }
  newTask.onclick = guard(() =>
    open(false, null, activeQueues().length ? "review" : "translate"),
  );
  splitTask.onclick = guard(() => open(true));
  form.onsubmit = async (event) => {
    event.preventDefault();
    if (
      busy ||
      !project ||
      project !== studioState.project ||
      !form.reportValidity()
    )
      return;
    const connection = chosenConnection();
    if (!executor.value) return message("Выберите исполнителя");
    if (splitting && !+source.value)
      return message("Выберите исходную очередь");
    const client = mcp.find((item) => executor.value === "mcp:" + item.session);
    const provider = connection ? "cloud" : client ? "mcp" : "local";
    if (stage.value === "cloud" && provider === "local")
      return message("Выберите API-ключ или MCP-клиент");
    if (stage.value === "analyze" && client)
      return message("Выберите локальную модель или API-ключ");
    if (originalLanguage.value === translatedLanguage.value)
      return message("Выберите разные языки оригинала и перевода");
    const values = {
      ...(!editing ? settings() : {}),
      ...Object.fromEntries(
        Object.entries(inputs).map(([key, { input }]) => [key, +input.value]),
      ),
      source_language: originalLanguage.value,
      target_language: translatedLanguage.value,
      execution_kind: provider,
      provider,
    };
    if (connection)
      Object.assign(values, {
        ...(cloudTuning.value === "auto" ? contextPreset() : {}),
        cloud_tuning: cloudTuning.value,
        endpoint: connection.endpoint,
        cloud_connection: connection.id,
        cloud_model: model.value.trim(),
      });
    else if (client)
      Object.assign(values, {
        mcp_session: client.session,
        mcp_model_hint: client.model || "",
      });
    else
      Object.assign(values, {
        model: executor.value.slice(6),
        cloud_connection: "",
        cloud_model: "",
        endpoint: "",
      });
    busy = true;
    submit.disabled = true;
    message("");
    try {
      if (editing) {
        await request("queue-settings", {
          id: editing.id,
          provider,
          settings: values,
        });
        dialog.close();
        await refresh();
        return;
      }
      const analyzeFirst =
        !splitting &&
        !activeQueues().length &&
        stage.value === "translate" &&
        values.analyze_before_translate &&
        !+count.value;
      const result = await request(
        analyzeFirst || stage.value === "analyze" ? "job" : "parallel-job",
        {
          project,
          stage: stage.value,
          provider,
          settings: values,
          split_from: splitting ? +source.value : 0,
          file: +file.value || null,
          take: +count.value,
          persist_settings: false,
        },
      );
      studioState.selectedJobs.set(project, result.job);
      dialog.close();
      await refresh();
    } catch (error) {
      message(error.message);
    } finally {
      busy = false;
      submit.disabled = false;
    }
  };
  const logContent = element("div");
  const logText = element("pre", undefined, "full-job-log");
  const refreshLog = element("button", "Обновить журнал");
  const openLog = element("button", "Открыть файл");
  const logDialog = settingsPopup("fullJobLog", "Журнал задачи", logContent);
  const logActions = element("div", undefined, "flex wrap");
  logActions.append(refreshLog, openLog);
  logContent.append(logActions, logText);
  async function showJobLog(job) {
    setText($("fullJobLogTitle"), "Журнал задачи #" + job.id);
    setText(logText, "");
    const update = async () => {
      const log = await request("job-log?id=" + job.id + "&lines=2000");
      setText(logText, log.text || "Журнал пуст");
    };
    refreshLog.onclick = guard(update);
    openLog.hidden = !window.pywebview?.api?.open_job_log;
    openLog.onclick = guard(() => window.pywebview.api.open_job_log(job.id));
    logDialog.showModal();
    await update();
  }
  render();
  return { area, queues: activeQueues, title: queueTitle, open, showJobLog };
})();
