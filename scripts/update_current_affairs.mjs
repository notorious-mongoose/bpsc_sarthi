// Zero-dependency Bihar Current Affairs RSS Auto-Updater (Node 18+)
// Fixes HTML entity decoding (no raw <a href> tags) and merges duplicate stories across outlets.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const OUT_FILE = path.resolve('data/current_affairs.json');

const FEEDS = [
  {
    category: 'bihar',
    url: 'https://news.google.com/rss/search?q=Bihar+government+OR+Patna+OR+BPSC+OR+Nitish+Kumar+scheme&hl=en-IN&gl=IN&ceid=IN:en',
  },
  {
    category: 'schemes',
    url: 'https://news.google.com/rss/search?q=Bihar+yojana+OR+Bihar+scheme+OR+Bihar+budget+OR+Bihar+cabinet&hl=en-IN&gl=IN&ceid=IN:en',
  },
  {
    category: 'national',
    url: 'https://news.google.com/rss/search?q=PIB+India+OR+Union+Cabinet+India+OR+Supreme+Court+India+OR+RBI&hl=en-IN&gl=IN&ceid=IN:en',
  },
];

const STOPWORDS = new Set([
  'the','a','an','in','on','at','to','for','of','and','or','by','from','with','as','is','are','was','were',
  'be','been','being','that','this','these','those','it','its','into','over','under','after','before',
  'about','more','most','other','several','various','new','says','said','will','has','have','had',
  'worth','crore','lakh','rs','inr','india','indian','news','today','live','updates','report'
]);

function decodeEntities(str = '') {
  return str
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_, code) => String.fromCharCode(Number(code)));
}

function stripHtmlAndUrls(str = '') {
  // Decode entities FIRST so &lt;a href=...&gt; becomes <a href=...> and gets stripped cleanly
  let s = decodeEntities(decodeEntities(str));
  s = s.replace(/<a\b[^>]*>([\s\S]*?)<\/a>/gi, '$1');
  s = s.replace(/<[^>]+>/g, ' ');
  s = s.replace(/https?:\/\/\S+/gi, ' ');
  s = s.replace(/\s+/g, ' ').trim();
  return s;
}

function cleanHeadline(rawTitle = '') {
  let t = stripHtmlAndUrls(rawTitle);
  // Strip trailing outlet names like " - The Economic Times" or " | Akashvani News"
  t = t.replace(/\s+[\-|–—]\s+[^\-|–—]{2,50}$/, '').trim();
  return t;
}

