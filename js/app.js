(function () {
  "use strict";

  const DATA = window.CAMPUS_DATA;
  const TT_DATA = window.TIMETABLE_DATA;
  if (!DATA) {
    return;
  }

  const MIN_ZOOM = 1;
  const MAX_ZOOM = 6;
  const ZOOM_STEP = 1.25;

  const state = {
    viewMode: "timetable",
    cameFromTimetable: false,
    activeLessonNote: "",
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
    modeTimetableBtn: document.getElementById("mode-timetable-btn"),
    modeMapBtn: document.getElementById("mode-map-btn"),
    mapControls: document.getElementById("map-controls"),
    timetableView: document.getElementById("timetable-view"),
    timetableGridWrap: document.getElementById("timetable-grid-wrap"),
    mapWorkspace: document.getElementById("map-workspace"),
    backToTimetableBtn: document.getElementById("back-to-timetable-btn"),
    emptyBackTimetableBtn: document.getElementById("empty-back-timetable-btn"),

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
    mapSpotlight: document.getElementById("map-spotlight"),
    mapSpotlightSvg: document.getElementById("map-spotlight-svg"),
    mapOverlay: document.getElementById("map-overlay"),
    mapPin: document.getElementById("map-pin"),
    mapPinPath: document.getElementById("map-pin-path"),

    infoCard: document.getElementById("info-card"),
    infoTypeBadge: document.getElementById("info-type-badge"),
    infoTitle: document.getElementById("info-title"),
    infoWing: document.getElementById("info-wing"),
    infoScheduleChip: document.getElementById("info-schedule-chip"),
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

  function findItemPlan(roomCode) {
    if (!roomCode) {
      return null;
    }
    const keys = Object.keys(DATA.plans);
    for (let i = 0; i < keys.length; i += 1) {
      const planKey = keys[i];
      const plan = DATA.plans[planKey];
      if (plan && plan.items) {
        const match = plan.items.find(function (item) {
          return item.code === roomCode || item.id === roomCode;
        });
        if (match) {
          return { planKey: planKey, plan: plan, item: match };
        }
      }
    }
    return null;
  }

  // ------------------------------------------------------------------------
  // Переключение разделов (Расписание / Карта)
  // ------------------------------------------------------------------------
  function setViewMode(mode, options) {
    const opts = options || {};
    state.viewMode = mode === "map" ? "map" : "timetable";

    const isMap = state.viewMode === "map";
    els.modeTimetableBtn.classList.toggle("is-active", !isMap);
    els.modeTimetableBtn.setAttribute("aria-selected", !isMap ? "true" : "false");
    els.modeMapBtn.classList.toggle("is-active", isMap);
    els.modeMapBtn.setAttribute("aria-selected", isMap ? "true" : "false");

    els.timetableView.hidden = isMap;
    els.mapWorkspace.hidden = !isMap;
    els.mapControls.hidden = !isMap;
    els.catalogToggleBtn.hidden = !isMap;

    if (!isMap) {
      setCatalogOpen(false);
      state.cameFromTimetable = false;
      state.activeLessonNote = "";
      els.backToTimetableBtn.hidden = true;
    } else {
      els.backToTimetableBtn.hidden = !state.cameFromTimetable;
      updateViewAvailability({ preserveSelection: opts.preserveSelection });
    }

    if (!opts.skipHash) {
      updateHash();
    }
  }

  // ------------------------------------------------------------------------
  // Отрисовка расписания ЭБТ-112
  // ------------------------------------------------------------------------
  function renderTimetable() {
    if (!TT_DATA || !els.timetableGridWrap) {
      return;
    }

    const table = document.createElement("table");
    table.className = "tt-table";

    const thead = document.createElement("thead");
    const headRow = document.createElement("tr");

    const corner = document.createElement("th");
    corner.className = "tt-corner";
    headRow.appendChild(corner);

    TT_DATA.days.forEach(function (day) {
      const th = document.createElement("th");
      th.className = "tt-day-head";

      const nameSpan = document.createElement("span");
      nameSpan.className = "tt-day-name";
      nameSpan.textContent = day.name;

      const dateSpan = document.createElement("span");
      dateSpan.className = "tt-day-date";
      dateSpan.textContent = day.date;

      th.appendChild(nameSpan);
      th.appendChild(dateSpan);
      headRow.appendChild(th);
    });

    thead.appendChild(headRow);
    table.appendChild(thead);

    const tbody = document.createElement("tbody");

    TT_DATA.pairs.forEach(function (pair) {
      const tr = document.createElement("tr");

      const timeTd = document.createElement("td");
      timeTd.className = "tt-time-cell";

      const numSpan = document.createElement("span");
      numSpan.className = "tt-pair-num";
      numSpan.textContent = pair.num + " пара";

      const timeSpan = document.createElement("span");
      timeSpan.className = "tt-pair-time";
      timeSpan.textContent = pair.timeStart + " – " + pair.timeEnd;

      timeTd.appendChild(numSpan);
      timeTd.appendChild(timeSpan);
      tr.appendChild(timeTd);

      TT_DATA.days.forEach(function (day) {
        const td = document.createElement("td");
        td.className = "tt-cell";

        const lessons = (pair.cells && pair.cells[day.key]) || [];
        if (lessons.length > 0) {
          const stack = document.createElement("div");
          stack.className = "tt-lesson-stack";

          lessons.forEach(function (lesson) {
            const card = document.createElement("article");
            card.className = "tt-lesson-card";

            const kind = document.createElement("span");
            kind.className = "tt-lesson-kind tt-lesson-kind--" + lesson.kindType;
            kind.textContent = lesson.kind;

            const subj = document.createElement("h3");
            subj.className = "tt-lesson-subject";
            subj.textContent = lesson.subject;

            const teacher = document.createElement("p");
            teacher.className = "tt-lesson-teacher";
            teacher.textContent = lesson.teacher;

            card.appendChild(kind);
            card.appendChild(subj);
            card.appendChild(teacher);

            if (lesson.roomCode) {
              const found = findItemPlan(lesson.roomCode);
              const btn = document.createElement("button");
              btn.type = "button";
              btn.className = "tt-room-btn" + (found ? "" : " is-soon");
              btn.dataset.roomCode = lesson.roomCode;

              const left = document.createElement("span");
              left.className = "tt-room-left";
              const pinIcon = document.createElementNS("http://www.w3.org/2000/svg", "svg");
              pinIcon.setAttribute("viewBox", "0 0 16 16");
              pinIcon.setAttribute("width", "13");
              pinIcon.setAttribute("height", "13");
              pinIcon.setAttribute("fill", "none");
              pinIcon.setAttribute("aria-hidden", "true");
              const pinPath = document.createElementNS("http://www.w3.org/2000/svg", "path");
              pinPath.setAttribute("d", "M8 1.5C5.24 1.5 3 3.68 3 6.38C3 9.95 7.45 13.92 7.81 14.23C7.92 14.32 8.08 14.32 8.19 14.23C8.55 13.92 13 9.95 13 6.38C13 3.68 10.76 1.5 8 1.5ZM8 8.2C6.95 8.2 6.1 7.35 6.1 6.3C6.1 5.25 6.95 4.4 8 4.4C9.05 4.4 9.9 5.25 9.9 6.3C9.9 7.35 9.05 8.2 8 8.2Z");
              pinPath.setAttribute("fill", "currentColor");
              pinIcon.appendChild(pinPath);
              left.appendChild(pinIcon);
              left.appendChild(document.createTextNode(lesson.roomLabel));

              const tag = document.createElement("span");
              tag.className = "tt-room-tag";
              tag.textContent = found ? found.plan.floor + " эт. →" : "скоро";

              btn.appendChild(left);
              btn.appendChild(tag);

              btn.addEventListener("click", function () {
                openRoomFromTimetable(lesson, pair, day);
              });

              card.appendChild(btn);
            } else {
              const staticRoom = document.createElement("div");
              staticRoom.className = "tt-room-static";
              staticRoom.textContent = lesson.roomLabel;
              card.appendChild(staticRoom);
            }

            if (lesson.groups) {
              const groups = document.createElement("div");
              groups.className = "tt-groups";
              groups.textContent = lesson.groups;
              card.appendChild(groups);
            }

            stack.appendChild(card);
          });

          td.appendChild(stack);
        }

        tr.appendChild(td);
      });

      tbody.appendChild(tr);
    });

    table.appendChild(tbody);
    els.timetableGridWrap.textContent = "";
    els.timetableGridWrap.appendChild(table);
  }

  function openRoomFromTimetable(lesson, pair, day) {
    state.cameFromTimetable = true;
    state.activeLessonNote =
      lesson.subject + " · " + day.name + ", " + pair.num + " пара (" + pair.timeStart + ")";

    const found = findItemPlan(lesson.roomCode);
    if (found) {
      selectItem(found.item.id, { planKey: found.planKey, focus: true, fromTimetable: true });
      return;
    }

    // Если план этого корпуса/этажа в разработке — аккуратно переключаемся на заглушку
    const code = String(lesson.roomCode || "");
    const bNum = code.length >= 2 ? Number(code[0]) : 3;
    const fNum = code.length >= 2 ? Number(code[1]) : 5;
    state.buildingId = "k" + (bNum >= 1 && bNum <= 3 ? bNum : 3);
    state.floor = fNum >= 1 && fNum <= 5 ? fNum : 5;
    state.selectedId = null;
    populateBuildingSelect();
    populateFloorSelect();
    setViewMode("map", { skipHash: false });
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
        state.activeLessonNote = "";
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

  const GROUP_COLORS = {
    room: "#2563EB",
    stairs: "#16A34A",
    wc: "#0D9488",
    elevator: "#7C3AED"
  };

  function renderSpotlightMask() {
    if (!els.mapSpotlight || !els.mapSpotlightSvg) {
      return;
    }
    const plan = getActivePlan();
    if (!plan) {
      els.mapSpotlight.hidden = true;
      return;
    }

    const filter = state.catalogFilter;
    const activeItems = [];
    plan.items.forEach(function (item) {
      const matchesFilter = filter !== "all" && item.type === filter;
      const isSelected = item.id === state.selectedId;
      if (matchesFilter || isSelected) {
        activeItems.push(item);
      }
    });

    if (activeItems.length === 0) {
      els.mapSpotlight.hidden = true;
      els.mapSpotlightSvg.textContent = "";
      return;
    }

    const svgNs = "http://www.w3.org/2000/svg";
    const w = plan.imageWidth || 1200;
    const h = plan.imageHeight || 850;
    els.mapSpotlightSvg.setAttribute("viewBox", "0 0 " + w + " " + h);
    els.mapSpotlightSvg.setAttribute("preserveAspectRatio", "none");
    els.mapSpotlightSvg.textContent = "";

    // Внешний прямоугольник по часовой стрелке + вырезы против часовой стрелки (nonzero)
    const parts = ["M 0 0 H " + w + " V " + h + " H 0 Z"];
    activeItems.forEach(function (item) {
      const x = (item.x / 100) * w;
      const y = (item.y / 100) * h;
      const rw = (item.w / 100) * w;
      const rh = (item.h / 100) * h;
      const r = Math.min(8, rw / 4, rh / 4);
      parts.push(
        "M " + (x + r).toFixed(2) + " " + y.toFixed(2) +
        " A " + r.toFixed(2) + " " + r.toFixed(2) + " 0 0 0 " + x.toFixed(2) + " " + (y + r).toFixed(2) +
        " V " + (y + rh - r).toFixed(2) +
        " A " + r.toFixed(2) + " " + r.toFixed(2) + " 0 0 0 " + (x + r).toFixed(2) + " " + (y + rh).toFixed(2) +
        " H " + (x + rw - r).toFixed(2) +
        " A " + r.toFixed(2) + " " + r.toFixed(2) + " 0 0 0 " + (x + rw).toFixed(2) + " " + (y + rh - r).toFixed(2) +
        " V " + (y + r).toFixed(2) +
        " A " + r.toFixed(2) + " " + r.toFixed(2) + " 0 0 0 " + (x + rw - r).toFixed(2) + " " + y.toFixed(2) +
        " Z"
      );
    });

    const veilPath = document.createElementNS(svgNs, "path");
    veilPath.setAttribute("d", parts.join(" "));
    veilPath.setAttribute("fill", "#0F172A");
    veilPath.setAttribute("fill-opacity", "0.24");
    veilPath.setAttribute("fill-rule", "nonzero");
    els.mapSpotlightSvg.appendChild(veilPath);
    els.mapSpotlight.hidden = false;
  }

  function syncMapFilterHighlight() {
    const plan = getActivePlan();
    if (!plan) {
      renderSpotlightMask();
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
        btn.classList.remove("is-filtered-dim");
      }
    });
    renderSpotlightMask();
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
        state.activeLessonNote = "";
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
        state.activeLessonNote = "";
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
    if (!selectedItem || els.infoCard.hidden || els.mapViewport.hidden || state.viewMode !== "map") {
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

    const cardW = els.infoCard.offsetWidth || 288;
    const cardH = els.infoCard.offsetHeight || 176;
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
      if (now - start < 840 && !els.infoCard.hidden) {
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
      syncMapFilterHighlight();
      return;
    }

    const cx = selectedItem.x + selectedItem.w / 2;
    const cy = selectedItem.y + selectedItem.h / 2;
    els.mapPin.style.left = cx + "%";
    els.mapPin.style.top = cy + "%";
    els.mapPin.dataset.type = selectedItem.type;
    if (els.mapPinPath) {
      els.mapPinPath.setAttribute("fill", GROUP_COLORS[selectedItem.type] || "#2563EB");
    }
    els.mapPin.hidden = false;

    const typeLabel = DATA.typeLabels[selectedItem.type] || "Объект";
    els.infoTypeBadge.className = "info-type-badge info-type-badge--" + selectedItem.type;
    els.infoTypeBadge.textContent = typeLabel;
    els.infoTitle.textContent = selectedItem.title;
    els.infoWing.textContent = selectedItem.wing;

    if (state.activeLessonNote) {
      els.infoScheduleChip.textContent = "Пара: " + state.activeLessonNote;
      els.infoScheduleChip.hidden = false;
    } else {
      els.infoScheduleChip.hidden = true;
    }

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

    let switchedView = false;
    if (state.viewMode !== "map") {
      state.cameFromTimetable = opts.fromTimetable || state.cameFromTimetable;
      setViewMode("map", { preserveSelection: true, skipHash: true });
      switchedView = true;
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
        if (switchedLocation || switchedView) {
          setTimeout(function () {
            if (state.selectedId !== itemId || state.viewMode !== "map") {
              return;
            }
            recomputeBaseSize();
            focusOnItem(item);
          }, 110);
        } else {
          focusOnItem(item);
        }
      }
    }
  }

  function clearSelection() {
    state.selectedId = null;
    state.activeLessonNote = "";
    syncSelectedVisuals();
    syncMapFilterHighlight();
    updateHash();
  }

  function updateViewAvailability(options) {
    const opts = options || {};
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
      if (!opts.preserveSelection) {
        state.selectedId = null;
      }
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
  // Диплинки (#timetable / #k3-5/3506)
  // ------------------------------------------------------------------------
  function updateHash() {
    const nextHash =
      state.viewMode === "timetable"
        ? "#timetable"
        : "#" + state.buildingId + "-" + state.floor + (state.selectedId ? "/" + encodeURIComponent(state.selectedId) : "");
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
    if (!raw || raw === "timetable") {
      setViewMode("timetable", { skipHash: true });
      return true;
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
    setViewMode("map", { skipHash: true });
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
    const targetCoverageW = (rect.width * 0.19) / Math.max(itemPxW, 24);
    const targetCoverageH = (rect.height * 0.19) / Math.max(itemPxH, 24);
    const targetScale = Math.min(1.68, Math.max(1.35, Math.min(targetCoverageW, targetCoverageH)));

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
    state.activeLessonNote = "";
    selectItem(item.id, { planKey: match.planKey, focus: true });
  }

  // ------------------------------------------------------------------------
  // События
  // ------------------------------------------------------------------------
  function bindEvents() {
    els.modeTimetableBtn.addEventListener("click", function () {
      setViewMode("timetable");
    });

    els.modeMapBtn.addEventListener("click", function () {
      state.cameFromTimetable = false;
      setViewMode("map");
    });

    els.backToTimetableBtn.addEventListener("click", function () {
      setViewMode("timetable");
    });

    els.emptyBackTimetableBtn.addEventListener("click", function () {
      setViewMode("timetable");
    });

    els.catalogToggleBtn.addEventListener("click", function () {
      setCatalogOpen(!state.catalogOpen);
    });

    els.catalogCloseBtn.addEventListener("click", function () {
      setCatalogOpen(false);
    });

    els.buildingSelect.addEventListener("change", function () {
      state.buildingId = els.buildingSelect.value;
      state.activeLessonNote = "";
      populateFloorSelect();
      updateViewAvailability();
      updateHash();
    });

    els.floorSelect.addEventListener("change", function () {
      state.floor = Number(els.floorSelect.value);
      state.activeLessonNote = "";
      populateFloorSelect();
      updateViewAvailability();
      updateHash();
    });

    els.goDefaultBtn.addEventListener("click", function () {
      state.buildingId = DATA.defaultBuildingId;
      state.floor = DATA.defaultFloor;
      state.activeLessonNote = "";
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
      if (state.viewMode === "map" && !els.mapViewport.hidden) {
        recomputeBaseSize();
        applyTransform({ instant: true });
      }
    });
  }

  function init() {
    populateBuildingSelect();
    populateFloorSelect();
    renderTimetable();
    bindEvents();
    if (!applyHashOnInit()) {
      setViewMode("timetable", { skipHash: true });
    }
  }

  init();
})();
