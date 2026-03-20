const statusEl = document.getElementById("status");
const insightsEl = document.getElementById("insights");
const sentPostsEl = document.getElementById("sentPosts");
const scanBtn = document.getElementById("scanBtn");
const copyBtn = document.getElementById("copyBtn");
const telegramBtn = document.getElementById("telegramBtn");

let latestInsights = [];
let latestSentPosts = [];

function setStatus(text, isError = false) {
  statusEl.textContent = text;
  statusEl.style.color = isError ? "#a32222" : "#1d2b2a";
}

function renderInsights(insights) {
  insightsEl.innerHTML = "";

  if (!insights.length) {
    insightsEl.innerHTML = "<p>No insights yet. Open LinkedIn feed and click Scan Feed.</p>";
    return;
  }

  insights.forEach((item, idx) => {
    const card = document.createElement("article");
    card.className = "card";

    const rank = item.rank || idx + 1;
    const author = item.author || "Unknown";
    const category = item.category || "General";
    const summary = item.summary || "";
    const sourceQuote = item.source_quote ? `<p class="summary"><em>"${item.source_quote}"</em></p>` : "";
    const sourceLink = item.source_link
      ? `<p class="summary"><a href="${escapeHtml(item.source_link)}" target="_blank">Open Source Post</a></p>`
      : "";

    card.innerHTML = `
      <div class="meta">
        <span class="rank">#${rank}</span>
        <span>${category}</span>
      </div>
      <p class="summary"><strong>${author}:</strong> ${summary}</p>
      ${sourceQuote}
      ${sourceLink}
    `;

    insightsEl.appendChild(card);
  });
}

function escapeHtml(value) {
  return String(value || "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

function renderSentPosts(posts) {
  sentPostsEl.innerHTML = "";
  if (!posts.length) {
    sentPostsEl.innerHTML = "<p>No sent posts captured yet.</p>";
    return;
  }

  posts.forEach((post, idx) => {
    const card = document.createElement("article");
    card.className = "card";
    const author = escapeHtml(post.author || "Unknown");
    const text = escapeHtml((post.text || "").slice(0, 420));
    const link = post.link ? `<a href="${escapeHtml(post.link)}" target="_blank">Open Source Post</a>` : "<span>No post link</span>";
    card.innerHTML = `
      <div class="meta">
        <span class="rank">#${idx + 1}</span>
        <span>${author}</span>
      </div>
      <p class="summary">${text}</p>
      <p class="summary">${link}</p>
    `;
    sentPostsEl.appendChild(card);
  });
}

async function loadInsights() {
  const res = await chrome.runtime.sendMessage({ type: "GET_LATEST_INSIGHTS" });
  if (!res?.ok) {
    setStatus(res?.error || "Failed to load insights", true);
    return;
  }

  latestInsights = Array.isArray(res.insights) ? res.insights : [];
  latestSentPosts = Array.isArray(res.sentPosts) ? res.sentPosts : [];
  renderInsights(latestInsights);
  renderSentPosts(latestSentPosts);
  setStatus(latestInsights.length ? `Loaded ${latestInsights.length} insight(s)` : "No insights yet");
}

async function triggerScan() {
  scanBtn.disabled = true;
  setStatus("Scanning feed and generating insights...");

  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab?.id || !tab.url?.includes("linkedin.com/feed")) {
      throw new Error("Open linkedin.com/feed in the active tab first.");
    }
    let res;
    try {
      res = await chrome.tabs.sendMessage(tab.id, {
        type: "START_SCRAPE",
        payload: { force_refresh: true }
      });
    } catch (_err) {
      const [{ result } = {}] = await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        func: async () => {
          if (!window.LinkedInScraper?.scrapeLinkedInPosts) {
            return {
              ok: false,
              error: "LinkedIn content script is not ready on this tab. Reload the feed once and retry."
            };
          }

          try {
            const posts = await window.LinkedInScraper.scrapeLinkedInPosts();
            if (!Array.isArray(posts) || !posts.length) {
              return { ok: false, error: "No posts found on current viewport." };
            }

            return chrome.runtime.sendMessage({
              type: "PROCESS_POSTS",
              payload: {
                posts,
                force_refresh: true
              }
            });
          } catch (error) {
            return { ok: false, error: error?.message || "Unknown scrape error" };
          }
        }
      });

      res = result || { ok: false, error: "LinkedIn tab is using stale extension context. Reload the feed and retry." };
    }

    if (!res?.ok) {
      throw new Error(res?.error || "Failed to scrape/generate insights.");
    }

    latestInsights = Array.isArray(res.insights) ? res.insights : [];
    latestSentPosts = Array.isArray(res.sentPosts) ? res.sentPosts : [];
    renderInsights(latestInsights);
    renderSentPosts(latestSentPosts);

    if (res.dedupedAll) {
      setStatus("No new posts found; showing latest cached insights.");
    } else {
      setStatus(`Generated ${latestInsights.length} insight(s) from ${res.processedCount || 0} post(s).`);
    }
  } catch (error) {
    setStatus(error.message || "Scan failed", true);
  } finally {
    scanBtn.disabled = false;
  }
}

async function copyAll() {
  if (!latestInsights.length) {
    setStatus("Nothing to copy yet.", true);
    return;
  }

  const text = latestInsights
    .map((item, idx) => {
      const rank = item.rank || idx + 1;
      return `${rank}. [${item.category || "General"}] ${item.author || "Unknown"}\n${item.summary || ""}`;
    })
    .join("\n\n");

  await navigator.clipboard.writeText(text);
  setStatus("Insights copied to clipboard.");
}

async function sendTelegram() {
  if (!latestInsights.length) {
    setStatus("No insights to send.", true);
    return;
  }

  telegramBtn.disabled = true;
  setStatus("Sending to Telegram...");
  try {
    const res = await chrome.runtime.sendMessage({
      type: "SEND_TELEGRAM",
      payload: { insights: latestInsights }
    });

    if (!res?.ok) {
      throw new Error(res?.error || "Telegram send failed");
    }

    const count = Number(res?.result?.sentMessages) || 1;
    setStatus(`Digest sent to Telegram (${count} message${count > 1 ? "s" : ""}).`);
  } catch (error) {
    setStatus(error.message || "Telegram send failed", true);
  } finally {
    telegramBtn.disabled = false;
  }
}

scanBtn.addEventListener("click", triggerScan);
copyBtn.addEventListener("click", copyAll);
telegramBtn.addEventListener("click", sendTelegram);

chrome.runtime.onMessage.addListener((message) => {
  if (message?.type === "INSIGHTS_UPDATED") {
    latestInsights = Array.isArray(message.payload?.insights) ? message.payload.insights : [];
    renderInsights(latestInsights);
    setStatus(`Updated: ${latestInsights.length} insight(s)`);
  }
});

loadInsights();
