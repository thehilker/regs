const STORAGE_KEY = "still.daily-practices.v1";
const NS = "http://www.w3.org/2000/svg";
const initialPractices = ["Run", "Read", "Pray", "Write", "Stretch", "Play guitar"];

const elements = {
  shell: document.querySelector(".app-shell"),
  date: document.querySelector(".date-heading"),
  previousDay: document.querySelector('[data-action="previous-day"]'),
  nextDay: document.querySelector('[data-action="next-day"]'),
  list: document.querySelector(".practice-list"),
  dailyView: document.querySelector(".daily-view"),
  statsView: document.querySelector(".statistics-view"),
  statsTitle: document.querySelector(".stats-title"),
  chart: document.querySelector(".history-chart"),
  chartDates: document.querySelector(".chart-dates"),
  summaryTotal: document.querySelector(".summary-total"),
  summaryRate: document.querySelector(".summary-rate"),
  statsFootnote: document.querySelector(".stats-footnote"),
  toast: document.querySelector(".toast"),
};

let storageReadFailed = false;
let state = loadState();
let todayKey = localDateKey();
let viewedDateKey = todayKey;
let expandedHistoryId = null;
let currentPracticeId = null;
let addDraft = null;
let editDraft = null;
let currentRange = "30";
let activePointer = null;
let suppressedSwipeClick = null;
let toastTimeout = 0;
const historyGlideFrames = new WeakMap();
const historyBounceAnimations = new WeakMap();
const historyRevealFrames = new WeakMap();
const swipeFillAnimations = new WeakMap();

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

function renderPracticeForm(draft, practice = null) {
  const form = document.createElement("form");
  form.className = "inline-form";
  form.dataset.form = practice ? "edit" : "add";
  const input = document.createElement("input");
  input.name = "title";
  input.type = "text";
  input.maxLength = 20;
  input.required = true;
  input.autocomplete = "off";
  input.placeholder = "Name your practice";
  input.value = draft.value;
  input.setAttribute("aria-label", practice ? `Title for ${practice.title}` : "New practice title");
  const counter = document.createElement("span");
  counter.className = "character-count";
  counter.id = practice ? "edit-title-count" : "add-title-count";
  counter.textContent = `${draft.value.length} / 20`;
  input.setAttribute("aria-describedby", counter.id);
  const field = document.createElement("div");
  field.className = "inline-form-field";
  field.append(input, counter);
  const actions = document.createElement("div");
  actions.className = "inline-form-actions";
  const submit = document.createElement("button");
  submit.type = "submit";
  submit.className = "save-button";
  submit.textContent = practice ? "Save" : "Add item";
  const cancel = document.createElement("button");
  cancel.type = "button";
  cancel.className = "text-button";
  cancel.dataset.action = practice ? "cancel-edit" : "cancel-add";
  cancel.textContent = "Cancel";
  actions.append(submit, cancel);
  if (practice) {
    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "text-button inline-delete";
    remove.dataset.action = "delete";
    remove.textContent = "Delete";
    actions.append(remove);
  }
  form.append(field, actions);
  return form;
}

