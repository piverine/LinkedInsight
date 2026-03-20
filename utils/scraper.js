(function () {
  function cleanText(value) {
    return String(value || "").replace(/\s+/g, " ").trim();
  }

  function cleanLines(raw) {
    return String(raw || "")
      .split("\n")
      .map((line) => cleanText(line))
      .filter(Boolean);
  }

  function isNoiseLine(line) {
    const value = cleanText(line).toLowerCase();
    if (!value) return true;

    const exact = new Set([
      "like",
      "comment",
      "repost",
      "send",
      "follow",
      "more",
      "see more",
      "view profile",
      "promoted",
      "sponsored"
    ]);
    if (exact.has(value)) return true;

    if (/^\d+[kmb]?\+?\s+(likes?|comments?|reposts?)$/i.test(value)) return true;
    if (/\b(likes|liked)\s+this\b/i.test(value)) return true;
    if (/\bfinds\s+this\s+insightful\b/i.test(value)) return true;
    if (/^ai comment$/i.test(value)) return true;
    if (/^(reacted|commented|reposted)\s+to\s+this/i.test(value)) return true;
    if (/\band\s+\d+\s+others\b/i.test(value)) return true;

    return false;
  }

  function isLikelyAd(card) {
    if (!card) return false;

    if (
      card.querySelector(
        "[data-view-name*='sponsored'], [data-view-name*='promoted'], [aria-label*='Sponsored'], [aria-label*='Promoted']"
      )
    ) {
      return true;
    }

    const lines = cleanLines(card.innerText || "").slice(0, 80);
    const topText = lines.join(" ").toLowerCase();

    if (lines.some((line) => /^(promoted|sponsored)$/i.test(line))) return true;
    if (/(\bpromoted\b|\bsponsored\b|paid partnership|ad choices|sponsored by)/i.test(topText)) return true;
    if (card.querySelector("a[href*='/ad/'], a[href*='linkedin.com/ad-library']")) return true;
    if (card.querySelector("[data-view-name*='follow-advertiser'], [data-view-name*='ad-']")) return true;

    return false;
  }

  function isLikelyActivityHeaderLine(text) {
    const value = cleanText(text).toLowerCase();
    if (!value) return true;
    if (/(reacted|commented|reposted)\s+this/i.test(value)) return true;
    if (/(reacted|commented|reposted)\s+to\s+this/i.test(value)) return true;
    if (/\b(likes|liked)\s+this\b/i.test(value)) return true;
    if (/\bcommented\s+on\s+this\b/i.test(value)) return true;
    if (/\band\s+\d+\s+other(s)?\b/i.test(value)) return true;
    if (/\bconnection(s)?\b.*\bfollow(s|ing)?\b/i.test(value)) return true;
    if (/\bfollow(s|ing)?\b/.test(value) && /\band\b/.test(value)) return true;
    if (/\bpromoted\b|\bsponsored\b/.test(value)) return true;
    return false;
  }

  function normalizeAuthorName(text) {
    let firstLine = cleanText(String(text || "").split("\n")[0] || "")
      .replace(/([a-z])([A-Z])/g, "$1 $2")
      .replace(/\s*•\s*.*/, "")
      .replace(/\s+(1st|2nd|3rd)\b.*$/i, "")
      .replace(/\bverified profile\b/gi, "")
      .replace(/\bverified\b/gi, "")
      .replace(/\bopen to work\b/gi, "")
      .replace(/\bfollowing\b/gi, "")
      .replace(/\bpremium profile\b/gi, "")
      .replace(/\bpremium\b/gi, "")
      .replace(/\bprofile\b/gi, "")
      .replace(/\byou\b/gi, "")
      .replace(/\b(and\s+\d+\s+others?)\b/gi, "")
      .replace(/\s{2,}/g, " ")
      .trim();

    // Collapse accidental concatenation e.g. "Name Name" or "FollowingNameName".
    const doubled = firstLine.match(/^(.{3,80})\s+\1$/i);
    if (doubled) {
      firstLine = doubled[1].trim();
    }

    if (!firstLine) return "";
    if (firstLine.length > 120) return "";
    if (isNoiseLine(firstLine)) return "";
    if (isLikelyActivityHeaderLine(firstLine)) return "";
    if (/\b(reposted|reacted|commented|likes|liked)\b/i.test(firstLine)) return "";
    if (/\band\s+\d+\s+others\b/i.test(firstLine)) return "";
    return firstLine;
  }

  function isCommentThreadNode(el) {
    if (!el) return false;
    return Boolean(
      el.closest(
        "[data-view-name='comment-commentary'], [data-view-name='comment-componentary'], [data-view-name*='comment-actor'], [data-view-name='comment-control-menu'], .comments-comment-item"
      )
    );
  }

  function isActivitySocialProofNode(el) {
    if (!el) return false;
    const selfView = String(el.getAttribute?.("data-view-name") || "").toLowerCase();
    if (selfView.includes("comment-componentary") || selfView.includes("comment-commentary")) return true;

    const proofText = el.closest?.(
      "[data-view-name='comment-componentary'], [data-view-name='comment-commentary'], [data-view-name*='social-proof']"
    );
    if (proofText) return true;

    const rowText = cleanText((el.parentElement && el.parentElement.innerText) || "");
    if (/\b(likes|liked)\s+this\b/i.test(rowText)) return true;
    if (/\bcommented\s+on\s+this\b/i.test(rowText)) return true;
    if (/\breposted\s+this\b/i.test(rowText)) return true;
    return false;
  }

  function addUniqueEl(list, seen, el) {
    if (!el || seen.has(el)) return;
    seen.add(el);
    list.push(el);
  }

  function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  async function expandVisiblePostText() {
    for (let round = 0; round < 3; round += 1) {
      const controls = document.querySelectorAll(
        "[data-view-name='feed-commentary'] [data-testid='expandable-text-button'], [data-testid='expandable-text-button'], [data-view-name='feed-commentary'] button, [data-view-name='feed-commentary'] [role='button'], [data-view-name='feed-commentary'] a[role='button'], [data-view-name='feed-commentary'] span[role='button'], button[aria-label*='See more'], button[aria-label*='see more'], [role='button'][aria-label*='See more'], [role='button'][aria-label*='see more']"
      );
      let clicked = 0;
      controls.forEach((el) => {
        if (clicked >= 40) return;
        if (!el || el.offsetParent === null) return;
        if (isCommentThreadNode(el)) return;
        const text = cleanText(el.innerText || el.textContent || "").toLowerCase();
        const aria = cleanText(el.getAttribute("aria-label") || "").toLowerCase();
        const combined = `${text} ${aria}`;
        if (!/(see more|more|… more|\.{3}\s*more)/i.test(combined)) return;
        if (/comments?/.test(combined)) return;
        const target = el.closest("button, [role='button'], a[role='button']") || el;
        target.click();
        target.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, view: window }));
        // Some variants place pointer-events on inner span; click it too.
        const inner = target.querySelector("span, strong");
        if (inner) {
          inner.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, view: window }));
        }
        clicked += 1;
      });

      if (!clicked) break;
      await sleep(240);
    }
  }

  function findCardRoot(seed) {
    if (!seed) return null;

    let node = seed;
    while (node && node !== document.body) {
      if (
        node.matches?.("[data-view-name='comment-commentary'], [data-view-name='comment-componentary']") ||
        String(node.getAttribute?.("data-view-name") || "").includes("comment-")
      ) {
        node = node.parentElement;
        continue;
      }
      const textLen = cleanText(node.innerText || "").length;
      const commentaryCount = node.querySelectorAll(
        "p[data-view-name='feed-commentary'], div[data-view-name='feed-commentary'], [data-view-name='feed-commentary'] [data-testid='expandable-text-box']"
      ).length;
      const headerCount = node.querySelectorAll(
        "[data-view-name='feed-header-text'], [data-view-name='feed-header-actor-lockup'] a[href*='/in/'], [data-view-name='feed-header-actor-lockup'] a[href*='/company/']"
      ).length;

      if (
        commentaryCount >= 1 &&
        commentaryCount <= 10 &&
        headerCount >= 0 &&
        textLen >= 80 &&
        textLen <= 30000
      ) {
        return node;
      }

      node = node.parentElement;
    }

    return seed.closest("article, li, section, div") || null;
  }

  function gatherPostCards() {
    const cards = [];
    const seen = new Set();

    const directSelectors = [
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

    directSelectors.forEach((selector) => {
      document.querySelectorAll(selector).forEach((el) => addUniqueEl(cards, seen, el));
    });

    document
      .querySelectorAll(
        "p[data-view-name='feed-commentary'], div[data-view-name='feed-commentary'], [data-view-name='feed-commentary'] [data-testid='expandable-text-box'], [data-view-name='feed-header-text']"
      )
      .forEach((seed) => {
        if (seed.tagName === "A" && seed.getAttribute("data-view-name") === "feed-commentary") return;
        if (isCommentThreadNode(seed)) return;
        addUniqueEl(cards, seen, findCardRoot(seed));
      });

    return cards;
  }

  function extractPostText(card) {
    const blocks = Array.from(
      card.querySelectorAll(
        "p[data-view-name='feed-commentary'], div[data-view-name='feed-commentary'], [data-view-name='feed-commentary'] [data-testid='expandable-text-box'], .update-components-text, .break-words"
      )
    ).filter((el) => el.tagName !== "A" && !isCommentThreadNode(el));

    const lines = [];
    const seen = new Set();

    blocks.forEach((block) => {
      cleanLines(block.innerText || block.textContent || "").forEach((line) => {
        const normalized = cleanText(line)
          .replace(/\.\.\.\s*more$/i, "")
          .replace(/…\s*more$/i, "")
          .replace(/\bai comment\b/gi, "")
          .trim();
        if (!normalized || seen.has(normalized)) return;
        seen.add(normalized);
        lines.push(normalized);
      });
    });

    const filtered = lines.filter((line) => !isNoiseLine(line));
    const text = cleanText(filtered.join(" "));
    if (text.length >= 40) return text.slice(0, 2800);

    const fallback = cleanText(card.innerText || "");
    if (fallback.length < 40) return "";

    const fallbackLines = cleanLines(fallback).filter((line) => !isNoiseLine(line));
    return cleanText(fallbackLines.join(" ")).slice(0, 2800);
  }

  function extractAuthor(card) {
    const candidates = [];

    const addCandidate = (node, baseScore) => {
      if (!node) return;
      const firstLine = normalizeAuthorName(node.textContent || "");
      if (!firstLine) return;

      let score = baseScore;
      const href = (node.getAttribute("href") || "").toLowerCase();
      const view = (node.getAttribute("data-view-name") || "").toLowerCase();
      const nodeTag = String(node.tagName || "").toLowerCase();
      const nodeClass = (node.className || "").toLowerCase();
      if (isCommentThreadNode(node) || isActivitySocialProofNode(node)) return;

      if (view.includes("feed-header-text")) score += 6;
      if (view.includes("feed-header-actor")) score += 4;
      if (view.includes("feed-actor")) score += 3;
      if (href.includes("/in/") || href.includes("/company/")) score += 3;
      if (nodeTag === "h2" || node.closest("h2")) score += 2;
      if (nodeTag === "h3" || node.closest("h3")) score += 1;
      if (nodeClass.includes("actor") || nodeClass.includes("header")) score += 2;
      if (/^[a-z .,'-]{2,}$/i.test(firstLine)) score += 2;
      if (/\d/.test(firstLine)) score -= 2;
      if (/\bfollowers?\b|\bconnections?\b/.test(firstLine.toLowerCase())) score -= 2;
      if (/open to work/i.test(firstLine)) score -= 1;
      if (/\b(likes|liked|commented|reposted)\b/i.test(firstLine.toLowerCase())) score -= 6;
      if (/\bon this\b/i.test(firstLine.toLowerCase())) score -= 5;
      if (firstLine.toLowerCase().startsWith("feed post")) score -= 5;
      if (/\bpremium\b|\bprofile\b|\bfollowing\b/i.test(firstLine.toLowerCase())) score -= 3;

      candidates.push({ name: firstLine, score });
    };

    card
      .querySelectorAll(
        "h2 span[aria-hidden='true'], h2 a span[aria-hidden='true'], h2, h3 span[aria-hidden='true'], h3 a span[aria-hidden='true']"
      )
      .forEach((node) => addCandidate(node, 20));
    card
      .querySelectorAll(
        "[data-view-name='feed-header-text'], [data-view-name='feed-header-actor-lockup'] a[href*='/in/'], [data-view-name='feed-header-actor-lockup'] a[href*='/company/']"
      )
      .forEach((node) => addCandidate(node, 14));
    card
      .querySelectorAll(
        ".update-components-actor__title span[dir='ltr'], .update-components-actor__title, .update-components-actor__name, .feed-shared-actor__name"
      )
      .forEach((node) => addCandidate(node, 10));
    card
      .querySelectorAll(
        "a[data-view-name='feed-header-text'], [data-view-name='feed-header-text'] a[href*='/in/'], [data-view-name='feed-header-text'] a[href*='/company/']"
      )
      .forEach((node) => addCandidate(node, 7));

    if (!candidates.length) return "Unknown";
    candidates.sort((a, b) => b.score - a.score);
    const best = candidates[0];
    if (!best || best.score < 8) return "Unknown";
    return best.name || "Unknown";
  }

  function extractPostLink(card) {
    const candidates = card.querySelectorAll(
      "a[href*='/feed/update/urn:li:activity:'], a[href*='/feed/update/'], a[href*='/posts/'], a[href*='/activity-'], a[href*='urn:li:activity:']"
    );
    for (const node of candidates) {
      const href = String(node.href || "");
      if (!href) continue;
      if (href.includes("/miniProfile/")) continue;
      if (/comment|like|reactions?/i.test(href)) continue;
      const match = href.match(/urn:li:activity:(\d+)/);
      if (match?.[1]) {
        return `https://www.linkedin.com/feed/update/urn:li:activity:${match[1]}/`;
      }
      return href;
    }

    const findActivityId = (value) => {
      const text = String(value || "");
      let match = text.match(/urn:li:activity:(\d+)/);
      if (match?.[1]) return match[1];
      match = text.match(/activity[-:/](\d{8,})/i);
      return match?.[1] || "";
    };

    let activityId = findActivityId(card.getAttribute("data-urn") || card.getAttribute("data-id"));
    if (!activityId) activityId = findActivityId(card.parentElement?.getAttribute("data-urn") || card.parentElement?.getAttribute("data-id"));
    if (!activityId) activityId = findActivityId(card.closest("[data-urn], [data-id]")?.getAttribute("data-urn") || card.closest("[data-urn], [data-id]")?.getAttribute("data-id"));
    if (!activityId) {
      const idNodes = card.querySelectorAll("[data-urn], [data-id]");
      for (const el of idNodes) {
        activityId = findActivityId(el.getAttribute("data-urn") || el.getAttribute("data-id"));
        if (activityId) break;
      }
    }
    if (activityId) {
      return `https://www.linkedin.com/feed/update/urn:li:activity:${activityId}/`;
    }
    return "";
  }

  async function scrapeLinkedInPosts() {
    await expandVisiblePostText();
    await sleep(260);

    const cards = gatherPostCards();
    const posts = [];
    const seenFingerprints = new Set();

    cards.forEach((card) => {
      if (!card) return;
      if (card.querySelector("[data-view-name='comment-commentary'], [data-view-name='comment-componentary']")) return;
      if (isLikelyAd(card)) return;

      const text = extractPostText(card);
      if (!text || text.length < 40) return;
      if (isLikelyActivityHeaderLine(text.slice(0, 180))) return;

      const author = extractAuthor(card);
      const link = extractPostLink(card);
      const stableKey = link ? `${link}|${text.slice(0, 160)}` : text.slice(0, 220);
      const fp = stableKey.toLowerCase();
      if (seenFingerprints.has(fp)) return;
      seenFingerprints.add(fp);

      posts.push({
        author,
        text,
        likes: "0",
        comments: "0",
        link,
        scrapedAt: Date.now()
      });
    });

    return posts;
  }

  window.LinkedInScraper = {
    scrapeLinkedInPosts
  };
})();
