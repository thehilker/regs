const key = "still.daily-practices.v1";
if (location.hostname !== "localhost" && location.hostname !== "127.0.0.1") {
  throw new Error("Run these tests on a dedicated local server.");
}
const frame = document.querySelector("iframe");
const results = document.querySelector("#results");
const saved = localStorage.getItem(key);
const failures = [];

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function app() {
  return frame.contentDocument;
}

function click(selector) {
  const element = app().querySelector(selector);
  assert(element, `Missing ${selector}`);
  element.click();
}

function input(selector, value) {
  const field = app().querySelector(selector);
  field.value = value;
  field.dispatchEvent(new Event("input", { bubbles: true }));
}

function submit(selector) {
  app().querySelector(selector).requestSubmit();
}

function reload() {
  return new Promise((resolve) => {
    frame.addEventListener("load", resolve, { once: true });
    frame.contentWindow.location.reload();
  });
}

async function test(name, fn) {
  try {
    await fn();
    results.textContent += `PASS ${name}\n`;
  } catch (error) {
    failures.push(name);
    results.textContent += `FAIL ${name}: ${error.message}\n`;
  }
}

await new Promise((resolve) => {
  frame.addEventListener("load", resolve, { once: true });
  frame.src = "/?inline-form-test";
});
try {
  localStorage.setItem(key, JSON.stringify({
    version: 1,
    practices: [{ id: "one", title: "Read", order: 0, createdAt: new Date().toISOString() }],
    completions: {},
  }));
  await reload();
  results.textContent = "";

  await test("add validates, counts, appends, clears and refocuses", async () => {
    assert(frame.contentWindow.getComputedStyle(app().querySelector('[data-action="add"]')).color === "rgb(255, 95, 31)", "Add action is not orange");
    click('[data-action="add"]');
    let field = app().querySelector('[data-form="add"] input');
    assert(app().activeElement === field, "Add title was not focused");
    assert(field.maxLength === 20 && field.required, "Title constraints are missing");
    assert(frame.contentWindow.getComputedStyle(app().querySelector('[data-form="add"] .save-button')).backgroundColor === "rgb(255, 95, 31)", "Add button is not orange");
    input('[data-form="add"] input', "   ");
    submit('[data-form="add"]');
    assert(app().querySelectorAll(".practice-row").length === 1, "Whitespace was accepted");
    input('[data-form="add"] input', "A".repeat(21));
    submit('[data-form="add"]');
    assert(app().querySelectorAll(".practice-row").length === 1, "Overlong title was accepted");
    input('[data-form="add"] input', "Walk");
    assert(app().querySelector('[data-form="add"] .character-count').textContent === "4 / 20", "Counter did not update");
    submit('[data-form="add"]');
    field = app().querySelector('[data-form="add"] input');
    assert(field.value === "" && app().activeElement === field, "Add form did not reset and refocus");
    input('[data-form="add"] input', "Write");
    submit('[data-form="add"]');
    assert([...app().querySelectorAll(".practice-title")].map((el) => el.textContent).join(",") === "Read,Walk,Write", "Items were not appended");
    await reload();
    assert(app().querySelectorAll(".practice-row").length === 3, "Added items did not persist");
  });

  await test("cancel add discards its draft", () => {
    click('[data-action="add"]');
    input('[data-form="add"] input', "Draft");
    click('[data-action="cancel-add"]');
    click('[data-action="add"]');
    assert(app().querySelector('[data-form="add"] input').value === "", "Cancelled draft returned");
    click('[data-action="cancel-add"]');
  });

  await test("long titles remain visible in the list and history", () => {
    click('.practice-row .practice-toggle');
    input('[data-form="edit"] input', "WWWWWWWWWWWWWWWWWWWW");
    submit('[data-form="edit"]');
    let row = app().querySelector(".practice-row");
    let title = row.querySelector(".practice-title");
    const bounds = title.getBoundingClientRect();
    const text = app().createRange();
    text.selectNodeContents(title);
    const lines = [...text.getClientRects()];
    assert(lines.length > 1, "Long title did not wrap");
    assert(lines.every((line) => line.left >= bounds.left - 1 && line.right <= bounds.right + 1), "Title text exceeds its bounds");
    assert(title.scrollWidth <= title.clientWidth + 1, "Long title is clipped");
    click('.practice-row [data-action="history"]');
    row = app().querySelector(".practice-row");
    title = row.querySelector(".practice-title");
    const last = app().createRange();
    last.setStart(title.firstChild, title.textContent.length - 1);
    last.setEnd(title.firstChild, title.textContent.length);
    assert(last.getBoundingClientRect().right <= row.getBoundingClientRect().right + 1, "History clips the title ending");
    click('.practice-row [data-action="history"]');
    click('.practice-row .practice-toggle');
    input('[data-form="edit"] input', "Read");
    submit('[data-form="edit"]');
  });

  await test("keyboard reorder remains available without Edit list", () => {
    assert(!app().querySelector('[data-action="manage"]'), "Edit list is still present");
    const down = app().querySelector('.practice-row [data-action="down"]');
    down.focus();
    assert(app().activeElement === down, "Move control is not keyboard focusable");
    down.click();
    assert([...app().querySelectorAll(".practice-title")].map((el) => el.textContent).join(",") === "Walk,Read,Write", "Keyboard reorder did not move the item");
    assert(app().activeElement.dataset.action === "down", "Focus was lost after reordering");
    click('.practice-row:nth-child(2) [data-action="up"]');
  });

  await test("failed storage keeps the draft and does not add an item", () => {
    click('[data-action="add"]');
    input('[data-form="add"] input', "Unsaved");
    const storage = frame.contentWindow.Storage.prototype;
    const original = storage.setItem;
    try {
      storage.setItem = () => { throw new Error("Storage unavailable"); };
      submit('[data-form="add"]');
      assert(app().querySelector('[data-form="add"] input').value === "Unsaved", "Failed save lost the draft");
      assert(app().querySelectorAll(".practice-row").length === 3, "Failed save added an item");
    } finally {
      storage.setItem = original;
    }
    click('[data-action="cancel-add"]');
  });

  await test("completion swipe springs after the threshold and can be undone", async () => {
    const win = frame.contentWindow;
    const pointer = (type, x, y) => new win.PointerEvent(type, {
      bubbles: true, isPrimary: true, pointerId: 1, clientX: x, clientY: y,
    });
    const swipe = async (fraction, expected) => {
      let row = app().querySelector(".practice-row");
      const bounds = row.getBoundingClientRect();
      const x = bounds.right - 2;
      const y = bounds.top + bounds.height / 2;
      const titleX = row.querySelector(".practice-title").getBoundingClientRect().x;
      row.querySelector(".practice-toggle").dispatchEvent(pointer("pointerdown", x, y));
      win.dispatchEvent(pointer("pointermove", x - bounds.width * fraction, y));
      row = app().querySelector(".practice-row");
      assert(row.classList.contains("is-complete") === expected, "Swipe changed completion at the wrong threshold");
      assert(row.querySelector(".practice-title").getBoundingClientRect().x === titleX, "Title moved during swipe");
      if (fraction >= 0.75) {
        assert(row.classList.contains("is-completion-settling"), "Completion spring did not start");
        assert(win.getComputedStyle(row, "::before").animationName === "completion-spring", "Completion spring animation is missing");
      }
      win.dispatchEvent(pointer("pointerup", x - bounds.width * fraction, y));
      await new Promise((resolve) => setTimeout(resolve, 500));
      assert(!app().querySelector(".practice-row").classList.contains("is-completion-settling"), "Spring did not settle");
    };
    await swipe(0.5, false);
    await swipe(0.76, true);
    await swipe(0.76, false);
  });

  await test("edit can cancel or save without changing completion data", async () => {
    click('.practice-row [data-action="complete"]');
    click('.practice-row .practice-toggle');
    let field = app().querySelector('[data-form="edit"] input');
    assert(field.value === "Read" && app().activeElement === field, "Edit did not prefill and focus");
    assert(frame.contentWindow.getComputedStyle(app().querySelector(".practice-row.is-editing"), "::before").display === "none", "Completed item still has an orange editing background");
    assert(frame.contentWindow.getComputedStyle(field).color === "rgb(232, 233, 223)", "Edit title is not readable on the dark background");
    assert(frame.contentWindow.getComputedStyle(app().querySelector('[data-form="edit"] .save-button')).backgroundColor === "rgb(255, 95, 31)", "Save button is not orange");
    assert(!app().querySelector('.practice-row.is-editing .manage-controls'), "Reorder controls remain visible");
    input('[data-form="edit"] input', "Changed");
    click('[data-action="cancel-edit"]');
    assert(app().querySelector(".practice-title").textContent === "Read", "Cancel changed the title");
    click('.practice-row .practice-toggle');
    input('[data-form="edit"] input', "Study");
    submit('[data-form="edit"]');
    assert(app().querySelector(".practice-title").textContent === "Study", "Title did not save");
    assert(app().querySelector(".practice-row").classList.contains("is-complete"), "Completion was lost");
    await reload();
    assert(app().querySelector(".practice-title").textContent === "Study", "Edited title did not persist");
  });

  await test("delete requires confirmation and leaves Add available when empty", () => {
    frame.contentWindow.confirm = () => false;
    click('.practice-row .practice-toggle');
    click('.is-editing [data-action="delete"]');
    assert(app().querySelector('[data-form="edit"]'), "Cancelled deletion closed the form");
    assert(app().querySelectorAll(".practice-row").length === 3, "Cancelled deletion removed an item");
    frame.contentWindow.confirm = () => true;
    click('.is-editing [data-action="delete"]');
    assert(app().activeElement.classList.contains("practice-toggle"), "Focus did not return to the list");
    while (app().querySelector(".practice-row")) {
      click('.practice-row .practice-toggle');
      click('.is-editing [data-action="delete"]');
    }
    assert(app().querySelector('[data-action="add"]'), "Add is unavailable for an empty list");
    assert(app().activeElement.matches('[data-action="add"]'), "Focus did not return to Add");
    click('[data-action="add"]');
    assert(app().activeElement === app().querySelector('[data-form="add"] input'), "Empty-list Add did not focus");
  });
} finally {
  if (saved === null) localStorage.removeItem(key);
  else localStorage.setItem(key, saved);
  document.body.dataset.testStatus = failures.length ? "failed" : "passed";
}
