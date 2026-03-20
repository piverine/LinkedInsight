(function () {
  const TELEGRAM_MAX_MESSAGE_LENGTH = 4000;

  function formatDigest(insights) {
    return insights
      .map((item, idx) => {
        const rank = item.rank || idx + 1;
        const author = item.author || "Unknown";
        const category = item.category || "General";
        const summary = item.summary || "";
        const sourceLink = item.source_link ? `\nPost: ${item.source_link}` : "";
        return `${rank}. [${category}] ${author}\n${summary}${sourceLink}`;
      })
      .join("\n\n");
  }

  function splitMessage(text, maxLen = TELEGRAM_MAX_MESSAGE_LENGTH) {
    const value = String(text || "").trim();
    if (!value) return [];
    if (value.length <= maxLen) return [value];

    const chunks = [];
    const paragraphs = value.split("\n\n");
    let current = "";

    for (const paragraph of paragraphs) {
      const candidate = current ? `${current}\n\n${paragraph}` : paragraph;
      if (candidate.length <= maxLen) {
        current = candidate;
        continue;
      }

      if (current) {
        chunks.push(current);
        current = "";
      }

      if (paragraph.length <= maxLen) {
        current = paragraph;
        continue;
      }

      for (let i = 0; i < paragraph.length; i += maxLen) {
        chunks.push(paragraph.slice(i, i + maxLen));
      }
    }

    if (current) {
      chunks.push(current);
    }

    return chunks;
  }

  async function sendTelegramMessage(botToken, chatId, text) {
    const endpoint = `https://api.telegram.org/bot${botToken}/sendMessage`;
    const res = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        chat_id: chatId,
        text,
        disable_web_page_preview: true
      })
    });

    if (!res.ok) {
      const errText = await res.text();
      throw new Error(`Telegram send failed (${res.status}): ${errText}`);
    }

    return res.json();
  }

  async function sendInsightsToTelegram(insights, botToken, chatId) {
    if (!botToken || !chatId) {
      throw new Error("Telegram bot token or chat ID is missing.");
    }
    if (!Array.isArray(insights) || !insights.length) {
      throw new Error("No insights available to send.");
    }

    const text = `LinkedInSight Digest\n\n${formatDigest(insights)}`;
    const chunks = splitMessage(text);
    const responses = [];
    for (const chunk of chunks) {
      responses.push(await sendTelegramMessage(botToken, chatId, chunk));
    }

    return {
      sentMessages: responses.length,
      responses
    };
  }

  async function sendTestTelegramMessage(botToken, chatId) {
    if (!botToken || !chatId) {
      throw new Error("Telegram bot token or chat ID is missing.");
    }

    const now = new Date().toISOString();
    return sendTelegramMessage(
      botToken,
      chatId,
      `LinkedInSight test message.\nConnection OK.\nTime: ${now}`
    );
  }

  self.LinkedInTelegram = {
    sendInsightsToTelegram,
    sendTestTelegramMessage
  };
})();
