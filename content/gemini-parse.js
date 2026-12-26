// Parses the text of gemini.google.com/usage into usage numbers.
// Plain script (content scripts are not modules): defines globalThis.parseGeminiUsageText.
// Gemini has no usage API; other extensions read this page the same way. If Google changes the
// page wording, this is the one place to update.
(() => {
  const HEADINGS = {
    current: [/目前用量/, /Current usage/i],
    weekly: [/每週上限/, /Weekly limit/i],
  };
  const SECTION_LENGTH = 200;
  const MONTHS = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11 };
  const DAY = 86_400_000;

  const firstIndex = (text, patterns) => {
    for (const pattern of patterns) {
      const m = pattern.exec(text);
      if (m) return m.index;
    }
    return -1;
  };

  const parsePct = (section) => {
    const m =
      section.match(/已使用\s*(\d+(?:\.\d+)?)\s*%/) ||
      section.match(/(\d+(?:\.\d+)?)\s*%\s*used/i) ||
      section.match(/used\s*(\d+(?:\.\d+)?)\s*%/i);
    return m ? Number(m[1]) : null;
  };

  const to24h = (hour, meridiem) => {
    const h = Number(hour);
    const pm = /下午|PM/i.test(meridiem);
    if (h === 12) return pm ? 12 : 0;
    return pm ? h + 12 : h;
  };

  // A wall-clock time shown on the page, in the browser's own time zone.
  const parseReset = (section, now) => {
    let month = null;
    let day = null;
    let hour;
    let minute;
    let m = section.match(/重設時間[：:]\s*(?:(\d{1,2})月(\d{1,2})日)?\s*(上午|下午)\s*(\d{1,2}):(\d{2})/);
    if (m) {
      if (m[1]) [month, day] = [Number(m[1]) - 1, Number(m[2])];
      hour = to24h(m[4], m[3]);
      minute = Number(m[5]);
    } else {
      m = section.match(/Resets?\b[^0-9A-Za-z]*(?:(?:at|on)\s+)?(?:([A-Za-z]{3,9})\.?\s+(\d{1,2}),?\s*(?:at\s+)?)?(\d{1,2}):(\d{2})\s*(AM|PM)/i);
      if (!m) return null;
      if (m[1]) {
        const key = m[1].slice(0, 3).toLowerCase();
        if (!(key in MONTHS)) return null;
        [month, day] = [MONTHS[key], Number(m[2])];
      }
      hour = to24h(m[3], m[5]);
      minute = Number(m[4]);
    }
    const today = new Date(now);
    const y = today.getFullYear();
    if (month === null) {
      // Time only: today or tomorrow, whichever is closer. A reset that has just passed stays in the
      // past (the popup then says it has reset) instead of jumping to tomorrow.
      const t = new Date(y, today.getMonth(), today.getDate(), hour, minute).getTime();
      const next = new Date(y, today.getMonth(), today.getDate() + 1, hour, minute).getTime();
      return Math.abs(t - now) <= Math.abs(next - now) ? t : next;
    }
    const t = new Date(y, month, day, hour, minute).getTime();
    return t >= now - DAY ? t : new Date(y + 1, month, day, hour, minute).getTime();
  };

  // How long ago the page says it last updated its numbers (「剛才更新」, 「7 分鐘前更新」, "Updated 5 minutes ago").
  const parseUpdatedAgo = (text) => {
    if (/剛才更新|Updated just now/i.test(text)) return 0;
    let m = text.match(/(\d+)\s*分鐘前更新/) || text.match(/Updated (\d+)\s*(?:min|minute)s?\s+ago/i);
    if (m) return Number(m[1]) * 60_000;
    m = text.match(/(\d+)\s*小時前更新/) || text.match(/Updated (\d+)\s*(?:h|hr|hour)s?\s+ago/i);
    if (m) return Number(m[1]) * 3_600_000;
    return null;
  };

  const parsePlan = (text) => {
    const m = text.match(/(?:用量限制|Usage limits)\s*\n?\s*(PRO|PLUS|ULTRA|FREE)\b/i);
    return m ? m[1][0].toUpperCase() + m[1].slice(1).toLowerCase() : null;
  };

  const parseSection = (section, now) => {
    if (section == null) return null;
    const usedPct = parsePct(section);
    return usedPct == null ? null : { usedPct, resetsAt: parseReset(section, now) };
  };

  globalThis.parseGeminiUsageText = (text, now) => {
    const ci = firstIndex(text, HEADINGS.current);
    const wi = firstIndex(text, HEADINGS.weekly);
    const slice = (start, other) =>
      start < 0 ? null : text.slice(start, other > start ? Math.min(other, start + SECTION_LENGTH) : start + SECTION_LENGTH);
    const current = parseSection(slice(ci, wi), now);
    const weekly = parseSection(slice(wi, ci), now);
    if (!current && !weekly) return null;
    return { plan: parsePlan(text), updatedAgoMs: parseUpdatedAgo(text), current, weekly };
  };
})();
