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

  await test("left swipe fills and toggles at 60 percent", async () => {
    const win = frame.contentWindow;
    const pointer = (type, x, y) => new win.PointerEvent(type, {
      bubbles: true, isPrimary: true, pointerId: 1, clientX: x, clientY: y,
    });
    const swipe = (fraction, expected, thresholdReached) => {
      const row = app().querySelector(".practice-row");
      const bounds = row.getBoundingClientRect();
      const x = 0;
      const y = bounds.top + bounds.height / 2;
      const title = row.querySelector(".practice-toggle");
      const titleX = row.querySelector(".practice-title").getBoundingClientRect().x;
      const before = localStorage.getItem(key);
      title.dispatchEvent(pointer("pointerdown", x, y));
      win.dispatchEvent(pointer("pointermove", x + bounds.width * fraction, y));
      const current = app().querySelector(".practice-row");
      assert(current.classList.contains("is-complete") === expected, "Completion changed at the wrong threshold");
      assert(!current.classList.contains("is-history-open"), "Swipe opened history");
      assert(current.querySelector(".practice-title").getBoundingClientRect().x === titleX, "Title moved during swipe");
      const fill = current.querySelector(".swipe-fill path");
      assert(fill, "Liquid fill is missing");
      const color = win.getComputedStyle(fill).fill;
      assert(color === (expected === thresholdReached ? "rgb(255, 95, 31)" : "rgb(16, 17, 15)"), "Swipe fill has the wrong color");
      assert(fill.getAttribute("d").includes(" C "), "Swipe fill has no curved edge");
      assert(parseFloat(win.getComputedStyle(current.querySelector(".practice-title")).backgroundSize) === current.clientWidth, "Title colors do not align with the row");
      assert(win.getComputedStyle(fill.parentElement).transform === "matrix(-1, 0, 0, 1, 0, 0)", "Fill does not enter from the right");
      assert(win.getComputedStyle(current.querySelector(".practice-title")).backgroundImage.includes("to left"), "Title colors do not follow the fill");
      if (!thresholdReached) assert(localStorage.getItem(key) === before, "Incomplete swipe changed saved data");
      win.dispatchEvent(pointer("pointerup", x + bounds.width * fraction, y));
      current.querySelector(".practice-toggle").click();
      assert(!app().querySelector('[data-form="edit"]'), "Swipe opened the editor");
    };
    swipe(-0.599, false, false);
    await new Promise((resolve) => setTimeout(resolve, 900));
    assert(!app().querySelector(".swipe-fill"), "Incomplete swipe did not spring back");
    swipe(-0.6, true, true);
    swipe(-0.599, true, false);
    swipe(-0.6, false, true);
    await new Promise((resolve) => setTimeout(resolve, 900));
    assert(!app().querySelector(".swipe-fill"), "Completed swipe did not settle");
  });

  await test("right swipe reveals history with a rubber-band finish", async () => {
    const win = frame.contentWindow;
    const row = app().querySelector(".practice-row");
    const main = row.querySelector(".practice-main");
    const bounds = row.getBoundingClientRect();
    const y = bounds.top + bounds.height / 2;
    const pointer = (type, x) => new win.PointerEvent(type, {
      bubbles: true, isPrimary: true, pointerId: 1, clientX: x, clientY: y,
    });
    const before = localStorage.getItem(key);
    const title = row.querySelector(".practice-toggle");
    title.dispatchEvent(pointer("pointerdown", 0));
    win.dispatchEvent(pointer("pointermove", 40));
    assert(row.classList.contains("is-history-preview"), "History preview did not start");
    assert(Math.abs(main.getBoundingClientRect().left - bounds.left - 40) < 1, "Content did not follow the drag");
    assert(row.querySelector(".inline-history").inert, "Preview controls are prematurely interactive");
    win.dispatchEvent(pointer("pointercancel", 40));
    assert(!row.classList.contains("is-history-preview") && row.querySelector(".inline-history").hidden, "Cancelled preview remained open");

    title.dispatchEvent(pointer("pointerdown", 0));
    win.dispatchEvent(pointer("pointermove", 80));
    const history = row.querySelector(".inline-history");
    const width = history.getBoundingClientRect().width;
    win.dispatchEvent(pointer("pointermove", width + 500));
    const pulled = parseFloat(row.style.getPropertyValue("--history-reveal-offset"));
    assert(pulled > width && pulled < width + 24, "End resistance is missing");
    win.dispatchEvent(pointer("pointermove", 80));
    win.dispatchEvent(pointer("pointerup", 80));
    let maxOffset = 0;
    let lastPreview;
    const start = win.performance.now();
    await new Promise((resolve) => {
      const sample = (time) => {
        if (row.isConnected) {
          maxOffset = Math.max(maxOffset, parseFloat(row.style.getPropertyValue("--history-reveal-offset")) || 0);
          lastPreview = {
            strip: row.querySelector(".history-strip").getBoundingClientRect().left,
            title: row.querySelector(".practice-title").getBoundingClientRect().left,
          };
        }
        if (row.isConnected && time - start < 3000) win.requestAnimationFrame(sample);
        else resolve();
      };
      win.requestAnimationFrame(sample);
    });
    const open = app().querySelector(".practice-row");
    assert(open.classList.contains("is-history-open"), "History did not remain open");
    assert(maxOffset > width, "History did not spring past its endpoint");
    assert(Math.abs(open.querySelector(".history-strip").getBoundingClientRect().left - lastPreview.strip) < 2, "History jumped at the end");
    assert(Math.abs(open.querySelector(".practice-title").getBoundingClientRect().left - lastPreview.title) < 2, "Title jumped at the end");
    assert(open.querySelectorAll('[data-action="history-day"]').length >= 7, "History squares are missing");
    assert(open.querySelector(".inline-stats"), "History stats are missing");
    assert(localStorage.getItem(key) === before, "History swipe changed saved data");
    const maxScroll = open.scrollWidth - open.clientWidth;
    assert(maxScroll > 10, "History is not scrollable in the test viewport");
    open.setPointerCapture = () => {};
    open.querySelector(".inline-history").dispatchEvent(pointer("pointerdown", 0));
    win.dispatchEvent(pointer("pointermove", -maxScroll / 3));
    const scrolled = open.scrollLeft;
    assert(scrolled > 0 && scrolled < maxScroll, "History did not scroll left");
    win.dispatchEvent(pointer("pointerup", -maxScroll / 3));
    open.querySelector(".inline-history").dispatchEvent(pointer("pointerdown", 0));
    win.dispatchEvent(pointer("pointermove", scrolled / 2));
    assert(open.scrollLeft < scrolled, "History did not scroll right");
    win.dispatchEvent(pointer("pointerup", scrolled / 2));
    open.scrollLeft = open.scrollWidth;
    open.querySelector(".inline-history").dispatchEvent(pointer("pointerdown", 0));
    win.dispatchEvent(pointer("pointermove", -60));
    win.dispatchEvent(pointer("pointerup", -60));
    assert(!app().querySelector(".practice-row").classList.contains("is-history-open"), "Returning to the title did not close history");
    app().querySelector(".practice-row .practice-toggle").click();
    assert(!app().querySelector('[data-form="edit"]'), "History swipe opened the editor");
  });

  await test("exposed history pulls visibly at its rightward boundary and scrolls back", async () => {
    const win = frame.contentWindow;
    click('.practice-row [data-action="history"]');
    const row = app().querySelector(".practice-row");
    const history = row.querySelector(".inline-history");
    row.scrollLeft = 0;
    row.setPointerCapture = () => {};
    const pointer = (type, x) => new win.PointerEvent(type, {
      bubbles: true, isPrimary: true, pointerId: 1, pointerType: "touch",
      clientX: x, clientY: row.getBoundingClientRect().top + row.clientHeight / 2,
    });
    const square = row.querySelector(".day-square");
    square.dispatchEvent(pointer("pointerdown", 0));
    win.dispatchEvent(pointer("pointermove", 160));
    const pull = parseFloat(row.style.getPropertyValue("--history-pull"));
    assert(pull > 45 && pull < 160, "History boundary pull is too small or lacks resistance");
    assert(Math.abs(history.getBoundingClientRect().left - row.getBoundingClientRect().left - pull) < 2, "History does not follow the pull");
    win.dispatchEvent(pointer("pointerup", 160));
    await new Promise((resolve) => setTimeout(resolve, 450));
    assert(Math.abs(history.getBoundingClientRect().left - row.getBoundingClientRect().left) < 2, "History did not spring back");
    square.dispatchEvent(pointer("pointerdown", 100));
    win.dispatchEvent(pointer("pointermove", 40));
    assert(row.scrollLeft > 0, "Leftward drag did not scroll toward the title");
    win.dispatchEvent(pointer("pointerup", 40));
    square.click();
    click('.practice-row [data-action="history"]');
  });

  await test("history reveal remains draggable while it settles", async () => {
    const win = frame.contentWindow;
    const row = app().querySelector(".practice-row");
    const bounds = row.getBoundingClientRect();
    const pointer = (type, x) => new win.PointerEvent(type, {
      bubbles: true, isPrimary: true, pointerId: 1, clientX: x, clientY: bounds.top + bounds.height / 2,
    });
    const beginReveal = () => {
      row.querySelector(".practice-toggle").dispatchEvent(pointer("pointerdown", 0));
      win.dispatchEvent(pointer("pointermove", 120));
      win.dispatchEvent(pointer("pointerup", 120));
    };

    beginReveal();
    row.dispatchEvent(pointer("pointerdown", 200));
    win.dispatchEvent(pointer("pointermove", 130));
    assert(row.isConnected, "Interrupting the animation replaced the dragged row");
    assert(Math.abs(parseFloat(row.style.getPropertyValue("--history-reveal-offset")) - 50) < 1, "The second drag was ignored");
    win.dispatchEvent(pointer("pointerup", 130));
    await new Promise((resolve) => setTimeout(resolve, 1300));
    assert(!app().querySelector(".practice-row").classList.contains("is-history-open"), "Dragging back did not close the preview");

    const current = app().querySelector(".practice-row");
    current.querySelector(".practice-toggle").dispatchEvent(pointer("pointerdown", 0));
    win.dispatchEvent(pointer("pointermove", 120));
    win.dispatchEvent(pointer("pointerup", 120));
    current.dispatchEvent(pointer("pointerdown", 200));
    win.dispatchEvent(pointer("pointermove", 170));
    win.dispatchEvent(pointer("pointercancel", 170));
    await new Promise((resolve) => setTimeout(resolve, 1300));
    assert(app().querySelector(".practice-row").classList.contains("is-history-open"), "Cancelled interruption did not resume opening");
    click('.practice-row [data-action="history"]');
  });

  await test("a follow-up right swipe continues opening history", async () => {
    const win = frame.contentWindow;
    const row = app().querySelector(".practice-row");
    const bounds = row.getBoundingClientRect();
    const pointer = (type, x) => new win.PointerEvent(type, {
      bubbles: true, isPrimary: true, pointerId: 1, clientX: x, clientY: bounds.top + bounds.height / 2,
    });
    row.querySelector(".practice-toggle").dispatchEvent(pointer("pointerdown", 0));
    win.dispatchEvent(pointer("pointermove", 40));
    win.dispatchEvent(pointer("pointerup", 40));
    row.dispatchEvent(pointer("pointerdown", 0));
    win.dispatchEvent(pointer("pointermove", 30));
    win.dispatchEvent(pointer("pointerup", 30));
    await new Promise((resolve) => setTimeout(resolve, 1300));
    assert(app().querySelector(".practice-row").classList.contains("is-history-open"), "Rightward follow-up closed history");
    click('.practice-row [data-action="history"]');
  });

  await test("cancelled and failed swipes do not change completion", async () => {
    const win = frame.contentWindow;
    const row = app().querySelector(".practice-row");
    const bounds = row.getBoundingClientRect();
    const pointer = (type, x) => new win.PointerEvent(type, {
      bubbles: true, isPrimary: true, pointerId: 1, clientX: x, clientY: bounds.top + bounds.height / 2,
    });
    const before = localStorage.getItem(key);
    row.querySelector(".practice-toggle").dispatchEvent(pointer("pointerdown", 0));
    win.dispatchEvent(pointer("pointermove", -bounds.width * 0.4));
    win.dispatchEvent(pointer("pointercancel", -bounds.width * 0.4));
    assert(!row.classList.contains("is-complete") && localStorage.getItem(key) === before, "Cancelled swipe changed completion");
    await new Promise((resolve) => setTimeout(resolve, 900));
    assert(!row.querySelector(".swipe-fill"), "Cancelled swipe did not spring back");
    const storage = win.Storage.prototype;
    const original = storage.setItem;
    try {
      storage.setItem = () => { throw new Error("Storage unavailable"); };
      row.querySelector(".practice-toggle").dispatchEvent(pointer("pointerdown", 0));
      win.dispatchEvent(pointer("pointermove", -bounds.width * 0.6));
      win.dispatchEvent(pointer("pointerup", -bounds.width * 0.6));
      row.querySelector(".practice-toggle").click();
      assert(!row.classList.contains("is-complete"), "Failed save changed completion");
      assert(localStorage.getItem(key) === before, "Failed save changed saved data");
    } finally {
      storage.setItem = original;
    }
  });

  await test("swipe handoff keeps the final background and title visible", async () => {
    const win = frame.contentWindow;
    for (const completed of [true, false]) {
      const row = app().querySelector(".practice-row");
      const bounds = row.getBoundingClientRect();
      const pointer = (type, x) => new win.PointerEvent(type, {
        bubbles: true, isPrimary: true, pointerId: 1, clientX: x, clientY: bounds.top + bounds.height / 2,
      });
      row.querySelector(".practice-toggle").dispatchEvent(pointer("pointerdown", 0));
      win.dispatchEvent(pointer("pointermove", -bounds.width * 0.6));
      win.dispatchEvent(pointer("pointerup", -bounds.width * 0.6));
      const current = app().querySelector(".practice-row");
      current.querySelector(".practice-toggle").click();
      const samples = [];
      const start = win.performance.now();
      await new Promise((resolve) => {
        const sample = (time) => {
          if (!current.querySelector(".swipe-fill")) {
            const background = new win.DOMMatrixReadOnly(win.getComputedStyle(current, "::before").transform).a;
            const title = win.getComputedStyle(current.querySelector(".practice-title")).color;
            samples.push({ background, title });
          }
          if (time - start < 1100) win.requestAnimationFrame(sample);
          else resolve();
        };
        win.requestAnimationFrame(sample);
      });
      assert(samples.length > 1, "Swipe did not finish");
      assert(samples.every(({ background }) => Math.abs(background - Number(completed)) < 0.001), "Background flickered after the liquid fill");
      const expectedTitle = completed ? "rgb(16, 17, 15)" : "rgb(232, 233, 223)";
      assert(samples.every(({ title }) => title === expectedTitle), "Title flickered after the liquid fill");
    }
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
