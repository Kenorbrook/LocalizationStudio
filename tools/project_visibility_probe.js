void (async () => {
  try {
    for (let i = 0; i < 20 && !studioState.snapshot; i++)
      await new Promise((r) => setTimeout(r, 100));
    const expected = window.__visibilityProject;
    for (let i = 0; i < 3; i++) await refresh();
    if (studioState.project !== expected)
      throw Error("Finished project was replaced by another selection");
    if (
      ![...$("projects").options].some(
        (option) => Number(option.value) === expected,
      )
    )
      throw Error("Finished project disappeared from selector");
    if (studioState.snapshot.counts.translated !== 1)
      throw Error("Saved translation is unavailable");
    const button = $("projectArchiveMenu");
    if (
      !document.querySelector("#projectSidebar").contains(button) ||
      !button.getClientRects().length
    )
      throw Error("Archive button is not visible beside projects");
    const picker = $("projects").getBoundingClientRect();
    const archiveButton = button.getBoundingClientRect();
    if (
      picker.width < 120 ||
      Math.abs(picker.width - archiveButton.width) > 2 ||
      archiveButton.top < picker.bottom
    )
      throw Error(
        "Project selector and archive button do not have full separate rows",
      );
    const other = studioState.snapshot.projects.find((p) => p.id !== expected);
    {
      const fetchBefore = window.fetch;
      let rejectState;
      window.fetch = (url, options) =>
        url.startsWith(`/api/state?project=${other.id}&`)
          ? new Promise((resolve, reject) => {
              rejectState = reject;
            })
          : fetchBefore(url, options);
      try {
        const opening = switchProject(other.id);
        if ($("projectLoading").hidden || !$("projectLoadingStage").textContent)
          throw Error("Opening stage is missing");
        rejectState(Error("Fixture state error"));
        await opening;
        if (
          studioState.project !== expected ||
          document.body.dataset.switchingProject ||
          $("retryProjectLoad").hidden ||
          !$("projectLoadingStage").textContent.includes("Fixture state error")
        )
          throw Error("Failed project opening blocked the existing workspace");
      } finally {
        window.fetch = fetchBefore;
      }
      let releaseConnections;
      const detailsGate = new Promise(
        (resolve) => (releaseConnections = resolve),
      );
      window.fetch = async (url, options) => {
        if (url === "/api/connections") await detailsGate;
        return fetchBefore(url, options);
      };
      try {
        await Promise.race([
          $("retryProjectLoad").onclick(),
          new Promise((_, reject) =>
            setTimeout(
              () => reject(Error("Project waited for ancillary connections")),
              2500,
            ),
          ),
        ]);
        if (studioState.project !== other.id || !$("projectLoading").hidden)
          throw Error(
            "Retry did not open the project before ancillary details",
          );
      } finally {
        window.fetch = fetchBefore;
        releaseConnections();
      }
      await switchProject(expected);
    }
    const root = studioState.snapshot.projects.find(
      (p) => p.id === expected,
    ).root;
    button.click();
    if (!$("projectManager").open) throw Error("Archive menu did not open");
    $("projectManagerClose").click();
    await $("hideProject").onclick();
    if (
      [...$("projects").options].some(
        (option) => Number(option.value) === expected,
      )
    )
      throw Error("Archived project still appears");
    await $("hiddenProjects").onclick();
    let comment = $(`archiveComment${expected}`);
    const card = comment.closest(".project-archive-card");
    if (!card.querySelector("time")?.dateTime)
      throw Error("Archived project has no date");
    card.querySelector(".archive-comment-edit").click();
    comment.value = "Neutral archive comment";
    await comment.form.onsubmit(new Event("submit", { cancelable: true }));
    $("infoDialog").close();
    await $("hiddenProjects").onclick();
    comment = $(`archiveComment${expected}`);
    if (
      comment.closest(".project-archive-card").querySelector(".archive-note")
        .textContent !== "Neutral archive comment"
    )
      throw Error("Archive comment did not persist");
    $("infoDialog").close();
    $("newProject").click();
    $("rootPath").value = root;
    await $("openProject").onclick();
    if (
      studioState.project !== expected ||
      !$("toast").textContent.includes("восстановлен из архива")
    )
      throw Error("Reopening the folder failed to restore the project");
    $("newProject").click();
    await $("openProject").onclick();
    if (
      !$("toast").textContent.includes("уже добавлен") ||
      studioState.snapshot.projects.length !== 2
    )
      throw Error("Duplicate opening was not identified");
    window.__featureProbe = {
      passed: true,
      project: studioState.project,
      checks: {
        completed_project_visible: true,
        selection_survives_refresh: true,
        translation_available: true,
        archive_visible: true,
        same_folder_restores: true,
        duplicate_warns: true,
      },
    };
  } catch (error) {
    window.__featureProbe = {
      passed: false,
      error: error.message,
      stack: error.stack,
    };
  }
})();