function renderList() {
  if (activePointer?.kind === "reorder") {
    cancelAnimationFrame(activePointer.scrollFrame);
    suppressedSwipeClick = { practiceId: activePointer.id, expiresAt: Date.now() + 400 };
    activePointer = null;
  } else if (
    (activePointer?.kind === "practice" && activePointer.reveal) ||
    activePointer?.kind === "history-reveal"
  ) {
    window.clearTimeout(activePointer.holdTimer);
    suppressedSwipeClick = { practiceId: activePointer.id, expiresAt: Date.now() + 250 };
    activePointer = null;
  }
  const practices = orderedPractices();
  const previousHistoryRow = expandedHistoryId
    ? elements.list.querySelector(`[data-id="${CSS.escape(expandedHistoryId)}"]`)
    : null;
  const previousHistoryScrollLeft = previousHistoryRow?.scrollLeft ?? null;
  elements.list.replaceChildren();

  for (const [index, practice] of practices.entries()) {
    const completed = isComplete(practice);
    const historyExpanded = expandedHistoryId === practice.id;
    const item = document.createElement("li");
    item.className = `practice-row${completed ? " is-complete" : ""}${historyExpanded ? " is-history-open" : ""}`;
    item.dataset.id = practice.id;

    if (editDraft?.id === practice.id) {
      item.classList.remove("is-history-open");
      item.classList.add("is-editing");
      item.append(renderPracticeForm(editDraft, practice));
      elements.list.append(item);
      continue;
    }

    const main = document.createElement("div");
    main.className = "practice-main";

    const toggle = document.createElement("button");
    toggle.type = "button";
    toggle.className = "practice-toggle";
    toggle.dataset.action = "rename";
    toggle.setAttribute(
      "aria-label",
      `Edit ${practice.title}, ${completed ? "completed" : "not completed"} for ${elements.date.textContent}`,
    );
    const title = document.createElement("span");
    title.className = "practice-title";
    title.textContent = practice.title;
    const mark = document.createElement("span");
    mark.className = "check-mark";
    mark.innerHTML = svgIcon("check");
    mark.setAttribute("aria-hidden", "true");
    toggle.append(title, mark);

    const completionButton = document.createElement("button");
    completionButton.type = "button";
    completionButton.className = "completion-toggle";
    completionButton.dataset.action = "complete";
    completionButton.textContent = completed ? "Undo" : "Mark done";
    completionButton.setAttribute(
      "aria-label",
      `${completed ? "Undo" : "Mark"} ${practice.title} ${completed ? "for" : "complete for"} ${elements.date.textContent}`,
    );
    completionButton.setAttribute("aria-pressed", String(completed));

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
    main.append(history, completionButton, historyButton);

    const management = document.createElement("div");
    management.className = "manage-controls";
    const up = actionButton("up", `Move ${practice.title} up`, "↑");
    const down = actionButton("down", `Move ${practice.title} down`, "↓");
    up.disabled = index === 0;
    down.disabled = index === practices.length - 1;
    management.append(up, down);

    item.append(main, management);
    elements.list.append(item);
  }

  const addRow = document.createElement("li");
  addRow.className = "add-row";
  if (addDraft) {
    addRow.append(renderPracticeForm(addDraft));
  } else {
    const addButton = document.createElement("button");
    addButton.type = "button";
    addButton.className = "add-row-button";
    addButton.dataset.action = "add";
    addButton.innerHTML = '<span class="add-mark" aria-hidden="true">+</span><span>Add</span>';
    addRow.append(addButton);
  }
  elements.list.append(addRow);

  if (expandedHistoryId && previousHistoryScrollLeft !== null) {
    const row = elements.list.querySelector(`[data-id="${CSS.escape(expandedHistoryId)}"]`);
    if (row) row.scrollLeft = previousHistoryScrollLeft;
  }
}

function commitCompletion(practiceId, day = viewedDateKey) {
  const previous = state.completions[practiceId];
  const entries = new Set(previous ?? []);
  const completed = entries.has(day);
  if (completed) entries.delete(day);
  else entries.add(day);
  state.completions[practiceId] = [...entries].sort();
  if (!persist()) {
    if (previous === undefined) delete state.completions[practiceId];
    else state.completions[practiceId] = previous;
    return false;
  }
  renderList();
  const row = elements.list.querySelector(`[data-id="${CSS.escape(practiceId)}"]`);
  if (row) {
    row.classList.add("just-toggled");
    window.setTimeout(() => row.classList.remove("just-toggled"), 340);
  }
  return true;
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
  const row = elements.list.querySelector(`[data-id="${CSS.escape(practiceId)}"]`);
  const button = row?.querySelector(`[data-action="${direction < 0 ? "up" : "down"}"]`);
  (button?.disabled ? row.querySelector(".practice-toggle") : button)?.focus({ preventScroll: true });
}

