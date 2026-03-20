(function () {
  const GEMINI_API_BASE = "https://generativelanguage.googleapis.com/v1beta";
  const DEFAULT_MODEL_CANDIDATES = [
    "gemini-2.0-flash-lite",
    "gemini-2.0-flash",
    "gemini-1.5-flash-8b",
    "gemini-1.5-flash",
    "gemini-1.5-pro"
  ];

  function buildPrompt(posts, insightCount) {
    const formattedPosts = posts
      .map((p, i) => {
        const linkLine = p.link ? `\nLink: ${p.link}` : "";
        return `[${i + 1}] Author: ${p.author}${linkLine}\n${p.text}`;
      })
      .join("\n\n---\n\n");

    return `You are an assistant that extracts key professional insights from LinkedIn posts.

Here are the LinkedIn posts:

${formattedPosts}

Extract the top ${insightCount} most valuable, actionable, or interesting insights.
For each insight:
- Write a 2-3 sentence summary in your own words
- Attribute it to the original author
- If a post author is "Unknown", keep author as "Unknown" (do not guess)
- Assign a category tag (e.g. Leadership, AI, Career, Marketing, Startups)
- Use only information explicitly present in the posts
- Include a short source_quote (8-20 words) copied from the same post
- Include source_link from that same post's Link field (empty string if not available)
- If posts are too noisy or unclear, return fewer than ${insightCount} insights instead of guessing

Respond ONLY in this JSON format:
{
  "insights": [
    { "rank": 1, "author": "Name", "category": "Tag", "summary": "...", "source_quote": "...", "source_index": 1, "source_link": "https://..." }
  ]
}`;
  }

  function sanitizeJsonText(raw) {
    const text = (raw || "").trim();
    if (text.startsWith("```") && text.endsWith("```")) {
      return text.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "").trim();
    }
    return text;
  }

  function sanitizePlainText(raw) {
    const text = sanitizeJsonText(raw).replace(/^["']|["']$/g, "").trim();
    return text.replace(/^comment\s*:\s*/i, "").trim();
  }

  function finalizeCommentText(raw) {
    let text = sanitizePlainText(raw)
      .replace(/\s+/g, " ")
      .trim();
    if (!text) return "";

    // Remove stray markdown bullets if model ignores constraints.
    text = text.replace(/^[-*]\s+/, "").trim();

    // If model stops mid-thought, close the sentence gracefully.
    if (text.length >= 20 && !/[.!?]"?$/.test(text)) {
      text += ".";
    }

    return text;
  }

  function normalizeModelName(name) {
    return String(name || "").replace(/^models\//, "").trim();
  }

  function buildEndpoint(modelName, apiKey) {
    return `${GEMINI_API_BASE}/models/${normalizeModelName(modelName)}:generateContent?key=${encodeURIComponent(apiKey)}`;
  }

  async function callGenerateContent(modelName, prompt, apiKey) {
    return fetch(buildEndpoint(modelName, apiKey), {
      method: "POST",
      headers: {
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        contents: [
          {
            role: "user",
            parts: [{ text: prompt }]
          }
        ],
        generationConfig: {
          maxOutputTokens: 1000,
          temperature: 0.3
        }
      })
    });
  }

  async function listGenerateModels(apiKey) {
    const res = await fetch(`${GEMINI_API_BASE}/models?key=${encodeURIComponent(apiKey)}`);
    if (!res.ok) return [];
    const data = await res.json();
    const models = Array.isArray(data.models) ? data.models : [];
    return models
      .filter((m) => Array.isArray(m.supportedGenerationMethods) && m.supportedGenerationMethods.includes("generateContent"))
      .map((m) => normalizeModelName(m.name))
      .filter(Boolean);
  }

  async function generateInsightsWithGemini(posts, apiKey, insightCount, preferredModel) {
    if (!apiKey) {
      throw new Error("Gemini API key is missing. Add it in extension options.");
    }

    const prompt = buildPrompt(posts, insightCount || 5);
    const preferred = normalizeModelName(preferredModel);
    const orderedCandidates = [];
    const seen = new Set();
    [preferred, ...DEFAULT_MODEL_CANDIDATES].forEach((name) => {
      const normalized = normalizeModelName(name);
      if (!normalized || seen.has(normalized)) return;
      seen.add(normalized);
      orderedCandidates.push(normalized);
    });

    let lastError = null;
    for (const model of orderedCandidates) {
      let res;
      try {
        res = await callGenerateContent(model, prompt, apiKey);
      } catch (err) {
        lastError = `Gemini network error for ${model}: ${err.message}`;
        continue;
      }
      if (!res.ok) {
        const errText = await res.text();
        lastError = `Gemini request failed for ${model} (${res.status}): ${errText}`;
        // Keep trying cheaper/alternate models on common temporary or quota failures.
        if (res.status === 404 || res.status === 429 || res.status >= 500) continue;
        continue;
      }

      const data = await res.json();
      const modelText =
        data?.candidates?.[0]?.content?.parts?.map((p) => p.text || "").join("\n") || "";

      if (!modelText) {
        throw new Error(`Gemini returned no text output for model ${model}.`);
      }

      let parsed;
      try {
        parsed = JSON.parse(sanitizeJsonText(modelText));
      } catch (err) {
        throw new Error(`Failed to parse Gemini JSON: ${err.message}`);
      }

      if (!parsed || !Array.isArray(parsed.insights)) {
        throw new Error("Gemini response JSON is missing insights array.");
      }

      return parsed.insights;
    }

    const listedModels = await listGenerateModels(apiKey);
    for (const model of listedModels) {
      if (seen.has(model)) continue;
      let res;
      try {
        res = await callGenerateContent(model, prompt, apiKey);
      } catch (err) {
        continue;
      }
      if (!res.ok) continue;
      const data = await res.json();
      const modelText =
        data?.candidates?.[0]?.content?.parts?.map((p) => p.text || "").join("\n") || "";
      if (!modelText) continue;
      try {
        const parsed = JSON.parse(sanitizeJsonText(modelText));
        if (parsed && Array.isArray(parsed.insights)) {
          return parsed.insights;
        }
      } catch (_err) {
      }
    }

    throw new Error(lastError || "No Gemini model accepted generateContent for this API key.");
  }

  function buildCommentPrompt(postText, authorName) {
    const author = authorName || "the author";
    return `Write one thoughtful LinkedIn comment replying to ${author}'s post.

Post:
${postText}

Requirements:
- Sound natural and professional
- 1-2 sentences, max 45 words
- Add one concrete reaction or takeaway from the post
- Avoid hashtags, markdown, and emojis
- Do not invent facts not present in the post
- End with a complete sentence and final punctuation
- Return only the comment text`;
  }

  async function generateCommentWithGemini(postText, authorName, apiKey, preferredModel) {
    if (!apiKey) {
      throw new Error("Gemini API key is missing. Add it in extension options.");
    }
    if (!postText || String(postText).trim().length < 20) {
      throw new Error("Post text is too short to generate a useful comment.");
    }

    const prompt = buildCommentPrompt(String(postText).trim(), authorName);
    const preferred = normalizeModelName(preferredModel);
    const orderedCandidates = [];
    const seen = new Set();
    [preferred, ...DEFAULT_MODEL_CANDIDATES].forEach((name) => {
      const normalized = normalizeModelName(name);
      if (!normalized || seen.has(normalized)) return;
      seen.add(normalized);
      orderedCandidates.push(normalized);
    });

    let lastError = null;
    for (const model of orderedCandidates) {
      let res;
      try {
        res = await fetch(buildEndpoint(model, apiKey), {
          method: "POST",
          headers: {
            "Content-Type": "application/json"
          },
          body: JSON.stringify({
            contents: [
              {
                role: "user",
                parts: [{ text: prompt }]
              }
            ],
            generationConfig: {
              maxOutputTokens: 320,
              temperature: 0.35
            }
          })
        });
      } catch (err) {
        lastError = `Gemini network error for ${model}: ${err.message}`;
        continue;
      }

      if (!res.ok) {
        const errText = await res.text();
        lastError = `Gemini comment request failed for ${model} (${res.status}): ${errText}`;
        if (res.status === 404 || res.status === 429 || res.status >= 500) continue;
        continue;
      }

      const data = await res.json();
      const modelText =
        data?.candidates?.[0]?.content?.parts?.map((p) => p.text || "").join("\n") || "";
      const comment = finalizeCommentText(modelText);
      if (comment) {
        return comment;
      }
      lastError = `Gemini returned empty comment text for model ${model}.`;
    }

    const listedModels = await listGenerateModels(apiKey);
    for (const model of listedModels) {
      if (seen.has(model)) continue;
      let res;
      try {
        res = await fetch(buildEndpoint(model, apiKey), {
          method: "POST",
          headers: {
            "Content-Type": "application/json"
          },
          body: JSON.stringify({
            contents: [
              {
                role: "user",
                parts: [{ text: prompt }]
              }
            ],
            generationConfig: {
              maxOutputTokens: 320,
              temperature: 0.35
            }
          })
        });
      } catch (err) {
        continue;
      }
      if (!res.ok) continue;
      const data = await res.json();
      const modelText =
        data?.candidates?.[0]?.content?.parts?.map((p) => p.text || "").join("\n") || "";
      const comment = finalizeCommentText(modelText);
      if (comment) {
        return comment;
      }
    }

    throw new Error(lastError || "No Gemini model returned a comment.");
  }

  self.LinkedInLLM = {
    generateInsightsWithGemini,
    generateCommentWithGemini
  };
})();
