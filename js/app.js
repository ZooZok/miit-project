(function () {
  "use strict";

  const DATA = window.CAMPUS_DATA;
  if (!DATA) {
    return;
  }

  const MIN_ZOOM = 1;
  const MAX_ZOOM = 6;
  const ZOOM_STEP = 1.25;

  const state = {
    buildingId: DATA.defaultBuildingId,
    floor: DATA.defaultFloor,
    selectedId: null,
    catalogFilter: "all",
    catalogOpen: false,
    scale: 1,
    tx: 0,
    ty: 0,
    baseWidth: 800,
    baseHeight: 560,
    isDragging: false,
    dragMoved: false,
    dragStartX: 0,
    dragStartY: 0,
    dragStartTx: 0,
    dragStartTy: 0,
    currentMatches: [],
    highlightedSuggestionIndex: -1,
    followRafId: 0
  };

  const els = {
    buildingSelect: document.getElementById("building-select"),
    floorSelect: document.getElementById("floor-select"),
    floorPills: document.getElementById("floor-pills"),
    locationCountBadge: document.getElementById("location-count-badge"),

    searchForm: document.getElementById("search-form"),
    searchInput: document.getElementById("search-input"),
    searchClearBtn: document.getElementById("search-clear-btn"),
    searchSuggestions: document.getElementById("search-suggestions"),

    catalogToggleBtn: document.getElementById("catalog-toggle-btn"),
    catalogDrawer: document.getElementById("catalog-drawer"),
    catalogCloseBtn: document.getElementById("catalog-close-btn"),
    catalogDrawerTitle: document.getElementById("catalog-drawer-title"),
    catalogDrawerSub: document.getElementById("catalog-drawer-sub"),
    categoryChips: Array.from(document.querySelectorAll("[data-catalog-filter]")),
    countAll: document.getElementById("count-all"),
    catalogList: document.getElementById("catalog-list"),

    mapViewport: document.getElementById("map-viewport"),
    mapTransformLayer: document.getElementById("map-transform-layer"),
    mapStage: document.getElementById("map-stage"),
    mapSvgHost: document.getElementById("map-svg-host"),
    mapOverlay: document.getElementById("map-overlay"),
    mapPin: document.getElementById("map-pin"),

    infoCard: document.getElementById("info-card"),
    infoTypeBadge: document.getElementById("info-type-badge"),
    infoTitle: document.getElementById("info-title"),
    infoWing: document.getElementById("info-wing"),
    infoDescription: document.getElementById("info-description"),
    infoFocusBtn: document.getElementById("info-focus-btn"),
    infoCloseBtn: document.getElementById("info-close-btn"),

    zoomInBtn: document.getElementById("zoom-in-btn"),
    zoomOutBtn: document.getElementById("zoom-out-btn"),
    resetViewBtn: document.getElementById("reset-view-btn"),
    zoomPercentBadge: document.getElementById("zoom-percent-badge"),

    emptyState: document.getElementById("empty-state"),
    emptyStateSubtitle: document.getElementById("empty-state-subtitle"),
    goDefaultBtn: document.getElementById("go-default-btn")
  };

  let zoneElements = new Map();
  let catalogElements = new Map();

  function formatObjectCount(count) {
    const mod100 = count % 100;
    const mod10 = count % 10;
    let word = "объектов";
    if (mod100 < 11 || mod100 > 14) {
      if (mod10 === 1) word = "объект";
      else if (mod10 >= 2 && mod10 <= 4) word = "объекта";
    }
    return count + " " + word;
  }

  function getBuildingById(buildingId) {
    return DATA.buildings.find(function (b) {
      return b.id === buildingId;
    });
  }

  function getPlan(buildingId, floor) {
    return DATA.plans[buildingId + "-" + floor] || null;
  }

  function getActivePlan() {
    return getPlan(state.buildingId, state.floor);
  }

  function getDefaultPlan() {
    return getPlan(DATA.defaultBuildingId, DATA.defaultFloor);
  }

  // ------------------------------------------------------------------------
  // Инициализация корпуса и этажей
  // ------------------------------------------------------------------------
  function populateBuildingSelect() {
    els.buildingSelect.textContent = "";
    DATA.buildings.forEach(function (b) {
      const opt = document.createElement("option");
      opt.value = b.id;
      opt.textContent = b.name;
      els.buildingSelect.appendChild(opt);
    });
    els.buildingSelect.value = state.buildingId;
  }

  function populateFloorSelect() {
    const building = getBuildingById(state.buildingId) || DATA.buildings[0];
    if (!building) {
      return;
    }

    if (!building.floors.includes(state.floor)) {
      state.floor = building.floors[0];
    }

    els.floorSelect.textContent = "";
    els.floorPills.textContent = "";

    building.floors.forEach(function (fl) {
      const planExists = Boolean(getPlan(state.buildingId, fl));

      const opt = document.createElement("option");
      opt.value = String(fl);
      opt.textContent = fl + " этаж" + (planExists ? "" : " (скоро)");
      els.floorSelect.appendChild(opt);

      const pill = document.createElement("button");
      pill.type = "button";
      pill.className = "floor-pill" + (planExists ? " has-plan" : "") + (fl === state.floor ? " is-active" : "");
      pill.textContent = String(fl);
      pill.setAttribute("aria-pressed", fl === state.floor ? "true" : "false");
      pill.title = fl + " этаж" + (planExists ? " · план доступен" : " · план в разработке");
      pill.addEventListener("click", function () {
        if (state.floor === fl) {
          return;
        }
        state.floor = fl;
        populateFloorSelect();
        updateViewAvailability();
        updateHash();
      });
      els.floorPills.appendChild(pill);
    });

    els.floorSelect.value = String(state.floor);
  }

  function updateHeaderLocationLabel() {
    const building = getBuildingById(state.buildingId);
    const buildingName = building ? building.name : "";
    const plan = getActivePlan();
    els.locationCountBadge.textContent = plan ? String(plan.items.length) : "0";
    els.catalogDrawerTitle.textContent = buildingName + " · " + state.floor + " этаж";
    els.catalogDrawerSub.textContent = plan ? formatObjectCount(plan.items.length) : "План в разработке";
  }

  // ------------------------------------------------------------------------
  // Шторка списка объектов и фильтры категорий
  // ------------------------------------------------------------------------
  function setCatalogOpen(open) {
    state.catalogOpen = Boolean(open);
    els.catalogDrawer.hidden = !state.catalogOpen;
    els.catalogToggleBtn.setAttribute("aria-expanded", state.catalogOpen ? "true" : "false");
  }

  function syncCategoryChips() {
    els.categoryChips.forEach(function (chip) {
      const filter = chip.dataset.catalogFilter;
      const active = filter === state.catalogFilter;
      chip.classList.toggle("is-active", active);
      chip.setAttribute("aria-pressed", active ? "true" : "false");
    });
    renderCatalogList();
    syncMapFilterHighlight();
  }

  function syncMapFilterHighlight() {
    const plan = getActivePlan();
    if (!plan) {
      return;
    }
    const filter = state.catalogFilter;
    zoneElements.forEach(function (btn, id) {
      const item = plan.items.find(function (entry) {
        return entry.id === id;
      });
      if (!item) {
        return;
      }
      if (filter === "all") {
        btn.classList.remove("is-filtered-match", "is-filtered-dim");
      } else {
        const matches = item.type === filter;
        btn.classList.toggle("is-filtered-match", matches);
        btn.classList.toggle("is-filtered-dim", !matches && id !== state.selectedId);
      }
    });
  }

  function renderCatalogList() {
    const plan = getActivePlan();
    els.catalogList.textContent = "";
    catalogElements.clear();

    if (!plan) {
      els.countAll.textContent = "0";
      const empty = document.createElement("li");
      empty.className = "catalog-empty";
      empty.textContent = "Выберите 3 корпус, 3 или 5 этаж для просмотра объектов.";
      els.catalogList.appendChild(empty);
      return;
    }

    els.countAll.textContent = String(plan.items.length);

    const filtered = plan.items.filter(function (item) {
      return state.catalogFilter === "all" || item.type === state.catalogFilter;
    });

    if (filtered.length === 0) {
      const empty = document.createElement("li");
      empty.className = "catalog-empty";
      empty.textContent = "В этой категории нет объектов.";
      els.catalogList.appendChild(empty);
      return;
    }

    filtered.forEach(function (item) {
      const li = document.createElement("li");
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "catalog-item-btn" + (item.id === state.selectedId ? " is-selected" : "");

      const left = document.createElement("span");
      left.className = "catalog-item-left";

      const dot = document.createElement("span");
      dot.className = "legend-dot legend-dot--" + item.type;

      const txt = document.createElement("span");
      txt.className = "catalog-item-text";

      const title = document.createElement("span");
      title.className = "catalog-item-title";
      title.textContent = item.title;

      const wing = document.createElement("span");
      wing.className = "catalog-item-wing";
      wing.textContent = item.wing;

      txt.appendChild(title);
      txt.appendChild(wing);
      left.appendChild(dot);
      left.appendChild(txt);

      const badge = document.createElement("span");
      badge.className = "suggestion-badge suggestion-badge--" + item.type;
      badge.textContent = DATA.typeLabels[item.type] || "";

      btn.appendChild(left);
      btn.appendChild(badge);

      btn.addEventListener("click", function () {
        selectItem(item.id, { planKey: state.buildingId + "-" + state.floor, focus: true });
        if (window.innerWidth <= 900) {
          setCatalogOpen(false);
        }
      });

      li.appendChild(btn);
      els.catalogList.appendChild(li);
      catalogElements.set(item.id, btn);
    });
  }

  // ------------------------------------------------------------------------
  // Схема этажа и интерактивные зоны
  // ------------------------------------------------------------------------
  function renderMapSvg(planKey) {
    if (!els.mapSvgHost) {
      return;
    }
    const svgMap = window.CAMPUS_SVG_PLANS || {};
    const svgText = svgMap[planKey];
    if (!svgText) {
      els.mapSvgHost.textContent = "";
      els.mapSvgHost.dataset.loadedKey = "";
      return;
    }
    if (els.mapSvgHost.dataset.loadedKey !== planKey) {
      const parsed = new DOMParser().parseFromString(svgText, "image/svg+xml");
      const svgEl = parsed.documentElement;
      if (svgEl && svgEl.tagName.toLowerCase() === "svg") {
        els.mapSvgHost.textContent = "";
        els.mapSvgHost.appendChild(document.importNode(svgEl, true));
        els.mapSvgHost.dataset.loadedKey = planKey;
      }
    }
  }

  function renderMapZones() {
    els.mapOverlay.textContent = "";
    zoneElements.clear();

    const plan = getActivePlan();
    if (!plan) {
      return;
    }

    plan.items.forEach(function (item) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "map-zone map-zone--" + item.type;
      btn.style.left = item.x + "%";
      btn.style.top = item.y + "%";
      btn.style.width = item.w + "%";
      btn.style.height = item.h + "%";
      btn.setAttribute("aria-label", item.title + " — " + item.wing);
      btn.title = item.title;
      btn.dataset.itemId = item.id;

      btn.addEventListener("click", function (event) {
        if (state.dragMoved) {
          return;
        }
        event.stopPropagation();
        selectItem(item.id, { focus: false });
      });

      els.mapOverlay.appendChild(btn);
      zoneElements.set(item.id, btn);
    });

    syncMapFilterHighlight();
    syncSelectedVisuals();
  }

  function getSelectedItem() {
    const plan = getActivePlan();
    if (!plan || !state.selectedId) {
      return null;
    }
    return (
      plan.items.find(function (item) {
        return item.id === state.selectedId;
      }) || null
    );
  }

  function positionInfoCard() {
    const selectedItem = getSelectedItem();
    if (!selectedItem || els.infoCard.hidden || els.mapViewport.hidden) {
      return;
    }

    if (window.innerWidth <= 640) {
      els.infoCard.style.left = "";
      els.infoCard.style.top = "";
      els.infoCard.classList.remove("is-arrow-left", "is-arrow-right");
      return;
    }

    const vpRect = els.mapViewport.getBoundingClientRect();
    const stageRect = els.mapStage.getBoundingClientRect();
    if (vpRect.width <= 0 || stageRect.width <= 0) {
      return;
    }

    const cx = selectedItem.x + selectedItem.w / 2;
    const cy = selectedItem.y + selectedItem.h / 2;
    const pinX = stageRect.left - vpRect.left + (cx / 100) * stageRect.width;
    const pinY = stageRect.top - vpRect.top + (cy / 100) * stageRect.height;

    const cardW = els.infoCard.offsetWidth || 280;
    const cardH = els.infoCard.offsetHeight || 168;
    const halfRoomW = ((selectedItem.w / 100) * stageRect.width) / 2;
    const gap = Math.max(22, Math.min(72, halfRoomW + 14));

    const openOnLeft = pinX > vpRect.width * 0.56;
    let left = openOnLeft ? pinX - cardW - gap : pinX + gap;

    if (left < 14) {
      left = pinX + gap;
      els.infoCard.classList.add("is-arrow-left");
      els.infoCard.classList.remove("is-arrow-right");
    } else if (left + cardW > vpRect.width - 14) {
      left = pinX - cardW - gap;
      els.infoCard.classList.add("is-arrow-right");
      els.infoCard.classList.remove("is-arrow-left");
    } else {
      els.infoCard.classList.toggle("is-arrow-right", openOnLeft);
      els.infoCard.classList.toggle("is-arrow-left", !openOnLeft);
    }

    left = Math.max(14, Math.min(vpRect.width - cardW - 14, left));
    const minTop = 58;
    const maxTop = Math.max(minTop, vpRect.height - cardH - 16);
    const top = Math.max(minTop, Math.min(maxTop, pinY - 38));

    els.infoCard.style.left = Math.round(left) + "px";
    els.infoCard.style.top = Math.round(top) + "px";
  }

  function trackInfoCardDuringTransition() {
    if (state.followRafId) {
      cancelAnimationFrame(state.followRafId);
    }
    const start = performance.now();
    function step(now) {
      positionInfoCard();
      if (now - start < 340 && !els.infoCard.hidden) {
        state.followRafId = requestAnimationFrame(step);
      } else {
        state.followRafId = 0;
      }
    }
    state.followRafId = requestAnimationFrame(step);
  }

  function syncSelectedVisuals() {
    const selectedItem = getSelectedItem();

    zoneElements.forEach(function (btn, id) {
      btn.classList.toggle("is-selected", id === state.selectedId);
    });

    catalogElements.forEach(function (btn, id) {
      const isSelected = id === state.selectedId;
      btn.classList.toggle("is-selected", isSelected);
      if (isSelected) {
        btn.scrollIntoView({ block: "nearest" });
      }
    });

    if (!selectedItem) {
      els.mapPin.hidden = true;
      els.infoCard.hidden = true;
      return;
    }

    const cx = selectedItem.x + selectedItem.w / 2;
    const cy = selectedItem.y + selectedItem.h / 2;
    els.mapPin.style.left = cx + "%";
    els.mapPin.style.top = cy + "%";
    els.mapPin.hidden = false;

    const typeLabel = DATA.typeLabels[selectedItem.type] || "Объект";
    els.infoTypeBadge.className = "info-type-badge info-type-badge--" + selectedItem.type;
    els.infoTypeBadge.textContent = typeLabel;
    els.infoTitle.textContent = selectedItem.title;
    els.infoWing.textContent = selectedItem.wing;
    els.infoDescription.textContent = selectedItem.description;
    els.infoCard.hidden = false;

    syncMapFilterHighlight();
    positionInfoCard();
  }

  function selectItem(itemId, options) {
    const opts = options || {};
    let targetPlanKey = opts.planKey || null;
    let targetPlan = targetPlanKey ? DATA.plans[targetPlanKey] : getActivePlan();

    if (!targetPlan || !targetPlan.items.some(function (it) { return it.id === itemId; })) {
      targetPlan = null;
      const planKeys = Object.keys(DATA.plans);
      for (let i = 0; i < planKeys.length; i += 1) {
        const key = planKeys[i];
        const candidate = DATA.plans[key];
        if (candidate && candidate.items.some(function (it) { return it.id === itemId; })) {
          targetPlan = candidate;
          targetPlanKey = key;
          break;
        }
      }
    }

    if (!targetPlan) {
      return;
    }

    const switchedLocation =
      state.buildingId !== targetPlan.buildingId || state.floor !== targetPlan.floor;

    if (switchedLocation) {
      state.buildingId = targetPlan.buildingId;
      state.floor = targetPlan.floor;
      els.buildingSelect.value = state.buildingId;
      populateFloorSelect();
      updateHeaderLocationLabel();
      updateViewAvailability();
    }

    state.selectedId = itemId;
    syncSelectedVisuals();
    updateHash();

    if (opts.focus) {
      const plan = getActivePlan();
      const item = plan && plan.items.find(function (entry) {
        return entry.id === itemId;
      });
      if (item) {
        if (switchedLocation) {
          requestAnimationFrame(function () {
            recomputeBaseSize();
            focusOnItem(item);
          });
        } else {
          focusOnItem(item);
        }
      }
    }
  }

  function clearSelection() {
    state.selectedId = null;
    syncSelectedVisuals();
    syncMapFilterHighlight();
    updateHash();
  }

  function updateViewAvailability() {
    const plan = getActivePlan();
    updateHeaderLocationLabel();

    if (plan) {
      els.emptyState.hidden = true;
      els.mapViewport.hidden = false;
      renderMapSvg(state.buildingId + "-" + state.floor);
      renderMapZones();
      renderCatalogList();
      requestAnimationFrame(function () {
        recomputeBaseSize();
        resetTransform({ instant: true });
        positionInfoCard();
      });
    } else {
      clearSelection();
      els.mapViewport.hidden = true;
      els.emptyState.hidden = false;
      renderCatalogList();
      const building = getBuildingById(state.buildingId);
      const buildingName = building ? building.name : "";
      els.emptyStateSubtitle.textContent =
        "Выбрано: " + buildingName + ", " + state.floor + " этаж. Сейчас доступны интерактивные схемы 3 корпуса: 3 и 5 этажи.";
    }
  }

  // ------------------------------------------------------------------------
  // Диплинки (#k3-5/3506)
  // ------------------------------------------------------------------------
  function updateHash() {
    const base = "#" + state.buildingId + "-" + state.floor;
    const nextHash = state.selectedId ? base + "/" + encodeURIComponent(state.selectedId) : base;
    if (window.location.hash !== nextHash && window.history && window.history.replaceState) {
      try {
        window.history.replaceState(null, "", nextHash);
      } catch (_) {
        // ignore
      }
    }
  }

  function applyHashOnInit() {
    const raw = (window.location.hash || "").replace(/^#/, "");
    if (!raw) {
      return false;
    }
    const parts = raw.split("/");
    const loc = parts[0];
    const itemId = parts[1] ? decodeURIComponent(parts[1]) : null;
    const match = loc && loc.match(/^([a-z0-9]+)-(\d+)$/i);
    if (!match) {
      return false;
    }
    state.buildingId = match[1];
    state.floor = Number(match[2]);
    populateBuildingSelect();
    populateFloorSelect();
    updateViewAvailability();
    if (itemId) {
      setTimeout(function () {
        selectItem(itemId, { planKey: loc, focus: true });
      }, 60);
    }
    return true;
  }

  // ------------------------------------------------------------------------
  // Векторный зум и панорама
  // ------------------------------------------------------------------------
  function recomputeBaseSize() {
    const plan = getActivePlan() || getDefaultPlan();
    if (!plan) {
      return;
    }

    const rect = els.mapViewport.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) {
      return;
    }

    const imgRatio = plan.imageWidth / plan.imageHeight;
    const padX = 56;
    const padY = 92;
    const availW = Math.max(240, rect.width - padX);
    const availH = Math.max(200, rect.height - padY);
    const viewRatio = availW / availH;

    let baseW;
    let baseH;

    if (viewRatio > imgRatio) {
      baseH = availH;
      baseW = baseH * imgRatio;
    } else {
      baseW = availW;
      baseH = baseW / imgRatio;
    }

    state.baseWidth = Math.max(220, baseW);
    state.baseHeight = Math.max(160, baseH);

    els.mapTransformLayer.style.width = (state.baseWidth * state.scale).toFixed(2) + "px";
    els.mapTransformLayer.style.height = (state.baseHeight * state.scale).toFixed(2) + "px";
  }

  function clampTransform(tx, ty, scale) {
    const rect = els.mapViewport.getBoundingClientRect();
    const scaledW = state.baseWidth * scale;
    const scaledH = state.baseHeight * scale;

    let nextTx = tx;
    let nextTy = ty;

    if (scaledW <= rect.width) {
      nextTx = (rect.width - scaledW) / 2;
    } else {
      const margin = 64;
      nextTx = Math.min(margin, Math.max(rect.width - scaledW - margin, nextTx));
    }

    if (scaledH <= rect.height) {
      nextTy = (rect.height - scaledH) / 2;
    } else {
      const margin = 64;
      nextTy = Math.min(margin, Math.max(rect.height - scaledH - margin, nextTy));
    }

    return { tx: nextTx, ty: nextTy };
  }

  function applyTransform(options) {
    const opts = options || {};
    if (opts.instant) {
      els.mapViewport.classList.add("is-instant");
    } else {
      els.mapViewport.classList.remove("is-instant");
    }

    const clamped = clampTransform(state.tx, state.ty, state.scale);
    state.tx = clamped.tx;
    state.ty = clamped.ty;

    els.mapTransformLayer.style.width = (state.baseWidth * state.scale).toFixed(2) + "px";
    els.mapTransformLayer.style.height = (state.baseHeight * state.scale).toFixed(2) + "px";
    els.mapTransformLayer.style.transform =
      "translate3d(" + state.tx.toFixed(2) + "px, " + state.ty.toFixed(2) + "px, 0)";

    els.zoomPercentBadge.textContent = Math.round(state.scale * 100) + "%";

    if (opts.instant) {
      void els.mapTransformLayer.offsetWidth;
      els.mapViewport.classList.remove("is-instant");
      positionInfoCard();
    } else {
      trackInfoCardDuringTransition();
    }
  }

  function resetTransform(options) {
    const rect = els.mapViewport.getBoundingClientRect();
    state.scale = 1;
    state.tx = (rect.width - state.baseWidth) / 2;
    state.ty = (rect.height - state.baseHeight) / 2;
    applyTransform(options);
  }

  function zoomAtPoint(nextScale, clientX, clientY, options) {
    const clampedScale = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, nextScale));
    if (Math.abs(clampedScale - state.scale) < 0.001) {
      return;
    }

    const rect = els.mapViewport.getBoundingClientRect();
    const pointX = clientX - rect.left;
    const pointY = clientY - rect.top;

    const worldX = (pointX - state.tx) / state.scale;
    const worldY = (pointY - state.ty) / state.scale;

    state.scale = clampedScale;
    state.tx = pointX - worldX * clampedScale;
    state.ty = pointY - worldY * clampedScale;
    applyTransform(options);
  }

  function zoomAroundCenter(factor) {
    const rect = els.mapViewport.getBoundingClientRect();
    zoomAtPoint(
      state.scale * factor,
      rect.left + rect.width / 2,
      rect.top + rect.height / 2,
      { instant: false }
    );
  }

  function focusOnItem(item) {
    const rect = els.mapViewport.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) {
      return;
    }

    const itemPxW = (item.w / 100) * state.baseWidth;
    const itemPxH = (item.h / 100) * state.baseHeight;
    const targetCoverageW = (rect.width * 0.32) / Math.max(itemPxW, 24);
    const targetCoverageH = (rect.height * 0.32) / Math.max(itemPxH, 24);
    const targetScale = Math.min(3.4, Math.max(1.85, Math.min(targetCoverageW, targetCoverageH)));

    const centerX = ((item.x + item.w / 2) / 100) * state.baseWidth;
    const centerY = ((item.y + item.h / 2) / 100) * state.baseHeight;

    state.scale = targetScale;
    state.tx = rect.width / 2 - centerX * targetScale;
    state.ty = rect.height / 2 - centerY * targetScale;

    applyTransform({ instant: false });
  }

  // ------------------------------------------------------------------------
  // Сквозной поиск
  // ------------------------------------------------------------------------
  function searchItems(rawQuery) {
    const query = rawQuery.trim().toLowerCase();
    if (!query) {
      return [];
    }

    const activePlan = getActivePlan();
    const scored = [];
    Object.keys(DATA.plans).forEach(function (planKey) {
      const plan = DATA.plans[planKey];
      if (!plan || !plan.items) {
        return;
      }
      const isCurrentPlan = activePlan === plan;
      plan.items.forEach(function (item) {
        const codeLower = item.code.toLowerCase();
        const titleLower = item.title.toLowerCase();
        const wingLower = item.wing.toLowerCase();
        const descLower = item.description.toLowerCase();
        const typeLabelLower = (DATA.typeLabels[item.type] || "").toLowerCase();
        const keywordsJoined = item.keywords.join(" ").toLowerCase();

        let score = 0;
        if (codeLower === query) {
          score = 100;
        } else if (codeLower.startsWith(query)) {
          score = 80;
        } else if (codeLower.includes(query)) {
          score = 65;
        } else if (titleLower.includes(query)) {
          score = 50;
        } else if (keywordsJoined.includes(query) || typeLabelLower.includes(query)) {
          score = 35;
        } else if (wingLower.includes(query) || descLower.includes(query)) {
          score = 20;
        }

        if (score > 0) {
          scored.push({
            item: item,
            planKey: planKey,
            floor: plan.floor,
            score: score + (isCurrentPlan ? 1 : 0)
          });
        }
      });
    });

    scored.sort(function (a, b) {
      if (b.score !== a.score) {
        return b.score - a.score;
      }
      return a.item.code.localeCompare(b.item.code, "ru");
    });

    return scored.map(function (entry) {
      return {
        item: entry.item,
        planKey: entry.planKey,
        floor: entry.floor
      };
    });
  }

  function renderSuggestions(query) {
    const trimmed = query.trim();
    els.searchSuggestions.textContent = "";
    state.highlightedSuggestionIndex = -1;

    if (!trimmed) {
      state.currentMatches = [];
      closeSuggestions();
      return;
    }

    const matches = searchItems(trimmed);
    state.currentMatches = matches;

    if (matches.length === 0) {
      const emptyLi = document.createElement("li");
      emptyLi.className = "suggestion-empty";
      emptyLi.textContent = "Ничего не найдено по запросу «" + trimmed + "»";
      els.searchSuggestions.appendChild(emptyLi);
      openSuggestions();
      return;
    }

    matches.slice(0, 10).forEach(function (match, index) {
      const item = match.item;
      const li = document.createElement("li");
      li.className = "suggestion-item";
      li.setAttribute("role", "option");
      li.dataset.index = String(index);

      const mainDiv = document.createElement("div");
      mainDiv.className = "suggestion-main";

      const titleSpan = document.createElement("span");
      titleSpan.className = "suggestion-title";
      titleSpan.textContent = item.title;

      const subSpan = document.createElement("span");
      subSpan.className = "suggestion-sub";
      const floorPrefix = match.floor + " этаж";
      const wingText = item.wing.includes("этаж") ? item.wing : floorPrefix + " · " + item.wing;
      subSpan.textContent = wingText + " · " + item.description;

      mainDiv.appendChild(titleSpan);
      mainDiv.appendChild(subSpan);

      const badgeSpan = document.createElement("span");
      badgeSpan.className = "suggestion-badge suggestion-badge--" + item.type;
      badgeSpan.textContent = DATA.typeLabels[item.type] || "";

      li.appendChild(mainDiv);
      li.appendChild(badgeSpan);

      li.addEventListener("mousedown", function (event) {
        event.preventDefault();
        chooseSuggestion(match);
      });

      els.searchSuggestions.appendChild(li);
    });

    openSuggestions();
  }

  function openSuggestions() {
    els.searchSuggestions.hidden = false;
    els.searchInput.setAttribute("aria-expanded", "true");
  }

  function closeSuggestions() {
    els.searchSuggestions.hidden = true;
    els.searchInput.setAttribute("aria-expanded", "false");
    state.highlightedSuggestionIndex = -1;
  }

  function updateHighlightedSuggestion() {
    const rows = els.searchSuggestions.querySelectorAll(".suggestion-item");
    rows.forEach(function (row, idx) {
      const active = idx === state.highlightedSuggestionIndex;
      row.classList.toggle("is-highlighted", active);
      if (active) {
        row.scrollIntoView({ block: "nearest" });
      }
    });
  }

  function chooseSuggestion(match) {
    const item = match.item || match;
    els.searchInput.value = item.code;
    els.searchClearBtn.hidden = false;
    closeSuggestions();
    selectItem(item.id, { planKey: match.planKey, focus: true });
  }

  // ------------------------------------------------------------------------
  // События
  // ------------------------------------------------------------------------
  function bindEvents() {
    els.catalogToggleBtn.addEventListener("click", function () {
      setCatalogOpen(!state.catalogOpen);
    });

    els.catalogCloseBtn.addEventListener("click", function () {
      setCatalogOpen(false);
    });

    els.buildingSelect.addEventListener("change", function () {
      state.buildingId = els.buildingSelect.value;
      populateFloorSelect();
      updateViewAvailability();
      updateHash();
    });

    els.floorSelect.addEventListener("change", function () {
      state.floor = Number(els.floorSelect.value);
      populateFloorSelect();
      updateViewAvailability();
      updateHash();
    });

    els.goDefaultBtn.addEventListener("click", function () {
      state.buildingId = DATA.defaultBuildingId;
      state.floor = DATA.defaultFloor;
      els.buildingSelect.value = state.buildingId;
      populateFloorSelect();
      updateViewAvailability();
      updateHash();
    });

    els.categoryChips.forEach(function (chip) {
      chip.addEventListener("click", function () {
        state.catalogFilter = chip.dataset.catalogFilter || "all";
        syncCategoryChips();
      });
    });

    // Поиск
    els.searchInput.addEventListener("input", function () {
      const val = els.searchInput.value;
      els.searchClearBtn.hidden = val.length === 0;
      renderSuggestions(val);
    });

    els.searchInput.addEventListener("focus", function () {
      if (els.searchInput.value.trim().length > 0) {
        renderSuggestions(els.searchInput.value);
      }
    });

    els.searchInput.addEventListener("keydown", function (event) {
      const maxIndex = Math.min(state.currentMatches.length, 10) - 1;
      if (event.key === "ArrowDown" && !els.searchSuggestions.hidden && maxIndex >= 0) {
        event.preventDefault();
        state.highlightedSuggestionIndex =
          state.highlightedSuggestionIndex < maxIndex ? state.highlightedSuggestionIndex + 1 : 0;
        updateHighlightedSuggestion();
      } else if (event.key === "ArrowUp" && !els.searchSuggestions.hidden && maxIndex >= 0) {
        event.preventDefault();
        state.highlightedSuggestionIndex =
          state.highlightedSuggestionIndex > 0 ? state.highlightedSuggestionIndex - 1 : maxIndex;
        updateHighlightedSuggestion();
      } else if (event.key === "Escape") {
        closeSuggestions();
      }
    });

    els.searchForm.addEventListener("submit", function (event) {
      event.preventDefault();
      const query = els.searchInput.value.trim();
      if (!query) {
        return;
      }
      const matches = searchItems(query);
      if (matches.length > 0) {
        const chosen =
          state.highlightedSuggestionIndex >= 0 && matches[state.highlightedSuggestionIndex]
            ? matches[state.highlightedSuggestionIndex]
            : matches[0];
        chooseSuggestion(chosen);
      } else {
        renderSuggestions(query);
      }
    });

    els.searchClearBtn.addEventListener("click", function () {
      els.searchInput.value = "";
      els.searchClearBtn.hidden = true;
      closeSuggestions();
      els.searchInput.focus();
    });

    document.addEventListener("click", function (event) {
      if (!event.target.closest(".search-wrapper")) {
        closeSuggestions();
      }
      if (
        state.catalogOpen &&
        !event.target.closest("#catalog-drawer") &&
        !event.target.closest("#catalog-toggle-btn")
      ) {
        setCatalogOpen(false);
      }
    });

    document.addEventListener("keydown", function (event) {
      if (event.key === "Escape" && state.catalogOpen) {
        setCatalogOpen(false);
      }
    });

    els.zoomInBtn.addEventListener("click", function () {
      zoomAroundCenter(ZOOM_STEP);
    });

    els.zoomOutBtn.addEventListener("click", function () {
      zoomAroundCenter(1 / ZOOM_STEP);
    });

    els.resetViewBtn.addEventListener("click", function () {
      resetTransform({ instant: false });
    });

    els.infoCloseBtn.addEventListener("click", function () {
      clearSelection();
    });

    els.infoFocusBtn.addEventListener("click", function () {
      const plan = getActivePlan();
      const item = plan && plan.items.find(function (entry) {
        return entry.id === state.selectedId;
      });
      if (item) {
        focusOnItem(item);
      }
    });

    // Перетаскивание
    els.mapViewport.addEventListener("pointerdown", function (event) {
      if (event.button !== 0 && event.pointerType === "mouse") {
        return;
      }
      if (
        event.target.closest(".zoom-dock") ||
        event.target.closest(".info-card") ||
        event.target.closest(".filters-bar") ||
        event.target.closest(".catalog-drawer")
      ) {
        return;
      }

      state.isDragging = true;
      state.dragMoved = false;
      state.dragStartX = event.clientX;
      state.dragStartY = event.clientY;
      state.dragStartTx = state.tx;
      state.dragStartTy = state.ty;
      els.mapViewport.classList.add("is-dragging");
    });

    window.addEventListener("pointermove", function (event) {
      if (!state.isDragging) {
        return;
      }
      const dx = event.clientX - state.dragStartX;
      const dy = event.clientY - state.dragStartY;
      if (Math.abs(dx) > 4 || Math.abs(dy) > 4) {
        state.dragMoved = true;
      }
      state.tx = state.dragStartTx + dx;
      state.ty = state.dragStartTy + dy;
      applyTransform({ instant: true });
    });

    function endDrag() {
      if (!state.isDragging) {
        return;
      }
      state.isDragging = false;
      els.mapViewport.classList.remove("is-dragging");
      setTimeout(function () {
        state.dragMoved = false;
      }, 0);
    }

    window.addEventListener("pointerup", endDrag);
    window.addEventListener("pointercancel", endDrag);

    els.mapViewport.addEventListener(
      "wheel",
      function (event) {
        event.preventDefault();
        const factor = event.deltaY < 0 ? 1.15 : 1 / 1.15;
        zoomAtPoint(state.scale * factor, event.clientX, event.clientY, { instant: true });
      },
      { passive: false }
    );

    window.addEventListener("resize", function () {
      if (!els.mapViewport.hidden) {
        recomputeBaseSize();
        applyTransform({ instant: true });
      }
    });
  }

  function init() {
    populateBuildingSelect();
    populateFloorSelect();
    bindEvents();
    if (!applyHashOnInit()) {
      updateViewAvailability();
    }
  }

  init();
})();
