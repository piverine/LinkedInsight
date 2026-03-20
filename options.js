const form = document.getElementById("settingsForm");
const statusEl = document.getElementById("status");

const geminiKeyEl = document.getElementById("geminiKey");
const numInsightsEl = document.getElementById("numInsights");
const geminiModelEl = document.getElementById("geminiModel");
const autoRunEl = document.getElementById("autoRun");
const tgTokenEl = document.getElementById("tgToken");
const tgChatIdEl = document.getElementById("tgChatId");
const testTelegramBtn = document.getElementById("testTelegramBtn");

function setStatus(text, isError = false) {
  statusEl.textContent = text;
  statusEl.style.color = isError ? "#8f1d1d" : "#1f2b34";
}

async function loadSettings() {
  const data = await chrome.storage.sync.get([
    "gemini_api_key",
    "num_insights",
    "gemini_model",
    "auto_run_linkedin",
    "telegram_bot_token",
    "telegram_chat_id"
  ]);

  geminiKeyEl.value = data.gemini_api_key || "";
  numInsightsEl.value = data.num_insights || 5;
  geminiModelEl.value = data.gemini_model || "";
  autoRunEl.checked = Boolean(data.auto_run_linkedin);
  tgTokenEl.value = data.telegram_bot_token || "";
  tgChatIdEl.value = data.telegram_chat_id || "";
}

form.addEventListener("submit", async (event) => {
  event.preventDefault();

  const numInsights = Math.max(1, Math.min(10, Number(numInsightsEl.value) || 5));

  await chrome.storage.sync.set({
    gemini_api_key: geminiKeyEl.value.trim(),
    num_insights: numInsights,
    gemini_model: geminiModelEl.value.trim(),
    auto_run_linkedin: autoRunEl.checked,
    telegram_bot_token: tgTokenEl.value.trim(),
    telegram_chat_id: tgChatIdEl.value.trim()
  });

  setStatus("Settings saved.");
});

testTelegramBtn.addEventListener("click", async () => {
  testTelegramBtn.disabled = true;
  setStatus("Sending Telegram test message...");

  try {
    await chrome.storage.sync.set({
      telegram_bot_token: tgTokenEl.value.trim(),
      telegram_chat_id: tgChatIdEl.value.trim()
    });

    const res = await chrome.runtime.sendMessage({ type: "TEST_TELEGRAM" });
    if (!res?.ok) {
      throw new Error(res?.error || "Telegram test failed.");
    }
    setStatus("Telegram test message sent.");
  } catch (error) {
    setStatus(error.message || "Telegram test failed.", true);
  } finally {
    testTelegramBtn.disabled = false;
  }
});

loadSettings().catch((err) => {
  setStatus(`Failed to load settings: ${err.message}`, true);
});