function extractTokens(title = '') {
  // Strip possessives ('s), normalize currency & spaced/comma numbers ("34 470" -> "34470")
  let norm = title.toLowerCase().replace(/['’]s\b/g, '').replace(/₹/g, ' ');
  norm = norm.replace(/(\d)[,\s]+(?=\d{2,3}\b)/g, '$1');
  const words = norm.match(/[a-z0-9]+/g) || [];
  const keywords = new Set();
  const numbers = new Set();
  for (const w of words) {
    if (/^\d{3,}$/.test(w)) numbers.add(w);
    if (w.length >= 3 && !STOPWORDS.has(w) && w !== 'bihar' && w !== 'state' && w !== 'patna') {
      // Lightweight 5-char stem so "invest"/"investment", "plans"/"plan", "launches"/"launch" match
      keywords.add(w.length > 5 ? w.slice(0, 5) : w);
    }
  }
  return { keywords, numbers };
}

function isSameStory(a, b) {
  // Compare stories within 2 days of each other
  const ta = new Date((a.date || '') + 'T00:00:00Z').getTime();
  const tb = new Date((b.date || '') + 'T00:00:00Z').getTime();
  if (!isNaN(ta) && !isNaN(tb) && Math.abs(ta - tb) > 2 * 86400000) return false;

  const tA = extractTokens(a.title?.en || '');
  const tB = extractTokens(b.title?.en || '');
  if (!tA.keywords.size || !tB.keywords.size) return false;

  let sharedKw = 0;
  for (const k of tA.keywords) if (tB.keywords.has(k)) sharedKw++;
  const minSize = Math.min(tA.keywords.size, tB.keywords.size);
  const overlap = sharedKw / minSize;

  let sharedNum = false;
  for (const n of tA.numbers) if (tB.numbers.has(n)) { sharedNum = true; break; }

  // Same event if >=3 distinctive stemmed keywords match (e.g. anil+agarw+inves+ipl+team)
  // OR >=35% overlap with >=2 shared keywords + shared number
  if (sharedKw >= 3) return true;
  if (overlap >= 0.4 && sharedKw >= 2) return true;
  if (sharedNum && sharedKw >= 2) return true;
  return false;
}

function buildCleanSummary(rawDesc, cleanTitle, source) {
  let desc = stripHtmlAndUrls(rawDesc);
  // Google News RSS <description> usually just repeats the headline + source name
  const normTitle = cleanTitle.toLowerCase().replace(/[^a-z0-9]+/g, '');
  const normDesc = desc.toLowerCase().replace(/[^a-z0-9]+/g, '');
  if (!desc || desc.length < 40 || normDesc.startsWith(normTitle.slice(0, 35))) {
    return source
      ? `Reported by ${source}. Tap "Read original source" below for full coverage.`
      : `Tap "Read original source" below for full coverage.`;
  }
  if (desc.length > 260) desc = desc.slice(0, 257).trimEnd() + '…';
  return desc;
}

function parseRssItems(xml, category) {
  const items = [];
  const matches = xml.matchAll(/<item>([\s\S]*?)<\/item>/gi);
  for (const m of matches) {
    const block = m[1];
    const rawTitle = (block.match(/<title>([\s\S]*?)<\/title>/i) || [])[1] || '';
    const link = stripHtmlAndUrls((block.match(/<link>([\s\S]*?)<\/link>/i) || [])[1] || '');
    const pubDateRaw = stripHtmlAndUrls((block.match(/<pubDate>([\s\S]*?)<\/pubDate>/i) || [])[1] || '');
    const rawDesc = (block.match(/<description>([\s\S]*?)<\/description>/i) || [])[1] || '';
    const source = stripHtmlAndUrls((block.match(/<source[^>]*>([\s\S]*?)<\/source>/i) || [])[1] || '');

    const title = cleanHeadline(rawTitle);
    if (!title || title.length < 15) continue;

    const d = pubDateRaw ? new Date(pubDateRaw) : new Date();
    const isoDate = isNaN(d.getTime()) ? new Date().toISOString().slice(0, 10) : d.toISOString().slice(0, 10);
    const id = 'ca_' + crypto.createHash('md5').update(title.toLowerCase()).digest('hex').slice(0, 10);
    const summary = buildCleanSummary(rawDesc, title, source);

    items.push({
      id,
      category,
      date: isoDate,
      url: link || undefined,
      source: source || undefined,
      title: { en: title, hi: title },
      summary: { en: summary, hi: summary },
      points: {
        en: [
          source ? `Source: ${source}` : 'Verified RSS Update',
          `Date: ${isoDate}`,
          `Category: ${category.toUpperCase()}`,
        ],
        hi: [
          source ? `स्रोत: ${source}` : 'सत्यापित समाचार अपडेट',
          `दिनांक: ${isoDate}`,
          `श्रेणी: ${category.toUpperCase()}`,
        ],
      },
    });
  }
  return items.slice(0, 15);
}

function sanitizeExistingItem(item) {
  if (!item || !item.title) return null;
  const titleEn = cleanHeadline(item.title.en || '');
  const titleHi = cleanHeadline(item.title.hi || titleEn);
  if (!titleEn) return null;
  const srcMatch = ((item.points?.en || []).find(p => p.startsWith('Source:')) || '').replace(/^Source:\s*/, '').trim();
  const source = item.source || srcMatch;
  let sumEn = stripHtmlAndUrls(item.summary?.en || '');
  let sumHi = stripHtmlAndUrls(item.summary?.hi || '');
  if (!sumEn || sumEn.length < 40 || /news\.google\.com|href=/i.test(item.summary?.en || '')) {
    sumEn = buildCleanSummary('', titleEn, source);
    sumHi = sumEn;
  }
  return {
    ...item,
    source: source || undefined,
    title: { en: titleEn, hi: titleHi },
    summary: { en: sumEn, hi: sumHi },
  };
}

function deduplicateStories(items) {
  const kept = [];
  for (const raw of items) {
    const item = sanitizeExistingItem(raw);
    if (!item || item.id === 'ca_seed_1') continue;

    const dup = kept.find(k => k.id === item.id || isSameStory(k, item));
    if (dup) {
      // Merge outlet name into the kept story's Source bullet without creating a duplicate card
      if (item.source && dup.points?.en) {
        const idx = dup.points.en.findIndex(p => p.startsWith('Source:'));
        if (idx !== -1 && !dup.points.en[idx].includes(item.source)) {
          dup.points.en[idx] += `, ${item.source}`;
          if (dup.points.hi && dup.points.hi[idx]) dup.points.hi[idx] += `, ${item.source}`;
        }
      }
      continue;
    }
    kept.push(item);
  }
  return kept;
}

async function run() {
  let existing = [];
  if (fs.existsSync(OUT_FILE)) {
    try {
      existing = JSON.parse(fs.readFileSync(OUT_FILE, 'utf-8'));
    } catch {
      existing = [];
    }
  }

  const fresh = [];
  for (const feed of FEEDS) {
    try {
      const res = await fetch(feed.url, { headers: { 'User-Agent': 'BPSC-Saarthi-Bot/1.0' } });
      if (!res.ok) continue;
      const xml = await res.text();
      fresh.push(...parseRssItems(xml, feed.category));
    } catch (err) {
      console.error(`Failed feed ${feed.category}:`, err.message);
    }
  }

  const cutoff = Date.now() - 365 * 86400000;
  const combined = [...fresh, ...existing]
    .filter((item) => {
      const t = new Date((item?.date || '') + 'T00:00:00Z').getTime();
      return isNaN(t) || t >= cutoff;
    })
    .sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));

  const merged = deduplicateStories(combined).slice(0, 400);

  fs.mkdirSync(path.dirname(OUT_FILE), { recursive: true });
  fs.writeFileSync(OUT_FILE, JSON.stringify(merged, null, 2), 'utf-8');
  console.log(`Updated ${OUT_FILE}: ${merged.length} unique stories (${fresh.length} raw fetched).`);
}

if (process.argv[1] && process.argv[1].endsWith('update_current_affairs.mjs')) {
  run();
}

export { stripHtmlAndUrls, cleanHeadline, isSameStory, deduplicateStories };
