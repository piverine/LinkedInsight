(function () {
  let hasAutoRunTriggered = false;
  const inFlightCommentGeneration = new WeakMap();
  const AI_BTN_CLASS = "li-insight-ai-comment-btn";
  const AI_WRAPPER_CLASS = "li-insight-ai-comment-wrap";
  const AI_STYLE_ID = "li-insight-ai-comment-style";

  function cleanText(value) {
    return String(value || "").replace(/\s+/g, " ").trim();
  }

  function getText(el, selectors) {
    for (const selector of selectors) {
      const node = el.querySelector(selector);
      const text = cleanText(node && node.textContent);
      if (text) return text;
    }
    return "";
  }

  function getPostRoot(container) {
    if (!container) return null;
    return (
      container.closest(
        "[data-view-name='feed-full-update'], [data-view-name='main-feed-activity-card'], article[role='article'], article, li, section"
      ) || container
    );
  }

  function isOurAiButton(el) {
    if (!el) return false;
    if (el.classList && el.classList.contains(AI_BTN_CLASS)) return true;
    return Boolean(el.closest && el.closest(`.${AI_WRAPPER_CLASS}`));
  }

  function gatherPostContainers() {
    const selectors = [
      "div.feed-shared-update-v2",
      "div.occludable-update",
      "div[data-id^='urn:li:activity:']",
      "div[data-id*='urn:li:activity']",
      "div[data-urn*='activity']",
      "article[data-urn*='activity']",
      "article[role='article']",
      "[data-view-name='main-feed-activity-card']",
      "[data-testid='main-feed-activity-card']"
    ];

    const seen = new Set();
    const containers = [];
    const addContainer = (el) => {
      if (!el || seen.has(el)) return;
      seen.add(el);
      containers.push(el);
    };

    selectors.forEach((selector) => {
      document.querySelectorAll(selector).forEach((el) => {
        addContainer(el);
      });
    });

    document
      .querySelectorAll(
        "p[data-view-name='feed-commentary'], div[data-view-name='feed-commentary'], [data-view-name='feed-commentary'] [data-testid='expandable-text-box']"
      )
      .forEach((node) => {
        addContainer(node.closest("article, li, section, div[data-id], div[data-urn], div"));
      });

    document
      .querySelectorAll(
        "[data-view-name*='social-action-bar'], [data-view-name*='feed-action-bar'], footer button, div[role='toolbar'] button"
      )
      .forEach((node) => {
        addContainer(node.closest("article, li, section, div[data-id], div[data-urn], div"));
      });

    return containers;
  }

  function getPostText(container) {
    const text = getText(container, [
      ".update-components-text",
      ".update-components-update-v2__commentary",
      "[data-testid='expandable-text-box']",
      "p[data-view-name='feed-commentary']",
      ".feed-shared-update-v2__description",
      ".feed-shared-inline-show-more-text",
      ".attributed-text-segment-list__content",
      ".break-words"
    ]);

    if (text.length >= 20) return text;
    const fallback = cleanText(container.innerText || "");
    return fallback.length >= 20 ? fallback.slice(0, 2400) : "";
  }

  function getPostAuthor(container) {
    return (
      getText(container, [
        ".update-components-actor__title span[dir='ltr']",
        ".update-components-actor__title",
        ".update-components-actor__name span[aria-hidden='true']",
        ".update-components-actor__name",
        ".feed-shared-actor__name",
        "a.update-components-actor__meta-link span[aria-hidden='true']"
      ]) || "the author"
    );
  }

  function ensureStyles() {
    if (document.getElementById(AI_STYLE_ID)) return;
    const style = document.createElement("style");
    style.id = AI_STYLE_ID;
    style.textContent = `
      .${AI_WRAPPER_CLASS} {
        display: inline-flex;
        align-items: center;
        margin-left: 8px;
      }

      .${AI_BTN_CLASS} {
        border: 1px solid rgba(0,0,0,0.2);
        border-radius: 999px;
        background: #ffffff;
        color: #0a66c2;
        font-size: 13px;
        font-weight: 600;
        line-height: 1;
        padding: 7px 12px;
        cursor: pointer;
      }

      .${AI_BTN_CLASS}:hover {
        background: #eef5fc;
      }

      .${AI_BTN_CLASS}:disabled {
        opacity: 0.65;
        cursor: wait;
      }
    `;
    document.head.appendChild(style);
  }

  function findCommentTrigger(container) {
    const candidates = container.querySelectorAll(
      "button[aria-label*='Comment'], button[aria-label*='comment'], [role='button'][aria-label*='Comment'], [role='button'][aria-label*='comment'], .social-actions-button[aria-label*='Comment'], button[data-control-name*='comment'], [data-view-name*='comment'] button, [data-view-name*='comment'][role='button']"
    );
    const labeled =
      Array.from(candidates).find((el) => {
        if (el.offsetParent === null) return false;
        if (isOurAiButton(el)) return false;
        const label = cleanText(
          `${el.getAttribute("aria-label") || ""} ${el.getAttribute("data-view-name") || ""} ${el.textContent || ""}`
        ).toLowerCase();
        if (label.includes("view more options") || label.includes("control-menu")) return false;
        return true;
      }) || null;
    if (labeled) return labeled;

    // Fallback for obfuscated/mobile action bars where labels are not exposed.
    const actionBars = container.querySelectorAll(
      "[data-view-name*='social-action-bar'], [data-view-name*='feed-action-bar'], div[role='toolbar'], footer"
    );
    for (const bar of actionBars) {
      const buttons = Array.from(
        bar.querySelectorAll("button, [role='button'], a[role='button']")
      ).filter((el) => el.offsetParent !== null && !isOurAiButton(el));
      if (buttons.length >= 3) {
        return buttons[1] || null;
      }
    }

    return null;
  }

  function findActionContainer(container) {
    const commentBtn = findCommentTrigger(container);
    if (commentBtn) {
      return (
        commentBtn.closest("li") ||
        commentBtn.closest("div") ||
        commentBtn.parentElement ||
        commentBtn.closest(".feed-shared-social-action-bar") ||
        commentBtn.closest(".social-details-social-activity")
      );
    }

    return (
      container.querySelector("[data-view-name*='social-action-bar']") ||
      container.querySelector("[data-view-name*='feed-action-bar']") ||
      container.querySelector(".feed-shared-social-action-bar") ||
      container.querySelector(".social-details-social-activity") ||
      container.querySelector(".update-v2-social-activity") ||
      container.querySelector("div[role='toolbar']") ||
      container.querySelector("footer")
    );
  }

  function findFallbackAnchor(container) {
    return (
      container.querySelector(
        "p[data-view-name='feed-commentary'], div[data-view-name='feed-commentary'], [data-testid='expandable-text-box'], .update-components-text, .break-words"
      ) || container
    );
  }

  function escapeHtml(value) {
    return String(value || "")
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;")
      .replaceAll("'", "&#39;");
  }

  function readEditorText(editor) {
    if (!editor) return "";
    if (editor instanceof HTMLTextAreaElement || editor instanceof HTMLInputElement) {
      return cleanText(editor.value);
    }
    return cleanText(editor.textContent);
  }

  function setEditorText(editor, text) {
    const normalized = String(text || "").trim();
    if (!normalized) return;

    editor.focus();

    if (editor instanceof HTMLTextAreaElement || editor instanceof HTMLInputElement) {
      editor.value = normalized;
      editor.dispatchEvent(new Event("input", { bubbles: true }));
      editor.dispatchEvent(new Event("change", { bubbles: true }));
      return;
    }

    const isStructuredEditor =
      editor.classList.contains("ql-editor") || editor.classList.contains("ProseMirror");

    if (isStructuredEditor) {
      editor.innerHTML = `<p>${escapeHtml(normalized)}</p>`;
    } else {
      try {
        document.execCommand("selectAll", false, null);
        document.execCommand("insertText", false, normalized);
      } catch (_err) {
      }
      if (readEditorText(editor) !== cleanText(normalized)) {
        editor.textContent = normalized;
      }
    }

    if (!readEditorText(editor).includes(cleanText(normalized).slice(0, 18))) {
      editor.textContent = normalized;
    }

    editor.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText", data: normalized }));
    editor.dispatchEvent(new Event("change", { bubbles: true }));
    editor.dispatchEvent(new KeyboardEvent("keyup", { bubbles: true, key: " ", code: "Space" }));

    // LinkedIn ProseMirror may re-render asynchronously; enforce final value over two frames.
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        if (readEditorText(editor) === cleanText(normalized)) return;
        if (editor instanceof HTMLTextAreaElement || editor instanceof HTMLInputElement) {
          editor.value = normalized;
        } else if (isStructuredEditor) {
          editor.innerHTML = `<p>${escapeHtml(normalized)}</p>`;
        } else {
          editor.textContent = normalized;
        }
        editor.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText", data: normalized }));
        editor.dispatchEvent(new Event("change", { bubbles: true }));
      });
    });
  }

  function findCommentEditorNear(container) {
    return (
      container.querySelector("div.comments-comment-box__contenteditable[contenteditable='true']") ||
      container.querySelector("div.ql-editor[contenteditable='true']") ||
      container.querySelector("div[role='textbox'][contenteditable='true']") ||
      container.querySelector("div[role='textbox'][aria-label*='comment']") ||
      container.querySelector("[data-view-name*='comment'] div[role='textbox']") ||
      container.querySelector("div[contenteditable='true'][aria-multiline='true']") ||
      container.querySelector("div[contenteditable='true'][role='textbox']") ||
      container.querySelector(".comments-comment-box div[contenteditable='true']") ||
      container.querySelector("form textarea") ||
      container.querySelector("textarea[name*='comment'], textarea[aria-label*='comment'], textarea[placeholder*='comment']")
    );
  }

  function findAnyVisibleCommentEditor() {
    const selectors = [
      "div.comments-comment-box__contenteditable[contenteditable='true']",
      "div.ql-editor[contenteditable='true']",
      "div[role='textbox'][contenteditable='true']",
      "div[role='textbox'][aria-label*='comment']",
      "[data-view-name*='comment'] div[role='textbox']",
      "div[contenteditable='true'][aria-multiline='true']",
      "div[contenteditable='true'][role='textbox']",
      ".comments-comment-box div[contenteditable='true']",
      "form textarea",
      "textarea[name*='comment']",
      "textarea[aria-label*='comment']",
      "textarea[placeholder*='comment']"
    ];
    const all = document.querySelectorAll(selectors.join(", "));
    return Array.from(all).find((el) => el.offsetParent !== null) || null;
  }

  function findNearestVisibleCommentEditor(container) {
    const selectors = [
      "div.comments-comment-box__contenteditable[contenteditable='true']",
      "div.ql-editor[contenteditable='true']",
      "div[role='textbox'][contenteditable='true']",
      "div[role='textbox'][aria-label*='comment']",
      "[data-view-name*='comment'] div[role='textbox']",
      "div[contenteditable='true'][aria-multiline='true']",
      "div[contenteditable='true'][role='textbox']",
      ".comments-comment-box div[contenteditable='true']",
      "form textarea",
      "textarea[name*='comment']",
      "textarea[aria-label*='comment']",
      "textarea[placeholder*='comment']"
    ];
    const all = Array.from(document.querySelectorAll(selectors.join(", "))).filter(
      (el) => el.offsetParent !== null
    );
    if (!all.length) return null;

    const inContainer = all.find((el) => container.contains(el));
    if (inContainer) return inContainer;

    const cRect = container.getBoundingClientRect();
    const cMidY = cRect.top + cRect.height / 2;
    const cMidX = cRect.left + cRect.width / 2;

    let best = null;
    let bestScore = Number.POSITIVE_INFINITY;
    for (const editor of all) {
      const r = editor.getBoundingClientRect();
      const eMidY = r.top + r.height / 2;
      const eMidX = r.left + r.width / 2;
      const dy = Math.abs(eMidY - cMidY);
      const dx = Math.abs(eMidX - cMidX);
      const score = dy * 2 + dx;
      if (score < bestScore) {
        bestScore = score;
        best = editor;
      }
    }
    return best;
  }

  function waitForCommentEditor(container, timeoutMs = 5000) {
    const start = Date.now();
    return new Promise((resolve) => {
      const tick = () => {
        const editor =
          findCommentEditorNear(container) ||
          findNearestVisibleCommentEditor(container) ||
          findAnyVisibleCommentEditor();
        if (editor) {
          resolve(editor);
          return;
        }
        if (Date.now() - start > timeoutMs) {
          resolve(null);
          return;
        }
        setTimeout(tick, 120);
      };
      tick();
    });
  }

  function clickCommentAction(container) {
    const button = findCommentTrigger(container);
    if (!button) return false;
    button.click();
    button.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, view: window }));
    return true;
  }

  function clickCommentActionHeuristic(container) {
    const bars = container.querySelectorAll(
      "[data-view-name*='social-action-bar'], [data-view-name*='feed-action-bar'], div[role='toolbar'], footer, ul"
    );
    for (const bar of bars) {
      const actions = Array.from(
        bar.querySelectorAll("button, [role='button'], a[role='button']")
      ).filter((el) => el.offsetParent !== null && !isOurAiButton(el));
      if (actions.length >= 3) {
        const commentAction = actions[1];
        commentAction.click();
        commentAction.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, view: window }));
        return true;
      }
    }
    return false;
  }

  function clickCommentStarter(container) {
    const starter = container.querySelector(
      "[aria-label*='Add a comment'], [aria-label*='comment'][role='button'], button[aria-label*='comment'], [data-view-name*='comment']"
    );
    if (!starter || isOurAiButton(starter)) return false;
    starter.click();
    starter.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, view: window }));
    return true;
  }

  async function insertDraftIntoNativeComment(container, commentText) {
    let editor = findCommentEditorNear(container);

    if (!editor) {
      clickCommentAction(container);
      editor = await waitForCommentEditor(container);
    }

    if (!editor) {
      clickCommentActionHeuristic(container);
      editor = await waitForCommentEditor(container, 6000);
    }

    if (!editor) {
      clickCommentStarter(container);
      editor = await waitForCommentEditor(container, 6000);
    }

    if (!editor) {
      editor = findNearestVisibleCommentEditor(container) || findAnyVisibleCommentEditor();
    }

    if (!editor) {
      throw new Error("Could not find LinkedIn comment box for this post.");
    }

    setEditorText(editor, commentText);
  }

  async function generateCommentForPost(container, button) {
    const postRoot = getPostRoot(container) || container;
    if (inFlightCommentGeneration.get(postRoot)) {
      return;
    }
    inFlightCommentGeneration.set(postRoot, true);

    const originalText = button.textContent;
    button.disabled = true;
    button.textContent = "Generating...";

    try {
      const postText = getPostText(container);
      if (!postText) {
        throw new Error("Unable to read this post text.");
      }

      const author = getPostAuthor(container);
      let res;
      try {
        res = await chrome.runtime.sendMessage({
          type: "GENERATE_AI_COMMENT",
          payload: {
            postText,
            author
          }
        });
      } catch (sendErr) {
        throw new Error(sendErr?.message || "Failed to contact extension background.");
      }

      if (!res?.ok || !res.comment) {
        throw new Error(res?.error || "Failed to generate AI comment.");
      }

      await insertDraftIntoNativeComment(postRoot, res.comment);
      button.textContent = "Inserted";
      setTimeout(() => {
        button.textContent = originalText;
        button.disabled = false;
      }, 1400);
      return;
    } catch (error) {
      if (String(error?.message || "").toLowerCase().includes("context invalidated")) {
        button.textContent = "Refresh tab";
        button.title = "Extension was reloaded. Refresh LinkedIn tab and retry.";
        button.disabled = false;
        return;
      }
      button.textContent = `Error: ${error.message}`.slice(0, 30);
      button.title = error.message;
      button.disabled = false;
      console.warn("AI comment generation failed:", error);
    } finally {
      inFlightCommentGeneration.delete(postRoot);
    }
  }

  function attachAiButton(container) {
    const root = getPostRoot(container);
    if (!root || root.dataset.liAiCommentBound === "1") return;
    if (root.querySelector(`.${AI_BTN_CLASS}`)) {
      root.dataset.liAiCommentBound = "1";
      return;
    }
    if (getPostText(root).length < 30) return;

    const actionRow = findActionContainer(root);

    const wrapper = document.createElement("span");
    wrapper.className = AI_WRAPPER_CLASS;

    const button = document.createElement("button");
    button.type = "button";
    button.className = AI_BTN_CLASS;
    button.textContent = "AI Comment";
    button.addEventListener("click", () => {
      generateCommentForPost(root, button);
    });

    wrapper.appendChild(button);

    const commentBtn = findCommentTrigger(root);
    if (commentBtn?.parentElement) {
      commentBtn.parentElement.insertAdjacentElement("afterend", wrapper);
    } else if (actionRow && actionRow.tagName === "LI" && actionRow.parentElement) {
      const li = document.createElement("li");
      li.appendChild(wrapper);
      actionRow.parentElement.appendChild(li);
    } else if (actionRow) {
      actionRow.appendChild(wrapper);
    } else {
      const anchor = findFallbackAnchor(root);
      if (anchor.parentElement) {
        anchor.insertAdjacentElement("afterend", wrapper);
      } else {
        root.appendChild(wrapper);
      }
    }

    root.dataset.liAiCommentBound = "1";
  }

  function injectAiCommentButtons() {
    ensureStyles();
    const containers = gatherPostContainers();
    containers.forEach((container) => attachAiButton(container));
  }

  function observeFeedForButtons() {
    const observer = new MutationObserver(() => {
      injectAiCommentButtons();
    });

    observer.observe(document.body, {
      childList: true,
      subtree: true
    });

    injectAiCommentButtons();
  }

  async function sendPostsToBackground(posts, options = {}) {
    if (!posts || !posts.length) {
      return { ok: false, error: "No posts found on current viewport." };
    }

    return chrome.runtime.sendMessage({
      type: "PROCESS_POSTS",
      payload: {
        posts,
        force_refresh: Boolean(options.forceRefresh)
      }
    });
  }

  async function scrapeAndProcess(options = {}) {
    try {
      const posts = await window.LinkedInScraper.scrapeLinkedInPosts();
      const result = await sendPostsToBackground(posts, options);
      return result;
    } catch (error) {
      return { ok: false, error: error.message || "Unknown scrape error" };
    }
  }

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (message?.type === "START_SCRAPE") {
      scrapeAndProcess({ forceRefresh: Boolean(message?.payload?.force_refresh) }).then(sendResponse);
      return true;
    }
    return false;
  });

  async function autoRunIfEnabled() {
    if (hasAutoRunTriggered) return;
    const { auto_run_linkedin = false } = await chrome.storage.sync.get(["auto_run_linkedin"]);
    if (!auto_run_linkedin) return;

    hasAutoRunTriggered = true;
    setTimeout(() => {
      scrapeAndProcess();
    }, 1800);
  }

  if (location.hostname.includes("linkedin.com") && location.pathname.startsWith("/feed")) {
    observeFeedForButtons();
    autoRunIfEnabled();
  }
})();
