void (async () => {
  const checks = [];
  function check(condition, name) {
    if (!condition) throw new Error(name);
    checks.push(name);
  }
  function checkTooltipContrast(anchor, theme, kind) {
    anchor.dispatchEvent(new MouseEvent("mouseenter"));
    const tip = $("contextTooltip");
    const style = getComputedStyle(tip);
    const luminance = (color) => {
      const match = /^rgb\((\d+), (\d+), (\d+)\)$/.exec(color);
      if (!match) throw Error("Expected opaque tooltip color: " + color);
      const [r, g, b] = match.slice(1).map((part) => {
        const c = Number(part) / 255;
        return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const a = luminance(style.color);
    const b = luminance(style.backgroundColor);
    const ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
    check(tip.getBoundingClientRect().height > 0 && !tip.hidden &&
        anchor.getAttribute("aria-describedby") === tip.id && ratio >= 4.5,
      theme + " " + kind + " tooltip contrast " + ratio.toFixed(2));
    anchor.dispatchEvent(new MouseEvent("mouseleave"));
  }
  try {
    for (let attempt = 0; attempt < 100 && !studioState.snapshot; attempt++)
      await new Promise((resolve) => setTimeout(resolve, 50));
    await refresh(true);
    check(studioState.project === 1, "initial project");
    check(
      $("activeProjectJob").hidden &&
        $("projectSidebar").contains($("newProject")),
      "project home keeps the header clear and open-project beside the picker",
    );
    const previousRequest = request;
    let releaseOld;
    request = async (path, data) => {
      if (path.startsWith("state?project=1&") && !releaseOld) {
        const old = await previousRequest(path, data);
        await new Promise((resolve) => { releaseOld = resolve; });
        return old;
      }
      return previousRequest(path, data);
    };
    const delayed = refresh();
    while (!releaseOld) await new Promise((resolve) => setTimeout(resolve, 10));
    $("projects").value = 2;
    const switching = $("projects").onchange();
    check(document.querySelector(".center").getAttribute("aria-busy") === "true" &&
      getComputedStyle($("projectDashboard")).visibility === "hidden",
      "old dashboard is hidden immediately");
    check($("projectLoading").textContent.includes("Second") &&
      $("projectLoading").getBoundingClientRect().height > 0 &&
      getComputedStyle($("projectLoading"), "::before").content !== "none",
      "selected project has a visible loading indicator");
    await switching;
    check(getComputedStyle($("projectLoading")).display === "none",
      "loading indicator disappears after navigation");
    releaseOld();
    await delayed;
    request = previousRequest;
    check(studioState.snapshot.project === 2 && !document.querySelector(".center").hasAttribute("aria-busy"),
      "late previous snapshot cannot replace selected project");
    check(studioState.project === 2, "navigate to paused task");
    check(
      !$("projectDashboard").closest("[hidden]") &&
        $("projectPreparation").contains($("projectJourney")) &&
        !$("projectPreparation").open &&
        $("compactJobs").textContent.includes("fixture-model") &&
        getComputedStyle($("taskCard")).display === "none",
      "project dashboard separates preparation and uses compact task cards",
    );
    for (
      let attempt = 0;
      attempt < 30 && !document.querySelector(".dashboard-bar");
      attempt++
    )
      await new Promise((resolve) => setTimeout(resolve, 75));
    check(
      !!document.querySelector(".dashboard-bar") &&
        document
          .querySelector(".dashboard-models")
          .textContent.includes("fixture-model"),
      "dashboard plots actual saved output by model",
    );
    const graphCard = document.querySelector(".dashboard-graph-card");
    const [stagePicker, graphPeriod, graphUnit] = graphCard.querySelectorAll("select");
    stagePicker.value = "review";
    await stagePicker.onchange();
    check(graphCard.textContent.includes("Слов: 3") &&
      graphCard.querySelector(".dashboard-models").textContent === "fixture-editor · 3",
      "review chart counts saved editor output only");
    graphUnit.value = "lines";
    graphUnit.onchange();
    check(graphCard.textContent.includes("Строк: 1"), "review chart switches to lines");
    graphPeriod.value = "day";
    await graphPeriod.onchange();
    check(graphCard.querySelectorAll(".dashboard-bar").length === 25 &&
      graphCard.textContent.includes("Строк: 1"), "review chart switches to day");
    graphPeriod.value = "hour";
    graphUnit.value = "words";
    stagePicker.value = "translate";
    await stagePicker.onchange();
    const bars = document.querySelectorAll(".dashboard-bar");
    const latestBar = [...bars].reverse().find((bar) => bar.childElementCount);
    const colors = (selector) =>
      [...document.querySelectorAll(selector)]
        .map((node) => node.style.backgroundColor)
        .sort();
    check(
      bars.length === 21 &&
        latestBar.querySelectorAll(".dashboard-segment").length ===
          2 &&
        new Set(colors(".dashboard-segment")).size === 2 &&
        JSON.stringify(colors(".dashboard-segment")) ===
          JSON.stringify(colors(".dashboard-swatch")),
      "hour chart has no spare column and stacks distinct colors matching its legend",
    );
    openAppSettings();
    check(updatesDialog.contains(ggufOpen), "GGUF settings are in app settings");
    openGgufModels();
    await refreshGguf();
    check(
      ggufDialog.open && ggufPicker.options[0].text === "Добавить модель" &&
        ggufStart.disabled && ggufInputs.context.value === "8192",
      "GGUF settings offer file registration and disable start without a model",
    );
    ggufDialog.close();
    const appearance = $("appTheme");
    check(appearance.value === "print" && appearance.options.length === 1, "default print without enabled packs");
    await window.pywebview.api.set_plugin_enabled("themes", true);
    await pluginsUi.refresh();
    check(
      updatesDialog.contains(appearance) && appearance.value === "print" &&
        appearance.options.length === 9,
      "app settings offer eight themes and classic",
    );
    const center = document.querySelector(".center");
    const signatures = new Set();
    for (const option of appearance.options) {
      appearance.value = option.value;
      await appearance.onchange();
      updatesDialog.close();
      checkTooltipContrast(document.querySelector(".dashboard-bar[tabindex]"), option.value, "chart");
      showView("text");
      const offsets = [...$("stats").children].map((card) => {
        const bounds = card.getBoundingClientRect();
        return [card.querySelector("b"), card.querySelector("span")].map((node) => {
          const rect = node.getBoundingClientRect();
          return [rect.top - bounds.top, rect.left - bounds.left];
        });
      });
      check($("stats").offsetHeight > 0 && offsets.length === 4 &&
        offsets.every((offset) => JSON.stringify(offset) === JSON.stringify(offsets[0])),
        "counter values and labels align: " + option.value);
      showView("home");
      workspaceUi.openSettings("context");
      const settings = $("projectSettingsDialog");
      const help = [...settings.querySelectorAll(".ux-help")].find((button) => button.offsetWidth);
      checkTooltipContrast(help, option.value, "help");
      checkTooltipContrast($("analyzeKnowledge").parentElement, option.value, "disabled");
      settings.close();
      openAppSettings();
      const canvas = getComputedStyle(center);
      signatures.add(canvas.backgroundColor + canvas.backgroundImage);
      check(
        document.documentElement.dataset.theme === option.value &&
          appearance.value === option.value &&
          center.scrollWidth <= center.clientWidth + 1,
        "theme applies without overflow: " + option.value,
      );
      const cards = [...document.querySelectorAll(".dashboard-card")];
      check(
        cards.every((card) => {
          const style = getComputedStyle(card);
          return !style.backgroundImage.includes("grain.png") &&
            !style.backgroundImage.includes("ice-cracks.png") &&
            (style.backgroundColor.startsWith("rgb(") || style.backgroundImage.includes("gradient("));
        }) &&
          [...document.querySelectorAll(".dashboard-segment")].every(
            (segment) => {
              const fill = getComputedStyle(segment).backgroundImage;
              return option.value === "themes--console"
                ? fill.startsWith("repeating-linear-gradient(")
                : fill === "none";
            },
          ),
        "dashboard surfaces stay clear and chart bars match the theme: " + option.value,
      );
      const edge = getComputedStyle(cards[0], "::before");
      if (["themes--studio", "print"].includes(option.value))
        check(edge.content === "none", "clean card edge: " + option.value);
      else
        check(edge.content !== "none" && edge.backgroundImage !== "none" &&
          edge.pointerEvents === "none" &&
          (parseFloat(edge.height) <= 16 || parseFloat(edge.width) <= 16),
          "visible material stays in card margin: " + option.value);
      if (option.value === "themes--polar")
        check(canvas.backgroundImage.includes("ice-cracks.png") && canvas.backgroundAttachment.startsWith("fixed"), "polar fractures span the viewport");
    }
    check(signatures.size === 9, "nine distinct canvas treatments");
    check(
      getComputedStyle(document.querySelector(".dashboard-progress-card"))
        .backgroundImage.includes("botanical.png"),
      "garden illustration sits above the clean card surface",
    );
    appearance.value = "themes--city";
    await appearance.onchange();
    const cityCard = document.querySelector(".dashboard-queue-card");
    const cityTitle = cityCard.querySelector(".parallel-queue-title");
    if (cityCard.clientWidth < 480 && innerWidth >= 1280)
      check(cityTitle.clientWidth >= 160, "compact city queue gives the title its own row");
    appearance.value = "themes--garden";
    await appearance.onchange();

    const savedPage = await fetch("/").then((response) => response.text());
    check(
      savedPage.includes('data-theme="themes--garden"'),
      "next window restores saved theme before rendering",
    );
    for (const name of ["paper-grain", "metal-grain", "ice-cracks", "botanical"]) {
      const response = await fetch(new URL(name + ".png", $("activeThemeCss").href));
      check(
        response.ok && response.headers.get("Content-Type") === "image/png" &&
          (await response.blob()).size > 1000,
        "packaged theme artwork: " + name,
      );
    }
    await window.pywebview.api.set_plugin_enabled("themes", false);
    await pluginsUi.refresh();
    check(appearance.value === "print" && appearance.options.length === 1 && !$("activeThemeCss"), "disabled theme pack removed");
    await window.pywebview.api.set_plugin_enabled("themes", true);
    await pluginsUi.refresh();
    check(appearance.value === "themes--garden", "restore selected theme on re-enable");
    appearance.value = "themes--studio";
    await appearance.onchange();
    updatesDialog.close();
    latestBar.dispatchEvent(new MouseEvent("mouseenter"));
    check(
      !$("contextTooltip").hidden &&
        $("contextTooltip").textContent.includes("fixture-model") &&
        $("contextTooltip").textContent.includes("fixture-local") &&
        !latestBar.hasAttribute("title"),
      "chart tooltip opens immediately with both models",
    );
    latestBar.dispatchEvent(new MouseEvent("mouseleave"));
    check($("contextTooltip").hidden, "chart tooltip closes on mouse leave");
    const ticks = () =>
      [...document.querySelectorAll(".dashboard-axis span")].map(
        (label) => label.textContent,
      );
    const units = document.querySelector('[aria-label="Единица измерения"]');
    check(
      ticks()[0] === "0" &&
        +ticks().at(-1) >= 4 &&
        document.querySelectorAll(".dashboard-grid span").length ===
          ticks().length - 1,
      "word chart shows labeled horizontal grid lines",
    );
    units.value = "lines";
    units.onchange();
    check(ticks().join(",") === "0,1,2", "axis rescales for the selected unit");
    units.value = "words";
    units.onchange();
    check(
      $("taskCard").contains($("progressError")) &&
        $("progressText").textContent.includes("1 / 2"),
      "progress and error appear in the task card",
    );
    check(
      $("live").textContent.includes("The door is open."),
      "source preview",
    );
    check(
      $("activeSettings").textContent.includes("fixture-model"),
      "running model label",
    );
    check(
      $("mainAction")
        .closest(".ux-primary-action")
        .nextElementSibling.contains($("activeSettings")),
      "executor summary is directly below the primary action",
    );
    check($("setupCard").hidden, "secondary controls hidden for a paused job");

    const native = window.pywebview.api;
    check(
      typeof native.choose_project_folder === "function",
      "native folder picker is exposed",
    );
    const choose = native.choose_project_folder;
    native.choose_project_folder = async () => "C:\\Example\\Novel";
    try {
      $("newProject").click();
      await $("chooseProjectFolder").onclick();
      check(
        $("rootPath").value === "C:\\Example\\Novel",
        "selected folder fills path",
      );
    } finally {
      native.choose_project_folder = choose;
    }
    const clipboard = native.clipboard_text;
    native.clipboard_text = async () => "Appended";
    try {
      $("rootPath").select();
      $("rootPath").dispatchEvent(
        new MouseEvent("contextmenu", { bubbles: true, cancelable: true }),
      );
      const menu = document.querySelector("#projectDialog .text-menu");
      check(!!menu, "right click opens context menu in dialog");
      await [...menu.querySelectorAll("button")]
        .find((button) => button.textContent === "Вставить")
        .onclick();
      check($("rootPath").value === "Appended", "paste replaces selected text");
    } finally {
      native.clipboard_text = clipboard;
    }
    $("projectDialog").close();

    const catalog = await native.cloud_connections();
    check(
      catalog.find((item) => item.id === "fixture-global").projects === null,
      "global key metadata",
    );
    check(
      catalog.find((item) => item.id === "fixture-scoped").projects[0] === 1,
      "scoped key metadata",
    );
    $("projectSettingsButton").click();
    const projectDialog = $("projectSettingsDialog");
    check(
      !projectDialog.contains($("source_language")) &&
        !projectDialog.contains($("executionModel")),
      "project settings omit language and executor controls",
    );
    check(
      $("analyzeKnowledge").disabled &&
        $("analyzeKnowledge").parentElement.classList.contains(
          "disabled-reason",
        ),
      "blocked analysis offers a reason",
    );
    $("settingsTab-context").click();
    $("analyzeKnowledge").parentElement.onmouseenter();
    check(
      !$("contextTooltip").hidden &&
        $("contextTooltip").textContent.includes("текущих задач"),
      "disabled analysis explains its specific blocker",
    );
    $("analyzeKnowledge").parentElement.onmouseleave();
    $("settingsTab-files").click();
    await $("importButton").onclick();
    check(
      $("importDialog").open &&
        !$("importExtra").open &&
        !$("uploadFiles").closest("details"),
      "file selection is primary and alternate import methods are folded",
    );
    $("importDialog").close();
    $("settingsTab-integrations").click();
    await $("projectManageApiKeys").onclick();
    check(
      $("cloudCatalogDialog").open && !$("updatesDialog").open,
      "project opens the API key catalog directly",
    );
    $("cloudCatalogDialog").close();
    $("cloud_enabled").checked = true;
    await $("saveSettings").onclick();
    check(
      $("activeSettings").textContent.includes("fixture-model"),
      "paused job keeps its saved executor",
    );
    const originalRequest = request;
    let control;
    request = (path, body) => {
      if (path === "control") {
        control = body;
        return Promise.resolve({ ok: true });
      }
      return originalRequest(path, body);
    };
    try {
      await $("mainAction").onclick();
      check(
        control?.mode === "resume" &&
          control.preserve_project_settings &&
          !control.settings,
        "resume keeps the existing queue settings",
      );
    } finally {
      request = originalRequest;
    }

    $("appSettings").click();
    const settingsPanel = $("updatesDialog");
    const catalogDialog = $("cloudCatalogDialog");
    const editorDialog = $("cloudEditorDialog");
    const addCloud = $("addCloudConnection");
    const manageCloud = $("manageCloudConnections");
    const cloudTitle = $("cloudConnections").querySelector("h3");
    const closeButton = $("changeCloseChoice");
    check(
      settingsPanel.contains(addCloud) &&
        settingsPanel.contains(manageCloud) &&
        !settingsPanel.querySelector(".cloud-list") &&
        Math.abs(
          cloudTitle.getBoundingClientRect().top -
            addCloud.getBoundingClientRect().top,
        ) < 16 &&
        addCloud.getBoundingClientRect().right <
          manageCloud.getBoundingClientRect().right,
      "API actions are next to the heading with no embedded list",
    );
    await addCloud.onclick();
    check(
      editorDialog.open &&
        !catalogDialog.open &&
        editorDialog.querySelector('input[type="password"]').type ===
          "password",
      "add opens only the masked-key form",
    );
    editorDialog.close();
    await manageCloud.onclick();
    check(
      catalogDialog.open &&
        catalogDialog.offsetWidth > settingsPanel.offsetWidth &&
        catalogDialog.textContent.includes("first-model") &&
        catalogDialog.textContent.includes("Все проекты"),
      "wide API catalog lists models and project scope",
    );
    const keyCard = [...catalogDialog.querySelectorAll(".cloud-entry")].find(
      (card) => card.querySelector("strong").textContent === "fixture-scoped",
    );
    [...keyCard.querySelectorAll("button")]
      .find((button) => button.textContent === "Редактировать")
      .click();
    const nameField = editorDialog.querySelector("input");
    check(
      editorDialog.open &&
        catalogDialog.open &&
        nameField.value === "fixture-scoped",
      "edit opens the selected key form above the catalog",
    );
    nameField.value = "Renamed key";
    const retrySetting = [...editorDialog.querySelectorAll("label")].find(
      (label) => label.textContent.includes("Автовозобновление"),
    ).firstElementChild;
    check(retrySetting.checked, "API auto-resume is enabled for existing keys");
    retrySetting.checked = false;
    await editorDialog
      .querySelector("form")
      .onsubmit(new Event("submit", { cancelable: true }));
    check(
      !editorDialog.open &&
        catalogDialog.open &&
        catalogDialog.textContent.includes("Renamed key"),
      "edited key returns to refreshed catalog",
    );
    check(
      (await native.cloud_connections()).find(
        (item) => item.id === "fixture-scoped",
      ).retry_unavailable === false,
      "API auto-resume can be disabled for one key",
    );
    catalogDialog.close();
    check(
      !closeButton.disabled &&
        $("closePrefsMenu").querySelector("h3 > .ux-help"),
      "close action is editable with help beside the heading",
    );
    for (const [choice, saved, label] of [
      ["tray", "tray", "Сворачивать в трей"],
      ["exit", "exit", "Закрывать и останавливать перевод"],
      ["ask", null, "Спрашивать каждый раз"],
    ]) {
      await closeButton.onclick();
      const closeDialog = $("closeChoiceDialog");
      check(closeDialog.open, "open close behavior chooser for " + choice);
      $("closeChoiceSelect").value = choice;
      await closeDialog
        .querySelector("form")
        .onsubmit(new Event("submit", { cancelable: true }));
      check(
        !closeDialog.open &&
          (await native.get_close_state()).choice === saved &&
          $("closeChoiceStatus").textContent === label,
        "persist and display close behavior " + choice,
      );
    }
    const previousUpdateState = await native.get_update_state();
    const downloadState = {
      ...previousUpdateState,
      latest: "99.0.0",
      phase: "downloading",
      mode: "files",
      message: "Скачиваем обновление…",
      downloaded: 1000000,
      total: 2000000,
      reused_files: 132,
      reused_bytes: 100000000,
    };
    displayUpdateState(downloadState);
    check(
      !$("updateTransfer").hidden &&
        $("updateTransfer").textContent === "1 / 2 МБ",
      "download cells show only transferred and total size",
    );
    displayUpdateState({
      ...downloadState,
      message: "",
      phase: "ready",
    });
    check(
      $("updateTransfer").hidden &&
        $("updateTransfer").textContent === "" &&
        $("updateMessage").hidden &&
        !$("installUpdate").hidden,
      "completed download only shows the install action",
    );
    await $("installUpdate").onclick();
    check(
      $("infoDialog").open &&
        $("infoContent").childElementCount === 1 &&
        $("infoContent").firstElementChild.id === "confirmInstallUpdate",
      "update confirmation contains only the install action",
    );
    $("infoDialog").close();
    displayUpdateState(previousUpdateState);
    settingsPanel.close();
    request = async (path, body) => {
      const response = await originalRequest(path, body);
      if (!path.startsWith("state?")) return response;
      const retryAt = Date.now() / 1000 + 30;
      Object.assign(response.jobs[0], {
        state: "running",
        worker_active: 1,
        retry_at: retryAt,
        error: "Провайдер временно недоступен: HTTP 504",
      });
      response.projects.find((item) => item.id === response.project).active = 1;
      Object.assign(response.activity[0], {
        state: "running",
        retry_at: retryAt,
      });
      return response;
    };
    try {
      await refresh(true);
      check(
        $("jobState").textContent === "Ожидание API" &&
          $("compactJobs").textContent.includes("Ожидание API") &&
          $("progressError").textContent.includes("повтор через") &&
          !$("mainAction").disabled,
        "API wait shows retry countdown and leaves pause available",
      );
      const indicator = $("projectActivityIndicator");
      check(
        !indicator.hidden &&
          getComputedStyle(indicator).animationName ===
            "project-status-pulse" &&
          $("projects").getAttribute("aria-describedby") === indicator.id &&
          !$("projects").selectedOptions[0].textContent.includes("⟳"),
        "active project shows a labeled pulse instead of a reload arrow",
      );
    } finally {
      request = originalRequest;
    }
    let phase = { state: "running", error: "Загружается локальная модель «fixture»…" };
    request = async (path, body) => {
      const response = await originalRequest(path, body);
      if (path.startsWith("state?"))
        Object.assign(response.jobs[0], phase, { provider: "local", retry_at: 0 });
      return response;
    };
    try {
      for (const [state, error, expected] of [
        ["running", phase.error, "Загрузка модели"],
        ["running", "", "Работает"],
        ["paused", "Ошибка загрузки llama.cpp", "На паузе"],
      ]) {
        phase = { state, error };
        await refresh(true);
        const diagnostic = $("compactJobs").querySelector(".compact-job-error");
        check($("jobState").textContent === expected &&
          $("compactJobs").textContent.includes(expected) &&
          document.querySelector(".parallel-queue-row").textContent.includes(expected) &&
          (state === "paused" ? diagnostic?.textContent === error && !$("progressError").hidden :
            !diagnostic && $("progressError").hidden),
          "GGUF status and diagnostics: " + expected);
      }
    } finally {
      request = originalRequest;
    }
    let newTaskPayload;
    let selectedQueuePath;
    const addedQueue = {
      id: 99,
      state: "paused",
      stage: "review",
      provider: "local",
      settings: JSON.stringify({ model: "local-fixture", context: 16000, max_output: 4096 }),
      done: 1,
      total: 3,
      current: null,
      parallel: 1,
      retry_at: 0,
    };
    request = async (path, body) => {
      if (path === "models") return {
        online: true, models: ["local-fixture", "gguf:fixture"],
        gguf: { "gguf:fixture": "Fixture" }, gguf_context: { "gguf:fixture": 4096 },
      };
      if (path === "parallel-job") {
        newTaskPayload = body;
        return { job: 99 };
      }
      if (path.startsWith("job-log?id=99"))
        return { text: "Review fixture log" };
      const response = await originalRequest(path, body);
      if (path.startsWith("queue?")) selectedQueuePath = path;
      if (path.startsWith("state?")) {
        response.jobs[0].total = 8;
        if (newTaskPayload) response.jobs.push(addedQueue);
      }
      return response;
    };
    try {
      await refresh(true);
      showView("queue");
      await $("startParallelQueue").onclick();
      const parallelForm = $("parallelQueueDialog").querySelector("form");
      const [purpose, source, , executor] =
        parallelForm.querySelectorAll("select");
      check(
        $("parallelQueueDialog").open &&
          purpose.value === "review" &&
          [...executor.options].some(
            (item) => item.value === "api:fixture-global",
          ),
        "parallel launch offers separate local and API executors",
      );
      const preset = $("queueLocalPreset");
      executor.value = "local:gguf:fixture";
      executor.onchange();
      check([...preset.options].every(o => +o.value <= 4096) &&
        preset.querySelector('[value="4096"]').text.includes("рекомендуется"),
        "GGUF recommendations fit its configured window");
      executor.value = "local:local-fixture";
      $("queueSourceLanguage").value = "German";
      executor.onchange();
      preset.value = "8192";
      preset.onchange();
      const ctx = parallelForm.querySelector('[list="queueTokenOptions_context"]');
      const output = parallelForm.querySelector('[list="queueTokenOptions_max_output"]');
      check(!preset.closest("label").hidden && ctx.value === "8192" && output.value === "1024" &&
        [...ctx.list.options].some(o => o.value === "16384") &&
        [...output.list.options].some(o => o.value === "2048"),
        "local preset fills both fields and offers independent token choices");
      await parallelForm.onsubmit(new Event("submit", { cancelable: true }));
      check(
        newTaskPayload.stage === "review" &&
          newTaskPayload.settings.context === 8192 &&
          newTaskPayload.settings.max_output === 1024 &&
          newTaskPayload.settings.source_language === "German" &&
          $("queueTargetLanguage").tagName === "SELECT" &&
          newTaskPayload.settings.model === "local-fixture" &&
          studioState.job.id === 99 &&
          selectedQueuePath.endsWith("&job=99") &&
          $("jobLog").textContent.includes("Review fixture log"),
        "parallel selection targets the new task and its own queue and log",
      );
      showView("home");
      const chain = $("jobChain");
      const chainRow = chain.querySelector(".queue-chain-row");
      const identity = chainRow.querySelector(".queue-chain-identity");
      const parameters = chainRow.querySelector(".queue-parameters");
      chain.style.width = "960px";
      check(
        identity.getBoundingClientRect().width > 0 &&
          parameters.getBoundingClientRect().left >= identity.getBoundingClientRect().right &&
          parameters.children.length === 4 &&
          parameters.textContent.includes("токенов") &&
          !chainRow.querySelector(".hint"),
        "processing queues show the four parameter groups next to the model",
      );
      chain.style.width = "330px";
      check(
        parameters.getBoundingClientRect().top >= identity.getBoundingClientRect().bottom &&
          chainRow.scrollWidth <= chainRow.clientWidth,
        "processing queue parameters wrap without horizontal overflow",
      );
      chain.style.width = "";
      showView("queue");
      const queueRow = document.querySelector('.parallel-queue-row[data-job="99"]');
      const reviewTitle = queueRow.querySelector(".parallel-queue-title");
      const queueList = queueRow.parentElement;
      queueList.style.maxWidth = "360px";
      const more = [...queueRow.querySelectorAll("button")].find(
        (item) => item.textContent === "Настройки",
      );
      const bounds = () => [
        queueRow.getBoundingClientRect().height,
        reviewTitle.getBoundingClientRect().width,
        reviewTitle.getBoundingClientRect().height,
      ];
      const closedBounds = bounds();
      await more.onclick();
      const reviewOptions = $("parallelQueueDialog");
      check(preset.value === "" && ctx.value === "16000" && output.value === "4096",
        "opening an existing local queue preserves custom values");
      preset.value = "16384";
      preset.onchange();
      output.value = "1800";
      output.dispatchEvent(new Event("input"));
      check(preset.value === "" && ctx.value === "16384" && output.value === "1800",
        "editing a preset retains the custom token pair");
      check(
        reviewOptions.open &&
          bounds().every((value, index) => value === closedBounds[index]) &&
          closedBounds[2] < 70 &&
          queueRow.querySelector(".queue-parameters").textContent.includes("Лимит ответа"),
        "queue settings open directly and keep the narrow card and title unchanged",
      );
      queueList.style.maxWidth = "";
      const action = (name) =>
        [...reviewOptions.querySelectorAll("button")].find(
          (item) => item.textContent === name,
        );
      await action("Журнал").onclick();
      check(
        $("fullJobLog").open &&
          $("fullJobLog").textContent.includes("Review fixture log"),
        "queue menu opens a separate journal for the selected task",
      );
      $("fullJobLog").close();
      const remove = action("Удалить очередь");
      remove.click();
      check(
        !reviewOptions.open &&
          $("infoDialog").open &&
          $("infoTitle").textContent.includes("#99") &&
          $("infoContent").querySelector("button.queue-remove").textContent === "Удалить очередь",
        "removing a queue requires confirmation and names the affected queue",
      );
      $("infoDialog").close();
      await more.onclick();
      check(
        $("parallelQueueDialog").open &&
          $("parallelQueueDialogTitle").textContent.includes("#99") &&
          !$("parallelQueueDialog").querySelector(".parallel-tuning").hidden &&
          [...parallelForm.querySelectorAll("label")].some((item) =>
            item.textContent.includes("Лимит ответа, токенов"),
          ),
        "queue settings name tokens and show an independent configuration form",
      );
      $("parallelQueueDialog").close();
      await $("splitParallelQueue").onclick();
      check(
        $("parallelQueueDialog").open &&
          purpose.value === "translate" &&
          !!source.value &&
          $("parallelQueueDialogTitle").textContent === "Разделить очередь",
        "split chooses a live translation queue and preserves its stage",
      );
      const target = +source.value;
      executor.value = "api:fixture-global";
      executor.onchange();
      const apiModel = parallelForm.querySelector("[list=parallelCloudModels]");
      apiModel.value = "deepseek-v4.1-flash-1017-uncensored";
      apiModel.dispatchEvent(new Event("input"));
      const outputLimit = [...parallelForm.querySelectorAll("label")]
        .find((item) => item.textContent.includes("Лимит ответа, токенов"))
        .querySelector("input");
      const contextMode = [...parallelForm.querySelectorAll("label")]
        .find((item) => item.textContent.includes("Параметры модели API"))
        .querySelector("select");
      check(
        contextMode.value === "auto" && outputLimit.disabled &&
          preset.closest("label").hidden && !outputLimit.list,
        "new API queues select recommended context automatically",
      );
      contextMode.value = "manual";
      contextMode.onchange();
      check(
        !outputLimit.disabled && outputLimit.value === "4096",
        "switching to manual starts at the current recommendation",
      );
      contextMode.value = "auto";
      contextMode.onchange();
      await parallelForm.onsubmit(new Event("submit", { cancelable: true }));
      check(
        newTaskPayload.split_from === target &&
          newTaskPayload.provider === "cloud" &&
          newTaskPayload.settings.cloud_connection === "fixture-global" &&
          newTaskPayload.settings.cloud_model === "deepseek-v4.1-flash-1017-uncensored" &&
          newTaskPayload.settings.context === 32768 &&
          newTaskPayload.settings.max_output === 4096 &&
          newTaskPayload.settings.cloud_tuning === "auto",
        "split sends source queue and new API executor independently",
      );
    } finally {
      request = originalRequest;
    }
    window.__featureProbe = { passed: true, checks };
  } catch (error) {
    window.__featureProbe = {
      passed: false,
      checks,
      error: error.message,
      stack: error.stack,
    };
  }
})();
