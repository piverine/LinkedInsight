importScripts("utils/llm.js", "utils/telegram.js");

const STORAGE_KEYS = {
  LATEST_INSIGHTS: "latest_insights",
  SEEN_POST_HASHES: "seen_post_hashes",
  LAST_SENT_POSTS: "last_sent_posts"
};

function hashText(input) {
  let hash = 5381;
  const value = String(input || "");
  for (let i = 0; i < value.length; i += 1) {
    hash = (hash * 33) ^ value.charCodeAt(i);
  }
  return (hash >>> 0).toString(16);
}

function postFingerprint(post) {
  return hashText(`${post.author || ""}|${post.text || ""}`);
}

async function dedupePosts(posts) {
  const { [STORAGE_KEYS.SEEN_POST_HASHES]: seenHashes = [] } = await chrome.storage.local.get([
    STORAGE_KEYS.SEEN_POST_HASHES
  ]);

  const seen = new Set(seenHashes);
  const freshPosts = [];

  for (const post of posts) {
    const key = postFingerprint(post);
    if (!seen.has(key)) {
      seen.add(key);
      freshPosts.push(post);
    }
  }

  const trimmedHashes = Array.from(seen).slice(-5000);
  await chrome.storage.local.set({ [STORAGE_KEYS.SEEN_POST_HASHES]: trimmedHashes });

  return freshPosts;
}

async function processPosts(posts) {
  const freshPosts = await dedupePosts(posts);

  if (!freshPosts.length) {
    const data = await chrome.storage.local.get([
      STORAGE_KEYS.LATEST_INSIGHTS,
      STORAGE_KEYS.LAST_SENT_POSTS
    ]);
    return {
      insights: data[STORAGE_KEYS.LATEST_INSIGHTS] || [],
      sentPosts: data[STORAGE_KEYS.LAST_SENT_POSTS] || [],
      dedupedAll: true
    };
  }

  const syncSettings = await chrome.storage.sync.get([
    "gemini_api_key",
    "num_insights",
    "gemini_model"
  ]);
  const apiKey = syncSettings.gemini_api_key || "";
  const insightCount = Math.max(1, Math.min(10, Number(syncSettings.num_insights) || 5));
  const geminiModel = (syncSettings.gemini_model || "").trim();

  const rawInsights = await self.LinkedInLLM.generateInsightsWithGemini(
    freshPosts,
    apiKey,
    insightCount,
    geminiModel
  );
  const insights = enrichInsightLinks(rawInsights, freshPosts);

  await chrome.storage.local.set({
    [STORAGE_KEYS.LATEST_INSIGHTS]: insights,
    [STORAGE_KEYS.LAST_SENT_POSTS]: freshPosts,
    latest_insights_timestamp: Date.now()
  });

  chrome.runtime.sendMessage({
    type: "INSIGHTS_UPDATED",
    payload: { insights }
  });

  return {
    insights,
    sentPosts: freshPosts,
    dedupedAll: false,
    processedCount: freshPosts.length
  };
}

async function processPostsForce(posts) {
  const normalized = Array.isArray(posts) ? posts : [];
  if (!normalized.length) {
    return {
      insights: [],
      sentPosts: [],
      dedupedAll: true
    };
  }

  const syncSettings = await chrome.storage.sync.get([
    "gemini_api_key",
    "num_insights",
    "gemini_model"
  ]);
  const apiKey = syncSettings.gemini_api_key || "";
  const insightCount = Math.max(1, Math.min(10, Number(syncSettings.num_insights) || 5));
  const geminiModel = (syncSettings.gemini_model || "").trim();

  const rawInsights = await self.LinkedInLLM.generateInsightsWithGemini(
    normalized,
    apiKey,
    insightCount,
    geminiModel
  );
  const insights = enrichInsightLinks(rawInsights, normalized);

  await chrome.storage.local.set({
    [STORAGE_KEYS.LATEST_INSIGHTS]: insights,
    [STORAGE_KEYS.LAST_SENT_POSTS]: normalized,
    latest_insights_timestamp: Date.now()
  });

  chrome.runtime.sendMessage({
    type: "INSIGHTS_UPDATED",
    payload: { insights }
  });

  return {
    insights,
    sentPosts: normalized,
    dedupedAll: false,
    processedCount: normalized.length
  };
}

function overlapScore(a, b) {
  const left = String(a || "").toLowerCase();
  const right = String(b || "").toLowerCase();
  if (!left || !right) return 0;
  let score = 0;
  const tokens = left.split(/\W+/).filter((t) => t.length > 4);
  tokens.slice(0, 20).forEach((t) => {
    if (right.includes(t)) score += 1;
  });
  return score;
}

