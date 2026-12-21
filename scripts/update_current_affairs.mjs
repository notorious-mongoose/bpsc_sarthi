// Zero-dependency Bihar Current Affairs RSS Auto-Updater (Node 18+)
// Runs daily via GitHub Actions and updates data/current_affairs.json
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

function decodeXml(str = '') {
  return str
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

function parseRssItems(xml, category) {
  const items = [];
  const matches = xml.matchAll(/<item>([\s\S]*?)<\/item>/gi);
  for (const m of matches) {
    const block = m[1];
    const title = decodeXml((block.match(/<title>([\s\S]*?)<\/title>/i) || [])[1] || '');
    const link = decodeXml((block.match(/<link>([\s\S]*?)<\/link>/i) || [])[1] || '');
    const pubDateRaw = decodeXml((block.match(/<pubDate>([\s\S]*?)<\/pubDate>/i) || [])[1] || '');
    const desc = decodeXml((block.match(/<description>([\s\S]*?)<\/description>/i) || [])[1] || '');
    const source = decodeXml((block.match(/<source[^>]*>([\s\S]*?)<\/source>/i) || [])[1] || '');

    if (!title || title.length < 15) continue;
    const d = pubDateRaw ? new Date(pubDateRaw) : new Date();
    const isoDate = isNaN(d.getTime()) ? new Date().toISOString().slice(0, 10) : d.toISOString().slice(0, 10);
    const cleanTitle = title.replace(/\s+-\s+[^-]+$/, '').trim();
    const id = 'ca_' + crypto.createHash('md5').update(cleanTitle.toLowerCase()).digest('hex').slice(0, 10);

    items.push({
      id,
      category,
      date: isoDate,
      url: link || undefined,
      title: { en: cleanTitle, hi: cleanTitle },
      summary: {
        en: desc && desc.length > 25 ? desc.slice(0, 280) : `${cleanTitle}${source ? ` (${source})` : ''}.`,
        hi: desc && desc.length > 25 ? desc.slice(0, 280) : `${cleanTitle}${source ? ` (${source})` : ''}.`,
      },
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
  return items.slice(0, 12);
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

  // Merge & deduplicate by id, keep latest 365 days (up to 400 items)
  const map = new Map();
  for (const item of [...fresh, ...existing]) {
    if (!item || !item.id || item.id === 'ca_seed_1') continue;
    if (!map.has(item.id)) map.set(item.id, item);
  }

  const cutoff = Date.now() - 365 * 86400000;
  const merged = Array.from(map.values())
    .filter((item) => {
      const t = new Date((item.date || '') + 'T00:00:00Z').getTime();
      return isNaN(t) || t >= cutoff;
    })
    .sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')))
    .slice(0, 400);

  fs.mkdirSync(path.dirname(OUT_FILE), { recursive: true });
  fs.writeFileSync(OUT_FILE, JSON.stringify(merged, null, 2), 'utf-8');
  console.log(`Updated ${OUT_FILE}: ${merged.length} total items (${fresh.length} fetched today).`);
}

run();
