const STORAGE_KEY = "still.daily-practices.v1";
const NS = "http://www.w3.org/2000/svg";
const initialPractices = ["Run", "Read", "Pray", "Write", "Stretch", "Play guitar"];

const elements = {
  shell: document.querySelector(".app-shell"),
  date: document.querySelector(".date-heading"),
  previousDay: document.querySelector('[data-action="previous-day"]'),
  nextDay: document.querySelector('[data-action="next-day"]'),
  list: document.querySelector(".practice-list"),
  emptyState: document.querySelector(".empty-state"),
  listFooter: document.querySelector(".list-footer"),
  manageToggle: document.querySelector(".manage-toggle"),
  dailyView: document.querySelector(".daily-view"),
  statsView: document.querySelector(".statistics-view"),
  statsTitle: document.querySelector(".stats-title"),
  chart: document.querySelector(".history-chart"),
  chartDates: document.querySelector(".chart-dates"),
  summaryTotal: document.querySelector(".summary-total"),
  summaryRate: document.querySelector(".summary-rate"),
  statsFootnote: document.querySelector(".stats-footnote"),
  dialog: document.querySelector(".practice-dialog"),
  form: document.querySelector(".practice-form"),
  input: document.querySelector("#practice-name"),
  dialogTitle: document.querySelector("#dialog-title"),
  toast: document.querySelector(".toast"),
};

let storageReadFailed = false;
let state = loadState();
let todayKey = localDateKey();
let viewedDateKey = todayKey;
let manageMode = false;
let expandedHistoryId = null;
let currentPracticeId = null;
let currentRange = "30";
let activePointer = null;
let suppressedSwipeClick = null;
let toastTimeout = 0;
const historyGlideFrames = new WeakMap();