function deletePractice(practiceId) {
  const practice = state.practices.find((item) => item.id === practiceId);
  if (!practice) return;
  const confirmed = window.confirm(
    `Delete "${practice.title}" and its completion history? This cannot be undone.`,
  );
  if (!confirmed) return;
  if (expandedHistoryId === practiceId) expandedHistoryId = null;
  if (editDraft?.id === practiceId) editDraft = null;
  state.practices = state.practices.filter((item) => item.id !== practiceId);
  delete state.completions[practiceId];
  orderedPractices().forEach((item, order) => {
    item.order = order;
  });
  persist();
  renderList();
  return true;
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
      if (row.scrollLeft <= 0 && speed < -0.02 && !window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
        const distance = Math.min(18, -speed * 14);
        const animation = row.querySelector(".inline-history").animate(
          [
            { transform: "translateX(0)" },
            { transform: `translateX(${distance}px)`, offset: 0.35 },
            { transform: "translateX(0)" },
          ],
          { duration: 360, easing: "ease-out" },
        );
        historyBounceAnimations.set(row, animation);
        animation.onfinish = () => historyBounceAnimations.delete(row);
      }
    }
  };

  historyGlideFrames.set(row, requestAnimationFrame(tick));
}

function startHistoryReveal(row) {
  const practice = state.practices.find((item) => item.id === row.dataset.id);
  if (!practice) throw new Error("Cannot reveal history for a missing practice.");
  const history = row.querySelector(".inline-history");
  history.replaceChildren(renderHistoryStrip(practice), renderInlineStats(practice));
  history.hidden = false;
  history.inert = true;
  history.setAttribute("aria-hidden", "true");
  row.append(history);
  row.classList.add("is-history-preview");
  return { row, history, width: history.getBoundingClientRect().width, offset: 0 };
}

function cancelHistoryReveal(reveal) {
  const { row, history } = reveal;
  history.hidden = true;
  history.inert = false;
  history.removeAttribute("aria-hidden");
  history.replaceChildren();
  row.querySelector(".practice-main").append(history);
  row.classList.remove("is-history-preview");
  row.style.removeProperty("--history-reveal-offset");
}

function finishHistoryReveal(row) {
  const reveal = historyRevealFrames.get(row);
  if (reveal) cancelAnimationFrame(reveal.frame);
  historyRevealFrames.delete(row);
  if (!row.isConnected) return;
  renderList();
}

function moveHistoryReveal(reveal, distance) {
  const overshoot = Math.max(0, distance - reveal.width);
  reveal.offset = Math.min(Math.max(0, distance), reveal.width) + 24 * (1 - Math.exp(-overshoot / 90));
  reveal.row.style.setProperty("--history-reveal-offset", `${reveal.offset}px`);
}

function settleHistoryReveal(reveal, open = true) {
  const { row, width } = reveal;
  const target = open ? width : 0;
  reveal.settleOpen = open;
  expandedHistoryId = open ? row.dataset.id : null;
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
    finishHistoryReveal(row);
    return;
  }
  let position = reveal.offset;
  let velocity = 0;
  let previousTime = null;
  const tick = (time) => {
    if (!row.isConnected) {
      historyRevealFrames.delete(row);
      return;
    }
    const elapsed = previousTime === null ? 0 : Math.min((time - previousTime) / 1000, 0.032);
    previousTime = time;
    velocity += ((target - position) * 160 - velocity * 14) * elapsed;
    position += velocity * elapsed;
    reveal.offset = Math.max(0, Math.min(width + 24, position));
    row.style.setProperty("--history-reveal-offset", `${reveal.offset}px`);
    if (Math.abs(position - target) < 0.2 && Math.abs(velocity) < 2) {
      finishHistoryReveal(row);
    } else {
      reveal.frame = requestAnimationFrame(tick);
    }
  };
  historyRevealFrames.set(row, reveal);
  reveal.frame = requestAnimationFrame(tick);
}

