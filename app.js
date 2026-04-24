(function () {
  "use strict";

  const config = window.COK_CONFIG || {};
  const API_TIMEOUT_MS = Number(config.API_TIMEOUT_MS || 12000);
  const PASSCODE_HASH_HEX = [
    "21eb478c997305f06e5e0d043d3ec5ac",
    "c63a85938da69e14f239f34a8348fc54"
  ].join("");

  const state = {
    view: "landing",
    mode: "view",
    recipes: [],
    filtered: [],
    selectedId: null,
    searchText: "",
    draftSnapshot: null,
    pendingUnlockTarget: "",
    pendingRequests: 0
  };

  const el = {
    views: {
      landing: document.getElementById("view-landing"),
      cookbook: document.getElementById("view-cookbook"),
      recipe: document.getElementById("view-recipe")
    },
    btnAddNew: document.getElementById("btn-add-new"),
    btnOpenCookbook: document.getElementById("btn-open-cookbook"),
    btnCookbookBack: document.getElementById("btn-cookbook-back"),
    cookbookGrid: document.getElementById("cookbook-grid"),
    cookbookStatus: document.getElementById("cookbook-status"),
    searchInput: document.getElementById("search-input"),
    btnRecipeBack: document.getElementById("btn-recipe-back"),
    btnEdit: document.getElementById("btn-edit"),
    recipeModeLabel: document.getElementById("recipe-mode-label"),
    recipeLastModified: document.getElementById("recipe-last-modified"),
    form: document.getElementById("recipe-form"),
    fieldName: document.getElementById("field-name"),
    fieldProtein: document.getElementById("field-protein"),
    fieldVegetable: document.getElementById("field-vegetable"),
    fieldOther: document.getElementById("field-other"),
    fieldInstructions: document.getElementById("field-instructions"),
    btnSubmit: document.getElementById("btn-submit"),
    btnDiscard: document.getElementById("btn-discard"),
    btnCancelAdd: document.getElementById("btn-cancel-add"),
    btnDelete: document.getElementById("btn-delete"),
    passcodeModal: document.getElementById("passcode-modal"),
    passcodeForm: document.getElementById("passcode-form"),
    passcodeInput: document.getElementById("passcode-input"),
    passcodeStatus: document.getElementById("passcode-status"),
    btnPasscodeCancel: document.getElementById("btn-passcode-cancel"),
    globalLoading: document.getElementById("global-loading"),
    globalLoadingText: document.getElementById("global-loading-text")
  };

  function init() {
    registerServiceWorker();
    wireEvents();
    showView("landing");
  }

  function registerServiceWorker() {
    if (!("serviceWorker" in navigator)) {
      return;
    }

    window.addEventListener("load", () => {
      navigator.serviceWorker.register("./sw.js").catch(() => {
        // Fail silently in UI; app still works online.
      });
    });
  }

  function wireEvents() {
    el.btnAddNew.addEventListener("click", onRequestAdd);
    el.btnOpenCookbook.addEventListener("click", () => openCookbookView());
    el.btnCookbookBack.addEventListener("click", () => showView("landing"));
    el.btnRecipeBack.addEventListener("click", () => openCookbookView());
    el.btnEdit.addEventListener("click", onRequestEdit);
    el.btnDiscard.addEventListener("click", onDiscardEdit);
    el.btnCancelAdd.addEventListener("click", () => showView("landing"));
    el.btnDelete.addEventListener("click", onSoftDelete);
    el.form.addEventListener("submit", onSubmitRecipe);

    const debouncedSearch = debounce((value) => {
      state.searchText = value;
      applySearch();
      renderCookbookGrid();
    }, config.SEARCH_DEBOUNCE_MS || 220);

    el.searchInput.addEventListener("input", (event) => debouncedSearch(event.target.value || ""));

    el.passcodeForm.addEventListener("submit", onPasscodeSubmit);
    el.btnPasscodeCancel.addEventListener("click", () => {
      closePasscodeModal();
      el.passcodeInput.value = "";
      el.passcodeStatus.textContent = "";
    });
  }

  function onRequestAdd() {
    if (hasValidFrontendUnlock()) {
      openRecipeAddMode();
      return;
    }

    state.pendingUnlockTarget = "add";
    el.passcodeInput.value = "";
    el.passcodeStatus.textContent = "";
    openPasscodeModal();
  }

  function showView(viewName) {
    state.view = viewName;
    Object.entries(el.views).forEach(([key, node]) => {
      node.classList.toggle("is-active", key === viewName);
    });
  }

  async function openCookbookView() {
    showView("cookbook");
    el.cookbookStatus.textContent = "Loading recipes...";

    if (!config.API_URL) {
      el.cookbookStatus.textContent = "Set API_URL in config.js first.";
      return;
    }

    const response = await withLoading("Loading recipes...", () => apiCall("list", {}));
    if (!response.ok) {
      el.cookbookStatus.textContent = response.error || "Failed to load recipes.";
      return;
    }

    state.recipes = sortByLastModified(response.recipes || []);
    applySearch();
    renderCookbookGrid();
    el.cookbookStatus.textContent = `${state.filtered.length} recipe(s)`;
  }

  function renderCookbookGrid() {
    el.cookbookGrid.innerHTML = "";

    if (!state.filtered.length) {
      const empty = document.createElement("p");
      empty.className = "status";
      empty.textContent = "No matching recipes.";
      el.cookbookGrid.appendChild(empty);
      return;
    }

    state.filtered.forEach((recipe) => {
      const card = document.createElement("article");
      card.className = "cabinet-card";
      card.innerHTML = `
        <h3>${escapeHtml(recipe.name || "Untitled")}</h3>
        <p>Updated ${formatDate(recipe.lastModified)}</p>
      `;
      card.addEventListener("click", () => openRecipeView(recipe.id));
      el.cookbookGrid.appendChild(card);
    });
  }

  async function openRecipeView(recipeId) {
    state.selectedId = recipeId;
    state.mode = "view";

    const cached = state.recipes.find((r) => r.id === recipeId);
    if (cached) {
      setFormFromRecipe(cached);
    }

    const response = await withLoading("Loading recipe...", () => apiCall("get", { id: recipeId }));
    if (response.ok && response.recipe) {
      setFormFromRecipe(response.recipe);
      upsertRecipeInState(response.recipe);
    }

    configureRecipeMode("view");
    showView("recipe");
  }

  function openRecipeAddMode() {
    state.selectedId = null;
    state.mode = "add";
    setFormFromRecipe({
      name: "",
      protein: "",
      vegetable: "",
      otherIngredients: "",
      instructions: "",
      lastModified: ""
    });
    configureRecipeMode("add");
    showView("recipe");
  }

  function configureRecipeMode(mode) {
    state.mode = mode;
    const readOnly = mode === "view";

    [
      el.fieldName,
      el.fieldProtein,
      el.fieldVegetable,
      el.fieldOther,
      el.fieldInstructions
    ].forEach((field) => {
      field.readOnly = readOnly;
      field.disabled = false;
    });

    const isAdd = mode === "add";
    const isEdit = mode === "edit";
    const isView = mode === "view";

    el.recipeModeLabel.textContent = isAdd
      ? "Add mode"
      : isEdit
      ? "Edit mode"
      : "View mode";

    el.btnEdit.hidden = !isView;
    el.btnSubmit.hidden = isView;
    el.btnDiscard.hidden = !(isEdit);
    el.btnCancelAdd.hidden = !isAdd;
    el.btnDelete.hidden = !isEdit;
  }

  function setFormFromRecipe(recipe) {
    el.fieldName.value = recipe.name || "";
    el.fieldProtein.value = recipe.protein || "";
    el.fieldVegetable.value = recipe.vegetable || "";
    el.fieldOther.value = recipe.otherIngredients || "";
    el.fieldInstructions.value = recipe.instructions || "";
    el.recipeLastModified.textContent = recipe.lastModified
      ? `Last modified: ${formatDate(recipe.lastModified)}`
      : "";
  }

  function getRecipePayloadFromForm() {
    return {
      id: state.selectedId,
      name: el.fieldName.value.trim(),
      protein: el.fieldProtein.value.trim(),
      vegetable: el.fieldVegetable.value.trim(),
      otherIngredients: el.fieldOther.value.trim(),
      instructions: el.fieldInstructions.value
    };
  }

  async function onSubmitRecipe(event) {
    event.preventDefault();

    const payload = getRecipePayloadFromForm();
    if (!payload.name) {
      alert("Name is required.");
      return;
    }

    if (state.mode === "add") {
      const response = await withLoading("Saving new recipe...", () => apiCall("create", payload));
      if (!response.ok) {
        alert(response.error || "Create failed.");
        return;
      }
      upsertRecipeInState(response.recipe);
      await openCookbookView();
      return;
    }

    if (state.mode === "edit") {
      const response = await withLoading("Updating recipe...", () => apiCall("update", payload));
      if (!response.ok) {
        alert(response.error || "Update failed.");
        return;
      }

      upsertRecipeInState(response.recipe);
      setFormFromRecipe(response.recipe);
      configureRecipeMode("view");
    }
  }

  async function onRequestEdit() {
    if (!state.selectedId) {
      return;
    }

    if (hasValidFrontendUnlock()) {
      state.draftSnapshot = getRecipePayloadFromForm();
      configureRecipeMode("edit");
      return;
    }

    state.pendingUnlockTarget = "edit";
    el.passcodeInput.value = "";
    el.passcodeStatus.textContent = "";
    openPasscodeModal();
  }

  function onDiscardEdit() {
    const current = state.recipes.find((r) => r.id === state.selectedId);
    if (current) {
      setFormFromRecipe(current);
    }
    configureRecipeMode("view");
  }

  async function onSoftDelete() {
    if (!state.selectedId) {
      return;
    }

    const confirmed = window.confirm("Soft delete this recipe?");
    if (!confirmed) {
      return;
    }

    const response = await withLoading("Deleting recipe...", () =>
      apiCall("softDelete", { id: state.selectedId })
    );
    if (!response.ok) {
      alert(response.error || "Delete failed.");
      return;
    }

    state.recipes = state.recipes.filter((recipe) => recipe.id !== state.selectedId);
    state.selectedId = null;
    await openCookbookView();
  }

  async function onPasscodeSubmit(event) {
    event.preventDefault();
    const passcode = el.passcodeInput.value.trim();

    if (!passcode) {
      el.passcodeStatus.textContent = "Passcode required.";
      return;
    }

    const isValidPasscode = await withLoading("Unlocking...", () => verifyPasscode(passcode));
    if (!isValidPasscode) {
      el.passcodeStatus.textContent = "Incorrect passcode.";
      return;
    }

    setFrontendUnlock();
    closePasscodeModal();

    if (state.pendingUnlockTarget === "add") {
      openRecipeAddMode();
    } else {
      configureRecipeMode("edit");
    }

    state.pendingUnlockTarget = "";
    el.passcodeInput.value = "";
    el.passcodeStatus.textContent = "";
  }

  async function apiCall(action, payload) {
    if (!config.API_URL) {
      return { ok: false, error: "API_URL missing in config.js" };
    }

    try {
      const body = new URLSearchParams();
      body.set("action", action);
      body.set("payload", JSON.stringify(payload || {}));

      const controller = new AbortController();
      const timeoutId = window.setTimeout(() => controller.abort(), API_TIMEOUT_MS);

      let response;
      try {
        response = await fetch(config.API_URL, {
          method: "POST",
          body,
          signal: controller.signal
        });
      } finally {
        window.clearTimeout(timeoutId);
      }

      const raw = await response.text();
      let data;
      try {
        data = JSON.parse(raw);
      } catch (parseError) {
        return {
          ok: false,
          error: `API returned non-JSON response (HTTP ${response.status}). Verify Apps Script deployment and URL.`
        };
      }
      if (typeof data.ok !== "boolean") {
        return { ok: false, error: "Unexpected API response." };
      }
      return data;
    } catch (error) {
      if (error && error.name === "AbortError") {
        return {
          ok: false,
          error: `Request timed out after ${Math.round(API_TIMEOUT_MS / 1000)}s. Check Apps Script deployment and try again.`
        };
      }

      return {
        ok: false,
        error: "Network request failed. Check Apps Script URL, deployment access, and browser CORS console logs."
      };
    }
  }

  function applySearch() {
    const q = normalize(state.searchText);
    if (!q) {
      state.filtered = [...state.recipes];
      return;
    }

    const scored = state.recipes
      .map((recipe) => ({ recipe, score: fuzzyScore(recipe, q) }))
      .filter((item) => item.score > 0)
      .sort((a, b) => b.score - a.score || compareByLastModifiedDesc(a.recipe, b.recipe));

    state.filtered = scored.map((item) => item.recipe);
  }

  function fuzzyScore(recipe, query) {
    const fields = [recipe.name, recipe.protein, recipe.vegetable, recipe.otherIngredients]
      .filter(Boolean)
      .join(" ")
      .toLowerCase();

    if (!fields) {
      return 0;
    }

    if (fields.includes(query)) {
      return 100;
    }

    const tokens = query.split(/\s+/).filter(Boolean);
    let score = 0;
    tokens.forEach((token) => {
      if (fields.includes(token)) {
        score += 25;
      } else if (isSubsequence(token, fields)) {
        score += 10;
      }
    });

    return score;
  }

  function isSubsequence(needle, haystack) {
    let index = 0;
    for (let i = 0; i < haystack.length && index < needle.length; i += 1) {
      if (haystack[i] === needle[index]) {
        index += 1;
      }
    }
    return index === needle.length;
  }

  function normalize(value) {
    return String(value || "")
      .trim()
      .toLowerCase();
  }

  function sortByLastModified(recipes) {
    return [...recipes].sort(compareByLastModifiedDesc);
  }

  function compareByLastModifiedDesc(a, b) {
    const aTime = Date.parse(a.lastModified || 0);
    const bTime = Date.parse(b.lastModified || 0);
    return bTime - aTime;
  }

  function upsertRecipeInState(recipe) {
    const index = state.recipes.findIndex((item) => item.id === recipe.id);
    if (index >= 0) {
      state.recipes[index] = recipe;
    } else {
      state.recipes.push(recipe);
    }
    state.recipes = sortByLastModified(state.recipes);
  }

  function setFrontendUnlock() {
    const expiresAt = new Date(Date.now() + (config.TOKEN_TTL_MS || 21600000)).toISOString();
    localStorage.setItem("cok.frontend.unlock", "1");
    localStorage.setItem("cok.frontend.unlock.expiresAt", expiresAt);
  }

  function hasValidFrontendUnlock() {
    const unlock = localStorage.getItem("cok.frontend.unlock");
    const expiresAt = localStorage.getItem("cok.frontend.unlock.expiresAt");
    if (!unlock || !expiresAt) {
      return false;
    }

    const expiryTime = Date.parse(expiresAt);
    if (!Number.isFinite(expiryTime) || Date.now() >= expiryTime) {
      clearFrontendUnlock();
      return false;
    }

    return true;
  }

  function clearFrontendUnlock() {
    localStorage.removeItem("cok.frontend.unlock");
    localStorage.removeItem("cok.frontend.unlock.expiresAt");
  }

  function openPasscodeModal() {
    if (typeof el.passcodeModal.showModal === "function") {
      el.passcodeModal.showModal();
    }
  }

  function closePasscodeModal() {
    if (typeof el.passcodeModal.close === "function") {
      el.passcodeModal.close();
    }
  }

  async function withLoading(message, work) {
    startLoading(message || "Loading...");
    try {
      return await work();
    } finally {
      stopLoading();
    }
  }

  function startLoading(message) {
    state.pendingRequests += 1;
    if (el.globalLoadingText) {
      el.globalLoadingText.textContent = message || "Loading...";
    }
    if (el.globalLoading) {
      el.globalLoading.hidden = false;
    }
    document.body.classList.add("is-loading");
  }

  function stopLoading() {
    state.pendingRequests = Math.max(0, state.pendingRequests - 1);
    if (state.pendingRequests > 0) {
      return;
    }

    if (el.globalLoading) {
      el.globalLoading.hidden = true;
    }
    document.body.classList.remove("is-loading");
  }

  async function verifyPasscode(value) {
    if (!window.crypto || !window.crypto.subtle) {
      return false;
    }

    const hashHex = await digestSha256Hex(value);
    return constantTimeEquals(hashHex, PASSCODE_HASH_HEX);
  }

  async function digestSha256Hex(text) {
    const encoded = new TextEncoder().encode(String(text || ""));
    const hashBuffer = await window.crypto.subtle.digest("SHA-256", encoded);
    const bytes = new Uint8Array(hashBuffer);

    let hex = "";
    for (let i = 0; i < bytes.length; i += 1) {
      hex += bytes[i].toString(16).padStart(2, "0");
    }
    return hex;
  }

  function constantTimeEquals(a, b) {
    const left = String(a || "");
    const right = String(b || "");
    if (left.length !== right.length) {
      return false;
    }

    let diff = 0;
    for (let i = 0; i < left.length; i += 1) {
      diff |= left.charCodeAt(i) ^ right.charCodeAt(i);
    }

    return diff === 0;
  }

  function formatDate(value) {
    if (!value) {
      return "-";
    }
    const parsed = new Date(value);
    if (Number.isNaN(parsed.getTime())) {
      return String(value);
    }

    return parsed.toLocaleString([], {
      year: "numeric",
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit"
    });
  }

  function escapeHtml(text) {
    return String(text)
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;")
      .replaceAll("'", "&#039;");
  }

  function debounce(fn, delay) {
    let timeoutId = 0;
    return function debounced(...args) {
      window.clearTimeout(timeoutId);
      timeoutId = window.setTimeout(() => fn.apply(this, args), delay);
    };
  }

  init();
})();