function localDateKey(date = new Date()) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function createId() {
  return globalThis.crypto?.randomUUID?.() ??
    `practice-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

function makeInitialState() {
  const now = new Date().toISOString();
  return {
    version: 1,
    practices: initialPractices.map((title, order) => ({
      id: createId(),
      title,
      order,
      createdAt: now,
    })),
    completions: {},
  };
}

function isValidState(value) {
  return (
    value &&
    value.version === 1 &&
    Array.isArray(value.practices) &&
    value.completions &&
    typeof value.completions === "object" &&
    value.practices.every(
      (practice) =>
        practice &&
        typeof practice.id === "string" &&
        typeof practice.title === "string" &&
        Number.isFinite(practice.order) &&
        typeof practice.createdAt === "string",
    )
  );
}

function loadState() {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved === null) return makeInitialState();
    const parsed = JSON.parse(saved);
    if (!isValidState(parsed)) throw new Error("The saved practice data has an invalid format.");
    return parsed;
  } catch (error) {
    storageReadFailed = true;
    console.error("Could not load saved practices.", error);
    window.setTimeout(
      () => showToast("Saved data could not be read. Changes may not be retained."),
      0,
    );
    return makeInitialState();
  }
}

function persist() {
  if (storageReadFailed) {
    showToast("Saved data couldn't be read, so it won't be overwritten.");
    return false;
  }
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    return true;
  } catch (error) {
    console.error("Could not save practice data.", error);
    showToast("Couldn't save changes on this device.");
    return false;
  }
}

function showToast(message) {
  elements.toast.textContent = message;
  elements.toast.classList.add("is-visible");
  window.clearTimeout(toastTimeout);
  toastTimeout = window.setTimeout(() => {
    elements.toast.classList.remove("is-visible");
  }, 3200);
}

function orderedPractices() {
  return [...state.practices].sort((a, b) => a.order - b.order);
}

function isComplete(practice, day = viewedDateKey) {
  return (state.completions[practice.id] ?? []).includes(day);
}

function getStreakCounts(practice) {
  const completedDays = new Set(
    (state.completions[practice.id] ?? []).filter((day) => day <= viewedDateKey),
  );
  const sortedDays = [...completedDays].sort();
  let longest = 0;
  let run = 0;
  let previousDay = null;

  for (const day of sortedDays) {
    run = previousDay && calendarDaysBetween(previousDay, day) === 1 ? run + 1 : 1;
    longest = Math.max(longest, run);
    previousDay = day;
  }

  const cursor = new Date(`${viewedDateKey}T12:00:00`);
  if (!completedDays.has(viewedDateKey)) cursor.setDate(cursor.getDate() - 1);
  let current = 0;
  while (completedDays.has(localDateKey(cursor))) {
    current += 1;
    cursor.setDate(cursor.getDate() - 1);
  }

  return { current, longest };
}

function getPracticeHistoryStartDate(practice, throughDate = viewedDateKey) {
  const createdDate = localDateKey(new Date(practice.createdAt));
  const firstCompletion = (state.completions[practice.id] ?? [])
    .filter((day) => day <= throughDate)
    .sort()[0];
  return firstCompletion && firstCompletion < createdDate ? firstCompletion : createdDate;
}

function getPracticeStats(practice) {
  const completedDays = new Set(
    (state.completions[practice.id] ?? []).filter((day) => day <= viewedDateKey),
  );
  const startDate = getPracticeHistoryStartDate(practice);
  const availableDays =
    startDate <= viewedDateKey ? calendarDaysBetween(startDate, viewedDateKey) + 1 : 0;
  const { current, longest } = getStreakCounts(practice);

  return {
    total: completedDays.size,
    percentage: availableDays ? Math.round((completedDays.size / availableDays) * 100) : 0,
    current,
    longest,
  };
}

function renderHistoryStrip(practice) {
  const strip = document.createElement("div");
  strip.className = "history-strip";
  strip.setAttribute("role", "group");
  strip.setAttribute("aria-label", `${practice.title} daily history`);

  const minimumStart = new Date(`${viewedDateKey}T12:00:00`);
  minimumStart.setDate(minimumStart.getDate() - 6);
  const minimumStartKey = localDateKey(minimumStart);
  const historyStart = getPracticeHistoryStartDate(practice);
  const startDate = historyStart < minimumStartKey ? historyStart : minimumStartKey;
  const dayCount =
    startDate <= viewedDateKey ? calendarDaysBetween(startDate, viewedDateKey) + 1 : 0;

  for (let offset = 0; offset < dayCount; offset += 1) {
    const date = new Date(`${startDate}T12:00:00`);
    date.setDate(date.getDate() + offset);
    const day = localDateKey(date);
    const weekday = new Intl.DateTimeFormat(undefined, { weekday: "narrow" }).format(date);
    const done = day <= viewedDateKey && isComplete(practice, day);
    const cell = document.createElement("span");
    const square = document.createElement("button");
    square.type = "button";
    square.dataset.action = "history-day";
    square.dataset.date = day;
    cell.className = `weekday-cell${date.getDay() === 1 ? " is-week-start" : ""}`;
    square.className = `day-square${done ? " is-done" : ""}${day > viewedDateKey ? " is-upcoming" : ""}`;
    square.textContent = weekday;
    square.setAttribute(
      "aria-label",
      `${new Intl.DateTimeFormat(undefined, { weekday: "long", month: "short", day: "numeric" }).format(date)}: ${
        day > viewedDateKey ? "upcoming" : done ? "done, tap to undo" : "not done, tap to mark done"
      }`,
    );
    square.setAttribute("aria-pressed", String(done));
    square.title = new Intl.DateTimeFormat(undefined, {
      weekday: "long",
      month: "long",
      day: "numeric",
    }).format(date);
    square.disabled = day > viewedDateKey;
    cell.append(square);
    strip.append(cell);
  }

  return strip;
}

function renderInlineStats(practice) {
  const stats = getPracticeStats(practice);
  const summary = document.createElement("div");
  summary.className = "inline-stats";

  for (const [label, value] of [
    ["TOTAL DAYS", stats.total],
    ["OF DAYS", `${stats.percentage}%`],
    ["CURRENT STREAK", stats.current],
    ["LONGEST STREAK", stats.longest],
  ]) {
    const metric = document.createElement("span");
    metric.className = "inline-stat";
    metric.setAttribute("aria-label", `${label}: ${value}`);
    metric.title = `${label}: ${value}`;
    const name = document.createElement("span");
    name.className = "full-stat-label";
    name.textContent = label;
    const count = document.createElement("strong");
    count.textContent = String(value);
    metric.append(name, count);
    summary.append(metric);
  }

  return summary;
}

function updateDate() {
  const date = new Date(`${viewedDateKey}T12:00:00`);
  elements.date.textContent = new Intl.DateTimeFormat(undefined, {
    weekday: "long",
    month: "long",
    day: "numeric",
    year: date.getFullYear() === new Date().getFullYear() ? undefined : "numeric",
  }).format(date);
  elements.date.dateTime = viewedDateKey;
  elements.previousDay.disabled = false;
  elements.nextDay.disabled = viewedDateKey === localDateKey();
}

function moveViewedDate(amount) {
  const date = new Date(`${viewedDateKey}T12:00:00`);
  date.setDate(date.getDate() + amount);
  const nextDate = localDateKey(date);
  if (nextDate > localDateKey()) return;
  viewedDateKey = nextDate;
  updateDate();
  renderList();
}

function svgIcon(name) {
  const icons = {
    check: '<path d="m4 8 3 3 6-7" />',
    edit: '<path d="M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L9 17l-4 1 1-4Z" />',
    trash: '<path d="M3 6h18M8 6V4h8v2m3 0-1 14H6L5 6m4 4v6m6-6v6" />',
  };
  return `<svg viewBox="0 0 24 24" aria-hidden="true">${icons[name]}</svg>`;
}

function actionButton(action, label, icon, className = "") {
  const button = document.createElement("button");
  button.type = "button";
  button.className = `icon-button ${className}`.trim();
  button.dataset.action = action;
  button.setAttribute("aria-label", label);
  button.innerHTML = icon;
  return button;
}

function renderList() {
  const practices = orderedPractices();
  const previousHistoryRow = expandedHistoryId
    ? elements.list.querySelector(`[data-id="${CSS.escape(expandedHistoryId)}"]`)
    : null;
  const previousHistoryScrollLeft = previousHistoryRow?.scrollLeft ?? null;
  elements.list.replaceChildren();
  elements.emptyState.hidden = practices.length !== 0;
  elements.list.hidden = practices.length === 0;
  elements.listFooter.hidden = practices.length === 0;
  elements.shell.classList.toggle("is-managing", manageMode);
  elements.manageToggle.textContent = manageMode ? "Done" : "Edit list";
  elements.manageToggle.setAttribute("aria-pressed", String(manageMode));

  for (const [index, practice] of practices.entries()) {
    const completed = isComplete(practice);
    const historyExpanded = expandedHistoryId === practice.id;
    const item = document.createElement("li");
    item.className = `practice-row${completed ? " is-complete" : ""}${historyExpanded ? " is-history-open" : ""}`;
    item.dataset.id = practice.id;

    const main = document.createElement("div");
    main.className = "practice-main";

    const toggle = document.createElement("button");
    toggle.type = "button";
    toggle.className = "practice-toggle";
    toggle.dataset.action = "complete";
    toggle.setAttribute(
      "aria-label",
      completed
        ? `Undo ${practice.title} for ${elements.date.textContent}`
        : `Mark ${practice.title} complete for ${elements.date.textContent}`,
    );
    toggle.setAttribute("aria-pressed", String(completed));
    const title = document.createElement("span");
    title.className = "practice-title";
    title.textContent = practice.title;
    const mark = document.createElement("span");
    mark.className = "check-mark";
    mark.innerHTML = svgIcon("check");
    mark.setAttribute("aria-hidden", "true");
    toggle.append(title, mark);

    const historyButton = document.createElement("button");
    historyButton.type = "button";
    historyButton.className = "history-toggle";
    historyButton.dataset.action = "history";
    historyButton.textContent = "Stats";
    historyButton.setAttribute(
      "aria-label",
      `${historyExpanded ? "Hide" : "Show"} ${practice.title} stats`,
    );
    historyButton.setAttribute("aria-expanded", String(historyExpanded));
    historyButton.setAttribute("aria-controls", `history-${practice.id}`);
    const history = document.createElement("div");
    history.className = "inline-history";
    history.id = `history-${practice.id}`;
    history.hidden = !historyExpanded;
    if (historyExpanded) {
      history.append(renderHistoryStrip(practice), renderInlineStats(practice), toggle);
    } else {
      main.append(toggle);
    }
    main.append(history, historyButton);

    const management = document.createElement("div");
    management.className = "manage-controls";
    const up = actionButton("up", `Move ${practice.title} up`, "↑");
    const down = actionButton("down", `Move ${practice.title} down`, "↓");
    up.disabled = index === 0;
    down.disabled = index === practices.length - 1;
    management.append(
      up,
      down,
      actionButton("rename", `Rename ${practice.title}`, svgIcon("edit")),
      actionButton("delete", `Delete ${practice.title}`, svgIcon("trash"), "delete-button"),
    );

    item.append(main, management);
    elements.list.append(item);
  }

  if (expandedHistoryId && previousHistoryScrollLeft !== null) {
    const row = elements.list.querySelector(`[data-id="${CSS.escape(expandedHistoryId)}"]`);
    if (row) row.scrollLeft = previousHistoryScrollLeft;
  }
}

function commitCompletion(practiceId, day = viewedDateKey, swipeProgress = null) {
  const entries = new Set(state.completions[practiceId] ?? []);
  const completed = entries.has(day);
  if (completed) entries.delete(day);
  else entries.add(day);
  state.completions[practiceId] = [...entries].sort();
  persist();
  renderList();
  const row = elements.list.querySelector(`[data-id="${CSS.escape(practiceId)}"]`);
  if (row) {
    if (swipeProgress !== null) {
      row.style.setProperty("--swipe-progress", swipeProgress);
      requestAnimationFrame(() => {
        requestAnimationFrame(() => row.style.removeProperty("--swipe-progress"));
      });
    } else {
      row.classList.add("just-toggled");
      window.setTimeout(() => row.classList.remove("just-toggled"), 340);
    }
  }
}

function openDialog(practice = null) {
  currentPracticeId = practice?.id ?? null;
  elements.dialogTitle.textContent = practice ? "A practice to keep" : "A daily practice";
  elements.input.value = practice?.title ?? "";
  elements.dialog.showModal();
  requestAnimationFrame(() => elements.input.focus());
}

function savePractice(name) {
  const title = name.trim();
  if (!title) return;
  if (currentPracticeId) {
    const practice = state.practices.find((item) => item.id === currentPracticeId);
    if (!practice) {
      showToast("That practice is no longer here.");
      return;
    }
    practice.title = title;
  } else {
    state.practices.push({
      id: createId(),
      title,
      order: state.practices.length,
      createdAt: new Date().toISOString(),
    });
  }
  persist();
  renderList();
}

function reorderPractice(practiceId, direction) {
  const practices = orderedPractices();
  const index = practices.findIndex((practice) => practice.id === practiceId);
  const nextIndex = index + direction;
  if (index < 0 || nextIndex < 0 || nextIndex >= practices.length) return;
  [practices[index], practices[nextIndex]] = [practices[nextIndex], practices[index]];
  practices.forEach((practice, order) => {
    practice.order = order;
  });
  persist();
  renderList();
}

function deletePractice(practiceId) {
  const practice = state.practices.find((item) => item.id === practiceId);
  if (!practice) return;
  const confirmed = window.confirm(
    `Delete "${practice.title}" and its completion history? This cannot be undone.`,
  );
  if (!confirmed) return;
  if (expandedHistoryId === practiceId) expandedHistoryId = null;
  state.practices = state.practices.filter((item) => item.id !== practiceId);
  delete state.completions[practiceId];
  state.practices.forEach((item, order) => {
    item.order = order;
  });
  persist();
  renderList();
}

function openStatistics(practiceId) {
  const practice = state.practices.find((item) => item.id === practiceId);
  if (!practice) return;
  currentPracticeId = practiceId;
  currentRange = "30";
  elements.statsTitle.textContent = practice.title;
  elements.dailyView.hidden = true;
  elements.statsView.hidden = false;
  renderStatistics();
  window.scrollTo({ top: 0, behavior: "smooth" });
}

function getRangeData(practice, range) {
  const today = new Date();
  const todayKey = localDateKey(today);
  const historyStart = getPracticeHistoryStartDate(practice, todayKey);
  const allStart = historyStart > todayKey ? todayKey : historyStart;
  const dayCount =
    range === "all"
      ? Math.max(1, calendarDaysBetween(allStart, todayKey) + 1)
      : Number(range);
  const start = new Date(`${todayKey}T12:00:00`);
  start.setDate(start.getDate() - dayCount + 1);
  const startKey = range === "all" ? allStart : localDateKey(start);
  const completedDates = new Set(state.completions[practice.id] ?? []);
  const days = [];
  for (let offset = 0; offset < dayCount; offset += 1) {
    const date = new Date(`${startKey}T12:00:00`);
    date.setDate(date.getDate() + offset);
    const key = localDateKey(date);
    days.push({ key, date, completed: completedDates.has(key) });
  }
  return days;
}

function calendarDaysBetween(startKey, endKey) {
  const [startYear, startMonth, startDay] = startKey.split("-").map(Number);
  const [endYear, endMonth, endDay] = endKey.split("-").map(Number);
  const start = Date.UTC(startYear, startMonth - 1, startDay);
  const end = Date.UTC(endYear, endMonth - 1, endDay);
  return Math.round((end - start) / 86_400_000);
}

function makeSvgElement(tag, attributes = {}) {
  const node = document.createElementNS(NS, tag);
  for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, String(value));
  return node;
}

function formatShortDate(date, options) {
  return new Intl.DateTimeFormat(undefined, options).format(date);
}

function renderChart(days, range) {
  const chart = elements.chart;
  chart.replaceChildren();
  const width = 720;
  const height = 210;
  const top = 8;
  const bottom = 196;
  const grouped =
    range === "all" && days.length > 120
      ? days.reduce((weeks, day, index) => {
          const weekIndex = Math.floor(index / 7);
          if (!weeks[weekIndex]) weeks[weekIndex] = { completed: 0, total: 0 };
          weeks[weekIndex].completed += Number(day.completed);
          weeks[weekIndex].total += 1;
          return weeks;
        }, [])
      : days.map((day) => ({ completed: Number(day.completed), total: 1 }));

  chart.append(makeSvgElement("line", {
    x1: 0,
    y1: bottom,
    x2: width,
    y2: bottom,
    stroke: "#383a33",
    "stroke-width": 1,
  }));
  const gap = grouped.length > 70 ? 2 : 5;
  const barWidth = Math.max(2, (width - gap * (grouped.length - 1)) / grouped.length);
  grouped.forEach((entry, index) => {
    const barHeight = entry.completed ? Math.max(4, ((bottom - top) * entry.completed) / entry.total) : 2;
    const bar = makeSvgElement("rect", {
      x: index * (barWidth + gap),
      y: bottom - barHeight,
      width: barWidth,
      height: barHeight,
      rx: Math.min(1.5, barWidth / 2),
      fill: entry.completed ? "#ff5f1f" : "#373930",
    });
    const detail = makeSvgElement("title");
    if (range === "all" && days.length > 120) {
      detail.textContent = `${entry.completed} of ${entry.total} days`;
    } else {
      detail.textContent = `${days[index].key}: ${entry.completed ? "practiced" : "not practiced"}`;
    }
    bar.append(detail);
    chart.append(bar);
  });

  const first = days[0]?.date;
  const last = days.at(-1)?.date;
  elements.chartDates.replaceChildren();
  const startLabel = document.createElement("span");
  const endLabel = document.createElement("span");
  startLabel.textContent = first
    ? formatShortDate(first, { month: "short", day: "numeric", year: range === "all" ? "numeric" : undefined })
    : "";
  endLabel.textContent = last ? formatShortDate(last, { month: "short", day: "numeric" }) : "";
  elements.chartDates.append(startLabel, endLabel);
}

function renderStatistics() {
  const practice = state.practices.find((item) => item.id === currentPracticeId);
  if (!practice) return;
  const days = getRangeData(practice, currentRange);
  const completed = days.reduce((total, day) => total + Number(day.completed), 0);
  const rate = days.length ? Math.round((completed / days.length) * 100) : 0;
  elements.statsTitle.textContent = practice.title;
  elements.summaryTotal.textContent = String(completed).padStart(2, "0");
  elements.summaryRate.textContent = `${rate}%`;
  elements.statsFootnote.textContent =
    currentRange === "all"
      ? `Since ${formatShortDate(days[0].date, { month: "long", day: "numeric", year: "numeric" })}. One day at a time.`
      : `Across the last ${currentRange} calendar days.`;
  document.querySelectorAll(".range-picker button").forEach((button) => {
    button.setAttribute("aria-pressed", String(button.dataset.range === currentRange));
  });
  renderChart(days, currentRange);
}

function showDailyView() {
  elements.statsView.hidden = true;
  elements.dailyView.hidden = false;
  currentPracticeId = null;
  window.scrollTo({ top: 0, behavior: "smooth" });
}

function toggleInlineHistory(practiceId, restoreFocus = false) {
  expandedHistoryId = expandedHistoryId === practiceId ? null : practiceId;
  renderList();
  if (expandedHistoryId === practiceId) {
    const row = elements.list.querySelector(`[data-id="${CSS.escape(practiceId)}"]`);
    row.scrollLeft = row.scrollWidth;
  }
  if (restoreFocus) {
    elements.list
      .querySelector(`[data-id="${CSS.escape(practiceId)}"] .history-toggle`)
      ?.focus({ preventScroll: true });
  }
}

function glideHistory(row, velocity) {
  let speed = Math.max(-1.8, Math.min(1.8, velocity));
  if (Math.abs(speed) < 0.02) return;
  let lastTime = performance.now();

  const tick = (time) => {
    const elapsed = Math.min(32, time - lastTime);
    lastTime = time;
    speed *= Math.exp(-elapsed / 360);
    const maxScroll = row.scrollWidth - row.clientWidth;
    row.scrollLeft = Math.max(0, Math.min(maxScroll, row.scrollLeft + speed * elapsed));
    if (Math.abs(speed) > 0.02 && row.scrollLeft > 0 && row.scrollLeft < maxScroll) {
      historyGlideFrames.set(row, requestAnimationFrame(tick));
    } else {
      historyGlideFrames.delete(row);
    }
  };

  historyGlideFrames.set(row, requestAnimationFrame(tick));
}

function onActionClick(event) {
  const target = event.target.closest("[data-action]");
  if (!target) return;
  const clickedRow = target.closest(".practice-row");
  const suppressGeneratedClick =
    suppressedSwipeClick &&
    Date.now() < suppressedSwipeClick.expiresAt &&
    clickedRow?.dataset.id === suppressedSwipeClick.practiceId;
  suppressedSwipeClick = null;
  if (suppressGeneratedClick) {
    event.preventDefault();
    return;
  }
  const action = target.dataset.action;
  const row = target.closest(".practice-row");
  const practiceId = row?.dataset.id;

  if (action === "manage") {
    manageMode = !manageMode;
    renderList();
  } else if (action === "add") {
    openDialog();
  } else if (action === "complete" && practiceId) {
    commitCompletion(practiceId);
  } else if (action === "history-day" && practiceId && target.dataset.date) {
    commitCompletion(practiceId, target.dataset.date);
  } else if (action === "history" && practiceId) {
    toggleInlineHistory(practiceId, true);
  } else if (action === "stats" && practiceId) {
    openStatistics(practiceId);
  } else if (action === "stats-full" && practiceId) {
    openStatistics(practiceId);
  } else if (action === "rename" && practiceId) {
    const practice = state.practices.find((item) => item.id === practiceId);
    if (practice) openDialog(practice);
  } else if (action === "up" && practiceId) {
    reorderPractice(practiceId, -1);
  } else if (action === "down" && practiceId) {
    reorderPractice(practiceId, 1);
  } else if (action === "delete" && practiceId) {
    deletePractice(practiceId);
  } else if (action === "back") {
    showDailyView();
  } else if (action === "cancel") {
    elements.dialog.close();
  } else if (action === "previous-day") {
    moveViewedDate(-1);
  } else if (action === "next-day") {
    moveViewedDate(1);
  }
}

function onPointerDown(event) {
  if (event.button > 0) return;
  const dateNavigation = event.target.closest(".date-navigation");
  if (dateNavigation && !event.target.closest(".date-step")) {
    activePointer = {
      kind: "date",
      element: dateNavigation,
      startX: event.clientX,
      startY: event.clientY,
      deltaX: 0,
      deltaY: 0,
      moved: false,
    };
    return;
  }
  const row = event.target.closest(".practice-row");
  if (!row) return;
  if (event.target.closest(".manage-controls, .history-toggle")) return;
  if (row.classList.contains("is-history-open")) {
    const glideFrame = historyGlideFrames.get(row);
    if (glideFrame) cancelAnimationFrame(glideFrame);
    historyGlideFrames.delete(row);
    activePointer = {
      kind: "history-scroll",
      element: row,
      id: row.dataset.id,
      startX: event.clientX,
      startY: event.clientY,
      lastX: event.clientX,
      lastTime: event.timeStamp,
      startScrollLeft: row.scrollLeft,
      velocityX: 0,
      deltaX: 0,
      deltaY: 0,
      moved: false,
      captured: false,
    };
    return;
  }
  if (event.target.closest(".inline-history") && !event.target.closest(".practice-toggle")) return;
  activePointer = {
    kind: "practice",
    element: row,
    id: row.dataset.id,
    width: row.getBoundingClientRect().width,
    startX: event.clientX,
    startY: event.clientY,
    deltaX: 0,
    deltaY: 0,
    moved: false,
  };
}

function onPointerMove(event) {
  if (!activePointer) return;
  const { element, kind, startX, startY, startScrollLeft } = activePointer;
  if (kind === "completed-swipe") return;
  const deltaX = event.clientX - startX;
  const deltaY = event.clientY - startY;
  activePointer.deltaX = deltaX;
  activePointer.deltaY = deltaY;
  if (kind === "history-scroll") {
    const elapsed = Math.max(1, event.timeStamp - activePointer.lastTime);
    activePointer.velocityX = (event.clientX - activePointer.lastX) / elapsed;
    activePointer.lastX = event.clientX;
    activePointer.lastTime = event.timeStamp;
    if (Math.abs(deltaX) > 9 && Math.abs(deltaX) > Math.abs(deltaY) * 1.1) {
      activePointer.moved = true;
      element.classList.add("is-swiping");
      if (!activePointer.captured && element.setPointerCapture) {
        element.setPointerCapture(event.pointerId);
        activePointer.captured = true;
      }
      if (event.cancelable) event.preventDefault();
      const maxScroll = element.scrollWidth - element.clientWidth;
      element.scrollLeft = Math.max(0, Math.min(maxScroll, startScrollLeft - deltaX));
    }
    return;
  }
  if (
    (kind === "practice" && activePointer.moved) ||
    (Math.abs(deltaX) > 9 && Math.abs(deltaX) > Math.abs(deltaY) * 1.1)
  ) {
    activePointer.moved = true;
    element.classList.add("is-swiping");
    if (kind === "date") {
      elements.date.style.transform = `translateX(${Math.max(-56, Math.min(56, deltaX))}px)`;
    } else if (!element.classList.contains("is-complete")) {
      const progress = Math.max(0, Math.min(1, -deltaX / activePointer.width));
      element.style.setProperty("--swipe-progress", progress);
      if (progress >= 0.75) {
        activePointer.kind = "completed-swipe";
        commitCompletion(activePointer.id, viewedDateKey, progress);
      }
    }
  }
}

function onPointerUp() {
  if (!activePointer) return;
  const { kind, element, id, deltaX, deltaY, moved, velocityX } = activePointer;
  activePointer = null;
  if (kind === "completed-swipe") {
    suppressedSwipeClick = { practiceId: id, expiresAt: Date.now() + 250 };
    return;
  }
  if (kind === "history-scroll") {
    element.classList.remove("is-swiping");
    if (moved) {
      suppressedSwipeClick = { practiceId: id, expiresAt: Date.now() + 250 };
      const maxScroll = element.scrollWidth - element.clientWidth;
      const returnedToTitle =
        deltaX < -40 &&
        Math.abs(deltaX) > Math.abs(deltaY) * 1.2 &&
        maxScroll - element.scrollLeft <= 2;
      if (returnedToTitle) {
        toggleInlineHistory(id);
      } else {
        glideHistory(element, -velocityX);
      }
    }
    return;
  }
  if (kind === "practice") {
    element.classList.remove("is-swiping");
    element.style.removeProperty("--swipe-progress");
    if (moved) suppressedSwipeClick = { practiceId: id, expiresAt: Date.now() + 250 };
    if (moved && deltaX >= 58 && Math.abs(deltaX) >= Math.abs(deltaY) * 1.2) {
      toggleInlineHistory(id);
    }
    return;
  }
  const target = elements.date;
  if (!moved || Math.abs(deltaX) < 58 || Math.abs(deltaX) < Math.abs(deltaY) * 1.2) {
    element.classList.remove("is-swiping");
    target.style.transform = "";
    return;
  }
  element.classList.remove("is-swiping");
  target.style.transform = "";
  moveViewedDate(deltaX < 0 ? -1 : 1);
}

elements.shell.addEventListener("click", onActionClick);
elements.shell.addEventListener("pointerdown", onPointerDown);
window.addEventListener("pointermove", onPointerMove);
window.addEventListener("pointerup", onPointerUp);
window.addEventListener("pointercancel", () => {
  if (activePointer) {
    activePointer.element.classList.remove("is-swiping");
    if (activePointer.kind === "date") {
      elements.date.style.removeProperty("transform");
    } else if (activePointer.kind === "practice") {
      activePointer.element.style.removeProperty("--swipe-progress");
    }
  }
  activePointer = null;
});

elements.form.addEventListener("submit", (event) => {
  event.preventDefault();
  savePractice(elements.input.value);
  elements.dialog.close();
});

document.querySelector(".range-picker").addEventListener("click", (event) => {
  const button = event.target.closest("[data-range]");
  if (!button) return;
  currentRange = button.dataset.range;
  renderStatistics();
});

elements.dialog.addEventListener("click", (event) => {
  if (event.target === elements.dialog) elements.dialog.close();
});

window.addEventListener("storage", (event) => {
  if (event.key !== STORAGE_KEY || event.newValue === null) return;
  try {
    const updated = JSON.parse(event.newValue);
    if (!isValidState(updated)) throw new Error("The updated practice data has an invalid format.");
    state = updated;
    renderList();
    if (!elements.statsView.hidden) renderStatistics();
  } catch (error) {
    console.error("Could not sync practice data from another tab.", error);
    showToast("An update from another tab couldn't be read.");
  }
});

function registerServiceWorker() {
  if (!("serviceWorker" in navigator)) return;
  navigator.serviceWorker.register("/sw.js").catch((error) => {
    console.error("Could not register the offline app worker.", error);
    showToast("Offline support couldn't be enabled.");
  });
}

updateDate();
renderList();
registerServiceWorker();
window.setInterval(() => {
  const currentDate = localDateKey();
  if (todayKey !== currentDate) {
    if (viewedDateKey === todayKey) viewedDateKey = currentDate;
    todayKey = currentDate;
    updateDate();
    renderList();
    if (!elements.statsView.hidden) renderStatistics();
  }
}, 60_000);