function clearSwipeFill(row) {
  const swipe = swipeFillAnimations.get(row);
  if (swipe) cancelAnimationFrame(swipe.frame);
  swipeFillAnimations.delete(row);
  if (row.classList.contains("is-swipe-preview")) {
    row.classList.add("is-swipe-finishing");
    requestAnimationFrame(() => row.classList.remove("is-swipe-finishing"));
  }
  row.querySelector(".swipe-fill")?.remove();
  row.classList.remove("is-swipe-preview", "is-swipe-settling");
  row.style.removeProperty("--swipe-percent");
  row.style.removeProperty("--swipe-width");
  row.style.removeProperty("--swipe-title-incoming");
  row.style.removeProperty("--swipe-title-base");
}

function createSwipeFill(row, becomingComplete, centerY) {
  clearSwipeFill(row);
  const svg = document.createElementNS(NS, "svg");
  svg.classList.add("swipe-fill");
  svg.setAttribute("viewBox", "0 0 1000 1000");
  svg.setAttribute("preserveAspectRatio", "none");
  svg.setAttribute("aria-hidden", "true");
  const path = document.createElementNS(NS, "path");
  path.setAttribute("fill", becomingComplete ? "var(--complete)" : "var(--ink)");
  svg.append(path);
  row.append(svg);
  row.classList.add("is-swipe-preview");
  row.style.setProperty("--swipe-width", `${row.clientWidth}px`);
  row.style.setProperty("--swipe-title-incoming", becomingComplete ? "var(--ink)" : "var(--paper)");
  row.style.setProperty("--swipe-title-base", becomingComplete ? "var(--paper)" : "var(--ink)");
  return { row, path, centerY };
}

function drawSwipeFill(swipe, progress) {
  const amount = Math.max(0, Math.min(1, progress));
  const tip = amount * 1000;
  const edge = Math.max(0, tip - 130 * Math.sin(Math.PI * amount));
  const y = Math.max(200, Math.min(800, swipe.centerY * 1000));
  swipe.path.setAttribute("d",
    `M 0 0 H ${edge} C ${edge} ${y * 0.5} ${tip} ${y * 0.5} ${tip} ${y} ` +
    `C ${tip} ${y + (1000 - y) * 0.5} ${edge} ${y + (1000 - y) * 0.5} ${edge} 1000 H 0 Z`);
  swipe.row.style.setProperty("--swipe-percent", `${amount * 100}%`);
}

function animateSwipeFill(swipe, from, target) {
  const { row } = swipe;
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
    clearSwipeFill(row);
    return;
  }
  let position = from;
  let velocity = 0;
  let previousTime = null;
  const tick = (time) => {
    if (!row.isConnected) {
      swipeFillAnimations.delete(row);
      return;
    }
    const elapsed = previousTime === null ? 0 : Math.min((time - previousTime) / 1000, 0.032);
    previousTime = time;
    velocity += ((target - position) * 220 - velocity * 20) * elapsed;
    position += velocity * elapsed;
    drawSwipeFill(swipe, position);
    if (Math.abs(position - target) < 0.001 && Math.abs(velocity) < 0.01) {
      clearSwipeFill(row);
    } else {
      swipe.frame = requestAnimationFrame(tick);
    }
  };
  swipeFillAnimations.set(row, swipe);
  swipe.frame = requestAnimationFrame(tick);
}

function updateReorder(pointer, clientY) {
  pointer.lastY = clientY;
  const row = pointer.element;
  const rows = [...elements.list.querySelectorAll(".practice-row:not(.is-reordering)")];
  const next = rows.find((item) => {
    const bounds = item.getBoundingClientRect();
    return clientY < bounds.top + bounds.height / 2;
  });
  if (next !== row.nextElementSibling) elements.list.insertBefore(row, next ?? elements.list.querySelector(".add-row"));
  const top = row.getBoundingClientRect().top - pointer.reorderOffset;
  pointer.reorderOffset = clientY - pointer.grabOffset - top;
  row.style.setProperty("--reorder-offset", `${pointer.reorderOffset}px`);
}