function enrichInsightLinks(insights, posts) {
  const list = Array.isArray(insights) ? insights : [];
  const sourcePosts = Array.isArray(posts) ? posts : [];

  return list.map((insight) => {
    if (!insight || typeof insight !== "object") return insight;
    const sourceIndex = Number(insight.source_index);
    if (Number.isInteger(sourceIndex) && sourceIndex >= 1 && sourceIndex <= sourcePosts.length) {
      const fromIndex = sourcePosts[sourceIndex - 1]?.link || "";
      return { ...insight, source_link: fromIndex };
    }
    if (insight.source_link) return insight;

    const author = String(insight.author || "").trim().toLowerCase();
    const quote = String(insight.source_quote || "").trim();
    const summary = String(insight.summary || "").trim();

    let bestPost = null;
    let best = -1;
    sourcePosts.forEach((post) => {
      if (!post || !post.link) return;
      let score = 0;
      const postAuthor = String(post.author || "").trim().toLowerCase();
      if (author && author !== "unknown" && postAuthor && postAuthor === author) score += 4;
      score += overlapScore(quote, post.text || "");
      score += overlapScore(summary, post.text || "");
      if (score > best) {
        best = score;
        bestPost = post;
      }
    });

    if (bestPost?.link && best > 6) {
      return { ...insight, source_link: bestPost.link };
    }
    return { ...insight, source_link: "" };
  });
}

chrome.runtime.onInstalled.addListener(async () => {
  const defaults = {
    num_insights: 5,
    gemini_model: "",
    auto_run_linkedin: false,
    telegram_bot_token: "",
    telegram_chat_id: ""
  };

  const existing = await chrome.storage.sync.get(Object.keys(defaults));
  const next = {};
  for (const key of Object.keys(defaults)) {
    if (typeof existing[key] === "undefined") {
      next[key] = defaults[key];
    }
  }

  if (Object.keys(next).length) {
    await chrome.storage.sync.set(next);
  }
});

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  (async () => {
    if (!message?.type) {
      sendResponse({ ok: false, error: "Invalid message format." });
      return;
    }

    if (message.type === "PROCESS_POSTS") {
      const posts = Array.isArray(message.payload?.posts) ? message.payload.posts : [];
      const forceRefresh = Boolean(message.payload?.force_refresh);
      const result = forceRefresh ? await processPostsForce(posts) : await processPosts(posts);
      sendResponse({ ok: true, ...result });
      return;
    }

    if (message.type === "GET_LATEST_INSIGHTS") {
      const data = await chrome.storage.local.get([
        STORAGE_KEYS.LATEST_INSIGHTS,
        STORAGE_KEYS.LAST_SENT_POSTS,
        "latest_insights_timestamp"
      ]);
      sendResponse({
        ok: true,
        insights: data[STORAGE_KEYS.LATEST_INSIGHTS] || [],
        sentPosts: data[STORAGE_KEYS.LAST_SENT_POSTS] || [],
        timestamp: data.latest_insights_timestamp || null
      });
      return;
    }

    if (message.type === "SEND_TELEGRAM") {
      const { insights = [] } = message.payload || {};
      const { telegram_bot_token: botToken, telegram_chat_id: chatId } = await chrome.storage.sync.get([
        "telegram_bot_token",
        "telegram_chat_id"
      ]);

      const res = await self.LinkedInTelegram.sendInsightsToTelegram(insights, botToken, chatId);
      sendResponse({ ok: true, result: res });
      return;
    }

    if (message.type === "GENERATE_AI_COMMENT") {
      const postText = String(message.payload?.postText || "");
      const author = String(message.payload?.author || "");
      const syncSettings = await chrome.storage.sync.get(["gemini_api_key", "gemini_model"]);
      const apiKey = syncSettings.gemini_api_key || "";
      const geminiModel = (syncSettings.gemini_model || "").trim();

      const comment = await self.LinkedInLLM.generateCommentWithGemini(
        postText,
        author,
        apiKey,
        geminiModel
      );
      sendResponse({ ok: true, comment });
      return;
    }

    if (message.type === "TEST_TELEGRAM") {
      const { telegram_bot_token: botToken, telegram_chat_id: chatId } = await chrome.storage.sync.get([
        "telegram_bot_token",
        "telegram_chat_id"
      ]);
      const res = await self.LinkedInTelegram.sendTestTelegramMessage(botToken, chatId);
      sendResponse({ ok: true, result: res });
      return;
    }

    sendResponse({ ok: false, error: `Unsupported message type: ${message.type}` });
  })().catch((error) => {
    sendResponse({ ok: false, error: error.message || "Unknown background error" });
  });

  return true;
});
