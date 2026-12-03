(() => {
  const dashboard = element("section", undefined, "project-dashboard");
  dashboard.id = "projectDashboard";
  const progressCard = element(
    "section",
    undefined,
    "dashboard-card dashboard-progress-card",
  );
  const progressTitle = element("h2", "Прогресс перевода");
  const progressText = element("strong");
  const meter = element("progress");
  meter.setAttribute("aria-label", "Прогресс проекта");
  const totals = element("p", undefined, "sub");
  progressCard.append(progressTitle, progressText, meter, totals);
  const graphCard = element(
    "section",
    undefined,
    "dashboard-card dashboard-graph-card",
  );
  const controls = element("div", undefined, "dashboard-heading");
  const stage = element("select");
  stage.setAttribute("aria-label", "Этап обработки");
  const period = element("select");
  const unit = element("select");
  period.setAttribute("aria-label", "Период графика");
  unit.setAttribute("aria-label", "Единица измерения");
  function addOptions(select, values) {
    for (const [id, name] of values) {
      const option = element("option", name);
      option.value = id;
      select.append(option);
    }
  }
  addOptions(stage, [
    ["translate", "Темп перевода"],
    ["review", "Темп редактуры"],
  ]);
  addOptions(period, [
    ["hour", "Последний час"],
    ["day", "Последние сутки"],
    ["session", "Последний запуск"],
  ]);
  addOptions(unit, [
    ["words", "Слова"],
    ["lines", "Строки"],
  ]);
  graphCard.setAttribute("aria-label", "Темп обработки проекта");
  controls.append(stage, period, unit);
  const graph = element("div", undefined, "dashboard-graph");
  const plot = element("div", undefined, "dashboard-plot");
  const grid = element("div", undefined, "dashboard-grid");
  const axis = element("div", undefined, "dashboard-axis sub");
  grid.setAttribute("aria-hidden", "true");
  plot.append(axis, grid, graph);
  const scale = element("div", undefined, "sub dashboard-scale");
  const models = element("ul", undefined, "dashboard-models");
  const graphStatus = element("p", undefined, "sub");
  graphCard.append(controls, graphStatus, plot, scale, models);
  const queueCard = element(
    "section",
    undefined,
    "dashboard-card dashboard-queue-card",
  );
  const queueHead = element("div", undefined, "dashboard-heading");
  const openQueue = element("button", "Открыть очередь");
  openQueue.onclick = () => $("viewQueue").onclick();
  queueHead.append(element("h2", "Очередь обработки"), openQueue);
  queueCard.append(queueHead);
  const empty = element("div", undefined, "dashboard-empty");
  const prepare = element("button", "Найти и добавить текст", "primary");
  prepare.onclick = () => $("projectPreparationEntry").onclick();
  empty.append(element("p", "Текст ещё не импортирован"), prepare);
  dashboard.append(progressCard, graphCard, queueCard, empty);
  home.prepend(dashboard);
  const sidebar = element("section", undefined, "compact-jobs");
  sidebar.id = "compactJobs";
  right.prepend(sidebar);
  let sideSignature = "";
  let stats = null;
  let statsKey = "";
  let lastRequest = 0;
  let requestVersion = 0;
  const palette = [
    "#94deca",
    "#83b8ff",
    "#ffb181",
    "#c6a7ff",
    "#e8d26c",
    "#f79dbf",
    "#82d7f8",
    "#b3da88",
  ];
  const modelColors = new Map();
  function modelColor(name) {
    if (!modelColors.has(name)) {
      const index = modelColors.size;
      modelColors.set(
        name,
        palette[index] || `hsl(${(index * 137.508) % 360} 72% 72%)`,
      );
    }
    return modelColors.get(name);
  }
  const modelName = (name) => name.replace(/^(local|cloud|mcp):/, "");
  const number = (value) => value.toLocaleString("ru-RU");
  const time = (value) =>
    new Date(value * 1000).toLocaleTimeString("ru-RU", {
      hour: "2-digit",
      minute: "2-digit",
    });
  let hideBarTooltip;
  function plotScale(maximum) {
    const roughStep = Math.max(1, maximum / 4);
    const power = 10 ** Math.floor(Math.log10(roughStep));
    const step =
      [1, 2, 5, 10].find((value) => value * power >= roughStep) * power;
    return { step, top: Math.ceil(maximum / step) * step };
  }
  function renderStats() {
    hideBarTooltip?.();
    hideBarTooltip = null;
    graph.replaceChildren();
    axis.replaceChildren();
    grid.replaceChildren();
    scale.replaceChildren();
    models.replaceChildren();
    const buckets = stats?.buckets || [];
    const key = unit.value;
    const values = buckets.map((item) => item[key]);
    const total = values.reduce((sum, value) => sum + value, 0);
    const maximum = Math.max(0, ...values);
    plot.hidden = scale.hidden = !total;
    setText(
      graphStatus,
      stats?.error ||
        (stats
          ? total
            ? (key === "words" ? "Слов: " : "Строк: ") +
              number(total) +
              " · интервал " +
              number(stats.bucket_seconds / 60) +
              " мин"
            : stage.value === "review"
              ? "За этот период нет сохранённых результатов редактуры"
              : "За этот период нет сохранённых переводов"
          : "Загрузка статистики…"),
    );
    if (!total) return;
    const { step, top } = plotScale(maximum);
    const width = Math.max(2, number(top).length) + "ch";
    plot.style.setProperty("--axis-width", width);
    scale.style.setProperty("--axis-width", width);
    for (let value = 0; value <= top; value += step) {
      const level = (100 * value) / top + "%";
      const label = element("span", number(value));
      label.style.bottom = level;
      axis.append(label);
      if (value) {
        const line = element("span");
        line.style.bottom = level;
        grid.append(line);
      }
    }
    const series = Object.keys(stats.models).sort();
    series.forEach(modelColor);
    for (const [i, bucket] of buckets.entries()) {
      const bar = element("div", undefined, "dashboard-bar");
      bar.style.setProperty("--height", (100 * values[i]) / top + "%");
      const start = Math.max(stats.start, bucket.at);
      const end = Math.min(stats.end + 1, bucket.at + stats.bucket_seconds);
      bar.style.flexGrow = Math.max(1, end - start) / stats.bucket_seconds;
      const breakdown = [
        time(bucket.at) +
          "–" +
          time(bucket.at + stats.bucket_seconds) +
          " · " +
          number(values[i]),
      ];
      for (const name of series) {
        const amount = bucket.models[name]?.[key] || 0;
        if (!amount) continue;
        const segment = element("span", undefined, "dashboard-segment");
        segment.style.backgroundColor = modelColor(name);
        segment.style.flexGrow = amount;
        bar.append(segment);
        breakdown.push(modelName(name) + " · " + number(amount));
      }
      if (values[i]) {
        const label = breakdown.join("\n");
        bar.tabIndex = 0;
        bar.setAttribute("role", "img");
        bar.setAttribute("aria-label", label);
        const hide = workspaceUi.bindTooltip(bar, label);
        const trackTooltip = () => (hideBarTooltip = hide);
        bar.addEventListener("mouseenter", trackTooltip);
        bar.addEventListener("focus", trackTooltip);
      }
      graph.append(bar);
    }
    scale.append(
      element("span", time(stats.start)),
      element("span", time(stats.end)),
    );
    for (const [model, count] of Object.entries(stats.models).sort(
      (a, b) => b[1][key] - a[1][key],
    )) {
      if (!count[key]) continue;
      const entry = element(
        "li",
        modelName(model) + " · " + number(count[key]),
      );
      const swatch = element("span", undefined, "dashboard-swatch");
      swatch.style.backgroundColor = modelColor(model);
      swatch.setAttribute("aria-hidden", "true");
      entry.prepend(swatch);
      models.append(entry);
    }
  }
  async function loadStats() {
    if (
      studioState.viewMode !== "home" ||
      !studioState.project ||
      graphCard.hidden
    )
      return;
    const project = studioState.project;
    const key = project + "/" + period.value + "/" + stage.value;
    if (key === statsKey && Date.now() - lastRequest < 12000) return;
    if (key !== statsKey) {
      stats = null;
      renderStats();
    }
    statsKey = key;
    lastRequest = Date.now();
    const requestId = ++requestVersion;
    try {
      const result = await request(
        `translation-stats?project=${project}&period=${period.value}&stage=${stage.value}`,
      );
      if (requestId !== requestVersion || studioState.project !== project)
        return;
      stats = result;
    } catch (error) {
      if (requestId !== requestVersion || studioState.project !== project)
        return;
      stats = { error: error.message };
    }
    renderStats();
  }
  stage.onchange = period.onchange = loadStats;
  unit.onchange = renderStats;
  const queueStatus = element("p", undefined, "sub");
  const retryQueues = element("button", "Повторить загрузку очередей");
  queueCard.append(queueStatus, retryQueues);
  let loadingQueues = false;
  let queueLoadFailed = false;
  function loadQueues() {
    if (loadingQueues) return;
    loadingQueues = true;
    retryQueues.hidden = true;
    setText(queueStatus, "Загружаем панель очередей…");
    getProjectQueues().then(
      () => {
        loadingQueues = queueLoadFailed = false;
        render();
      },
      (error) => {
        loadingQueues = false;
        queueLoadFailed = true;
        setText(queueStatus, error.message);
        retryQueues.hidden = false;
      },
    );
  }
  retryQueues.onclick = loadQueues;
  function render() {
    const snapshot = studioState.snapshot;
    const project = studioState.project;
    const isHome = studioState.viewMode === "home";
    $("activeProjectJob").hidden =
      isHome || !$("activeProjectJob").dataset.project;
    $("projectBack").hidden = studioState.viewMode !== "plugins" || !project;
    if (!snapshot) return;
    const counts = snapshot.counts || {};
    const translated =
      (counts.translated || 0) + (counts.edited || 0) + (counts.verified || 0);
    const preserved = counts.preserved || 0;
    const total = translated + (counts.empty || 0) + preserved;
    progressCard.hidden = graphCard.hidden = queueCard.hidden = !total;
    empty.hidden = !project || !!total;
    setText(
      progressText,
      number(translated) + " / " + number(total - preserved) + " строк",
    );
    meter.max = Math.max(1, total - preserved);
    meter.value = translated;
    setText(
      totals,
      [
        "Без перевода: " + number(counts.empty || 0),
        "После редактуры и проверки: " +
          number((counts.edited || 0) + (counts.verified || 0)),
        preserved ? "Оставлено в оригинале: " + number(preserved) : "",
      ]
        .filter(Boolean)
        .join(" · "),
    );
    document.body.dataset.projectDashboard = isHome ? "yes" : "no";
    const queues = window.projectQueues;
    queueStatus.hidden = !!queues;
    retryQueues.hidden = !!queues || !queueLoadFailed || loadingQueues;
    if (queues) {
      if (isHome && queues.area.parentElement !== queueCard)
        queueCard.append(queues.area);
      else if (!isHome && queues.area.parentElement === queueCard)
        $("futureTab").parentElement.after(queues.area);
    } else if (project && !queueLoadFailed) loadQueues();
    const jobs = queues?.queues() || [];
    sidebar.hidden = !jobs.length;
    document.body.dataset.compactTasks = jobs.length || !project ? "yes" : "no";
    const signature = JSON.stringify([
      project,
      jobs.map((j) => [
        j.id,
        j.state,
        j.done,
        j.total,
        !!j.retry_at,
        j.error,
        queues.title(j),
      ]),
    ]);
    if (signature !== sideSignature) {
      sideSignature = signature;
      sidebar.replaceChildren(
        ...jobs.map((job) => {
          const card = element("button", undefined, "compact-job");
          card.dataset.state = job.state;
          const status = jobPresentation(job);
          card.append(
            element("strong", queues.title(job)),
            element("span", status.label + " · " + jobCount(job), "sub"),
          );
          if (status.error)
            card.append(element("span", status.error, "compact-job-error"));
          card.onclick = guard(async () => {
            if (studioState.dirty.size)
              throw Error("Сохраните или отмените правки");
            studioState.selectedJobs.set(project, job.id);
            await $("viewQueue").onclick();
            await refresh();
          });
          return card;
        }),
      );
    }
    loadStats();
  }
  studioLifecycle.register("refresh", "projectDashboard", render);
  studioLifecycle.register("navigate", "projectDashboard", render);
})();