function scrollReorder(pointer) {
  if (activePointer !== pointer || pointer.kind !== "reorder") return;
  const edge = 60;
  const distance = pointer.lastY < edge
    ? pointer.lastY - edge
    : Math.max(0, pointer.lastY - (window.innerHeight - edge));
  const bounds = elements.list.getBoundingClientRect();
  const canScroll = distance < 0 ? bounds.top < edge : bounds.bottom > window.innerHeight - edge;
  if (distance && canScroll) {
    window.scrollBy(0, Math.max(-12, Math.min(12, distance / 4)));
    updateReorder(pointer, pointer.lastY);
  }
  pointer.scrollFrame = requestAnimationFrame(() => scrollReorder(pointer));
}

function finishReorder(pointer, cancelled = false) {
  cancelAnimationFrame(pointer.scrollFrame);
  pointer.element.classList.remove("is-reordering");
  pointer.element.style.removeProperty("--reorder-offset");
  suppressedSwipeClick = { practiceId: pointer.id, expiresAt: Date.now() + 400 };
  if (!cancelled) {
    const order = new Map(
      [...elements.list.querySelectorAll(".practice-row")].map((row, index) => [row.dataset.id, index]),
    );
    state.practices.forEach((practice) => {
      practice.order = order.get(practice.id);
    });
    persist();
  }
  activePointer = null;
  renderList();
}

function startReorderTimer(pointer, event) {
  pointer.holdTimer = window.setTimeout(() => {
    if (activePointer !== pointer || !pointer.element.isConnected) return;
    pointer.kind = "reorder";
    pointer.lastY = pointer.startY;
    pointer.grabOffset = pointer.startY - pointer.element.getBoundingClientRect().top;
    pointer.reorderOffset = 0;
    pointer.element.classList.add("is-reordering");
    if (pointer.element.setPointerCapture) pointer.element.setPointerCapture(event.pointerId);
    pointer.scrollFrame = requestAnimationFrame(() => scrollReorder(pointer));
  }, 500);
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

  if (action === "add") {
    addDraft = { value: "" };
    renderList();
    elements.list.querySelector('[data-form="add"] input').focus();
  } else if (action === "complete" && practiceId) {
    commitCompletion(practiceId);
    if (event.detail === 0) {
      elements.list.querySelector(`[data-id="${CSS.escape(practiceId)}"] .completion-toggle`)
        ?.focus({ preventScroll: true });
    }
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
    if (practice) {
      editDraft = { id: practiceId, value: practice.title };
      renderList();
      elements.list.querySelector('[data-form="edit"] input').focus();
    }
  } else if (action === "cancel-add") {
    addDraft = null;
    renderList();
    elements.list.querySelector('[data-action="add"]').focus();
  } else if (action === "cancel-edit") {
    editDraft = null;
    renderList();
    elements.list.querySelector(`[data-id="${CSS.escape(practiceId)}"] .practice-toggle`)?.focus();
  } else if (action === "up" && practiceId) {
    reorderPractice(practiceId, -1);
  } else if (action === "down" && practiceId) {
    reorderPractice(practiceId, 1);
  } else if (action === "delete" && practiceId) {
    const index = orderedPractices().findIndex((practice) => practice.id === practiceId);
    if (deletePractice(practiceId)) {
      const rows = elements.list.querySelectorAll(".practice-row");
      const next = rows[Math.min(index, rows.length - 1)];
      (next?.querySelector(".practice-toggle") ?? elements.list.querySelector('[data-action="add"]')
        ?? elements.list.querySelector('[data-form="add"] input'))?.focus();
    }
  } else if (action === "back") {
    showDailyView();
  } else if (action === "previous-day") {
    moveViewedDate(-1);
  } else if (action === "next-day") {
    moveViewedDate(1);
  }
}

function onPointerDown(event) {
  if (event.button > 0 || !event.isPrimary || activePointer) return;
  const dateNavigation = event.target.closest(".date-navigation");
  if (dateNavigation && !event.target.closest(".date-step")) {
    activePointer = {
      kind: "date",
      element: dateNavigation,
      pointerId: event.pointerId,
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
  if (event.target.closest(".manage-controls, .history-toggle, .completion-toggle, .inline-form")) return;
  const reveal = historyRevealFrames.get(row);
  if (reveal) {
    cancelAnimationFrame(reveal.frame);
    historyRevealFrames.delete(row);
    activePointer = {
      kind: "history-reveal",
      element: row,
      pointerId: event.pointerId,
      id: row.dataset.id,
      reveal,
      resumeOpen: reveal.settleOpen,
      startOffset: reveal.offset,
      startX: event.clientX,
      startY: event.clientY,
      deltaX: 0,
      deltaY: 0,
      moved: false,
    };
    return;
  }
  clearSwipeFill(row);
  if (row.classList.contains("is-history-open")) {
    const glideFrame = historyGlideFrames.get(row);
    if (glideFrame) cancelAnimationFrame(glideFrame);
    historyGlideFrames.delete(row);
    historyBounceAnimations.get(row)?.cancel();
    historyBounceAnimations.delete(row);
    activePointer = {
      kind: "history-scroll",
      element: row,
      pointerId: event.pointerId,
      id: row.dataset.id,
      startX: event.clientX,
      startY: event.clientY,
      lastX: event.clientX,
      lastTime: event.timeStamp,
      startScrollLeft: row.scrollLeft,
      maxScroll: row.scrollWidth - row.clientWidth,
      historyPull: 0,
      velocityX: 0,
      deltaX: 0,
      deltaY: 0,
      moved: false,
      captured: false,
    };
    if (event.target.closest(".practice-toggle")) startReorderTimer(activePointer, event);
    return;
  }
  if (event.target.closest(".inline-history") && !event.target.closest(".practice-toggle")) return;
  const bounds = row.getBoundingClientRect();
  activePointer = {
    kind: "practice",
    element: row,
    pointerId: event.pointerId,
    id: row.dataset.id,
    width: bounds.width,
    centerY: (event.clientY - bounds.top) / bounds.height,
    startX: event.clientX,
    startY: event.clientY,
    deltaX: 0,
    deltaY: 0,
    moved: false,
  };
  if (event.target.closest(".practice-toggle")) startReorderTimer(activePointer, event);
}

function onPointerMove(event) {
  if (!activePointer || event.pointerId !== activePointer.pointerId) return;
  if (activePointer.kind === "reorder") {
    updateReorder(activePointer, event.clientY);
    return;
  }
  const { element, kind, startX, startY, startScrollLeft } = activePointer;
  if (kind === "completed-swipe") return;
  const deltaX = event.clientX - startX;
  const deltaY = event.clientY - startY;
  if (Math.hypot(deltaX, deltaY) > 9) {
    window.clearTimeout(activePointer.holdTimer);
    if (kind === "practice") activePointer.moved = true;
  }
  activePointer.deltaX = deltaX;
  activePointer.deltaY = deltaY;
  if (kind === "history-reveal") {
    if (activePointer.moved || (Math.abs(deltaX) > 9 && Math.abs(deltaX) > Math.abs(deltaY) * 1.1)) {
      activePointer.moved = true;
      moveHistoryReveal(activePointer.reveal, activePointer.startOffset + deltaX);
    }
    return;
  }
  if (kind === "history-scroll") {
    const elapsed = Math.max(1, event.timeStamp - activePointer.lastTime);
    activePointer.velocityX = (event.clientX - activePointer.lastX) / elapsed;
    activePointer.lastX = event.clientX;
    activePointer.lastTime = event.timeStamp;
    if (activePointer.moved || (Math.abs(deltaX) > 9 && Math.abs(deltaX) > Math.abs(deltaY) * 1.1)) {
      activePointer.moved = true;
      element.classList.add("is-swiping");
      if (!activePointer.captured && element.setPointerCapture) {
        element.setPointerCapture(event.pointerId);
        activePointer.captured = true;
      }
      if (event.cancelable) event.preventDefault();
      const overshoot = Math.max(0, deltaX - startScrollLeft);
      const maxPull = Math.min(120, element.clientWidth * 0.35);
      activePointer.historyPull = maxPull ? maxPull * (1 - Math.exp(-overshoot * 0.55 / maxPull)) : 0;
      element.scrollLeft = Math.max(0, Math.min(activePointer.maxScroll, startScrollLeft - deltaX));
      element.style.setProperty("--history-pull", `${activePointer.historyPull}px`);
    }
    return;
  }
  if (kind === "practice") {
    if (activePointer.reveal || (!activePointer.swipe && deltaX > 9 && deltaX > Math.abs(deltaY) * 1.1)) {
      if (!activePointer.reveal) activePointer.reveal = startHistoryReveal(element);
      moveHistoryReveal(activePointer.reveal, deltaX);
      return;
    }
    if (activePointer.swipe || (deltaX < -9 && -deltaX > Math.abs(deltaY) * 1.1)) {
      const progress = Math.max(0, -deltaX / activePointer.width);
      if (!activePointer.swipe) {
        activePointer.swipe = createSwipeFill(element, !element.classList.contains("is-complete"), activePointer.centerY);
      }
      activePointer.swipeProgress = Math.min(1, progress);
      drawSwipeFill(activePointer.swipe, progress);
      if (progress >= 0.6) {
        activePointer.kind = "completed-swipe";
        const becomingComplete = !element.classList.contains("is-complete");
        if (commitCompletion(activePointer.id)) {
          const row = elements.list.querySelector(`[data-id="${CSS.escape(activePointer.id)}"]`);
          row.classList.remove("just-toggled");
          const swipe = createSwipeFill(row, becomingComplete, activePointer.centerY);
          row.classList.add("is-swipe-settling");
          drawSwipeFill(swipe, progress);
          animateSwipeFill(swipe, progress, 1);
        } else {
          animateSwipeFill(activePointer.swipe, progress, 0);
        }
      }
    }
    return;
  }
  if (kind === "date" && Math.abs(deltaX) > 9 && Math.abs(deltaX) > Math.abs(deltaY) * 1.1) {
    activePointer.moved = true;
    element.classList.add("is-swiping");
    elements.date.style.transform = `translateX(${Math.max(-56, Math.min(56, deltaX))}px)`;
  }
}

function onPointerUp(event) {
  if (!activePointer || event.pointerId !== activePointer.pointerId) return;
  window.clearTimeout(activePointer.holdTimer);
  if (activePointer.kind === "reorder") {
    if (activePointer.touchIdentifier === undefined) finishReorder(activePointer);
    return;
  }
  const { kind, element, id, deltaX, deltaY, moved, velocityX, historyPull, swipe, swipeProgress, reveal, resumeOpen } = activePointer;
  activePointer = null;
  if (kind === "history-reveal") {
    if (moved) suppressedSwipeClick = { practiceId: id, expiresAt: Date.now() + 250 };
    const open = !moved || deltaX === 0 ? resumeOpen : deltaX > 0 || reveal.offset >= reveal.width / 2;
    settleHistoryReveal(reveal, open);
    return;
  }
  if (kind === "completed-swipe") {
    suppressedSwipeClick = { practiceId: id, expiresAt: Date.now() + 250 };
    return;
  }
  if (kind === "history-scroll") {
    element.classList.remove("is-swiping");
    element.style.removeProperty("--history-pull");
    if (moved) {
      suppressedSwipeClick = { practiceId: id, expiresAt: Date.now() + 250 };
      const maxScroll = element.scrollWidth - element.clientWidth;
      const returnedToTitle =
        deltaX < -40 &&
        Math.abs(deltaX) > Math.abs(deltaY) * 1.2 &&
        maxScroll - element.scrollLeft <= 2;
      if (returnedToTitle) toggleInlineHistory(id);
      else if (!historyPull) glideHistory(element, -velocityX);
    }
    return;
  }
  if (kind === "practice") {
    if (reveal) {
      if (reveal.offset > 9) settleHistoryReveal(reveal);
      else cancelHistoryReveal(reveal);
    }
    if (swipe) animateSwipeFill(swipe, swipeProgress, 0);
    if (moved) suppressedSwipeClick = { practiceId: id, expiresAt: Date.now() + 250 };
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
window.addEventListener("pointercancel", (event) => {
  if (!activePointer || event.pointerId !== activePointer.pointerId) return;
  if (activePointer) {
    window.clearTimeout(activePointer.holdTimer);
    if (activePointer.kind === "reorder") {
      if (activePointer.touchIdentifier === undefined) finishReorder(activePointer, true);
      return;
    }
    activePointer.element.classList.remove("is-swiping");
    if (activePointer.kind === "date") {
      elements.date.style.removeProperty("transform");
    } else if (activePointer.kind === "history-scroll") {
      activePointer.element.style.removeProperty("--history-pull");
    } else if (activePointer.kind === "history-reveal") {
      settleHistoryReveal(activePointer.reveal, activePointer.resumeOpen);
    } else if (activePointer.kind === "practice" && activePointer.swipe) {
      animateSwipeFill(activePointer.swipe, activePointer.swipeProgress, 0);
    } else if (activePointer.kind === "practice" && activePointer.reveal) {
      cancelHistoryReveal(activePointer.reveal);
    }
  }
  activePointer = null;
});
elements.list.addEventListener("touchstart", (event) => {
  if (activePointer?.holdTimer && activePointer.touchIdentifier === undefined && event.changedTouches.length === 1) {
    activePointer.touchIdentifier = event.changedTouches[0].identifier;
  }
}, { passive: true });
window.addEventListener("touchmove", (event) => {
  if (activePointer?.kind !== "reorder" || activePointer.touchIdentifier === undefined) return;
  const touch = [...event.changedTouches].find((item) => item.identifier === activePointer.touchIdentifier);
  if (!touch) return;
  if (event.cancelable) event.preventDefault();
  updateReorder(activePointer, touch.clientY);
}, { passive: false });
window.addEventListener("touchend", (event) => {
  if (activePointer?.kind !== "reorder") return;
  if ([...event.changedTouches].some((touch) => touch.identifier === activePointer.touchIdentifier)) {
    finishReorder(activePointer);
  }
});
window.addEventListener("touchcancel", (event) => {
  if (activePointer?.kind !== "reorder") return;
  if ([...event.changedTouches].some((touch) => touch.identifier === activePointer.touchIdentifier)) {
    finishReorder(activePointer, true);
  }
});
elements.list.addEventListener("contextmenu", (event) => {
  if (activePointer?.kind === "reorder") event.preventDefault();
});

elements.list.addEventListener("input", (event) => {
  const form = event.target.closest(".inline-form");
  if (!form || event.target.name !== "title") return;
  const draft = form.dataset.form === "add" ? addDraft : editDraft;
  if (!draft) return;
  draft.value = event.target.value;
  event.target.setCustomValidity("");
  form.querySelector(".character-count").textContent = `${draft.value.length} / 20`;
});

elements.list.addEventListener("submit", (event) => {
  const form = event.target.closest(".inline-form");
  if (!form) return;
  event.preventDefault();
  const input = form.elements.title;
  const title = input.value.trim();
  if (!title || input.value.length > 20) {
    input.setCustomValidity(!title ? "Enter a title." : "Use 20 characters or fewer.");
    input.reportValidity();
    return;
  }
  input.setCustomValidity("");
  if (form.dataset.form === "add") {
    const practice = { id: createId(), title, order: state.practices.length, createdAt: new Date().toISOString() };
    state.practices.push(practice);
    if (!persist()) {
      state.practices.pop();
      return;
    }
    addDraft.value = "";
    renderList();
    elements.list.querySelector('[data-form="add"] input').focus();
  } else {
    const practice = state.practices.find((item) => item.id === editDraft?.id);
    if (!practice) {
      showToast("That practice is no longer here.");
      return;
    }
    const previousTitle = practice.title;
    practice.title = title;
    if (!persist()) {
      practice.title = previousTitle;
      return;
    }
    editDraft = null;
    renderList();
    elements.list.querySelector(`[data-id="${CSS.escape(practice.id)}"] .practice-toggle`)?.focus();
  }
});

document.querySelector(".range-picker").addEventListener("click", (event) => {
  const button = event.target.closest("[data-range]");
  if (!button) return;
  currentRange = button.dataset.range;
  renderStatistics();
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
