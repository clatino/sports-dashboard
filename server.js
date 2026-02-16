const express = require('express');
const RSSParser = require('rss-parser');
const NodeCache = require('node-cache');
const crypto = require('crypto');
const path = require('path');

const app = express();
const parser = new RSSParser({
  customFields: {
    item: [
      ['media:content', 'mediaContent', { keepArray: false }],
      ['media:thumbnail', 'mediaThumbnail', { keepArray: false }],
      ['enclosure', 'enclosure', { keepArray: false }]
    ]
  }
});
const cache = new NodeCache({ stdTTL: 180, checkperiod: 60 });

const PORT = process.env.PORT || 3000;

// --- Valid categories (used for hasOwnProperty checks) ---
const VALID_CATEGORIES = new Set(['yankees', 'giants', 'wwe', 'golf', 'nfl', 'baseball']);

// --- Feed Configuration ---

const FEED_CONFIG = {
  yankees: {
    label: 'Yankees',
    sources: [
      {
        type: 'espn-api',
        url: 'https://site.api.espn.com/apis/site/v2/sports/baseball/mlb/news?limit=25&team=10',
        name: 'ESPN'
      },
      {
        type: 'rss',
        url: 'https://www.espn.com/espn/rss/mlb/news',
        name: 'ESPN RSS',
        filter: ['yankees', 'nyy', 'bronx bombers', 'aaron judge', 'juan soto']
      },
      {
        type: 'rss',
        url: 'https://www.cbssports.com/rss/headlines/mlb',
        name: 'CBS Sports',
        filter: ['yankees', 'nyy', 'bronx bombers', 'aaron judge', 'juan soto']
      }
    ]
  },
  giants: {
    label: 'Giants',
    sources: [
      {
        type: 'espn-api',
        url: 'https://site.api.espn.com/apis/site/v2/sports/football/nfl/news?limit=25&team=19',
        name: 'ESPN'
      },
      {
        type: 'rss',
        url: 'https://www.espn.com/espn/rss/nfl/news',
        name: 'ESPN RSS',
        filter: ['giants', 'nyg', 'big blue', 'metlife']
      },
      {
        type: 'rss',
        url: 'https://www.cbssports.com/rss/headlines/nfl',
        name: 'CBS Sports',
        filter: ['giants', 'nyg', 'big blue']
      }
    ]
  },
  wwe: {
    label: 'WWE',
    sources: [
      {
        type: 'rss',
        url: 'https://wrestlingnews.co/feed/',
        name: 'Wrestling News'
      },
      {
        type: 'rss',
        url: 'https://wrestlingheadlines.com/feed/',
        name: 'Wrestling Headlines'
      }
    ]
  },
  golf: {
    label: 'Golf',
    sources: [
      {
        type: 'espn-api',
        url: 'https://site.api.espn.com/apis/site/v2/sports/golf/pga/news?limit=25',
        name: 'ESPN'
      },
      {
        type: 'rss',
        url: 'https://www.espn.com/espn/rss/golf/news',
        name: 'ESPN RSS'
      },
      {
        type: 'rss',
        url: 'https://www.cbssports.com/rss/headlines/golf',
        name: 'CBS Sports'
      }
    ]
  },
  nfl: {
    label: 'NFL News',
    sources: [
      {
        type: 'espn-api',
        url: 'https://site.api.espn.com/apis/site/v2/sports/football/nfl/news?limit=25',
        name: 'ESPN'
      },
      {
        type: 'rss',
        url: 'https://www.espn.com/espn/rss/nfl/news',
        name: 'ESPN RSS'
      },
      {
        type: 'rss',
        url: 'https://www.cbssports.com/rss/headlines/nfl',
        name: 'CBS Sports'
      }
    ]
  },
  baseball: {
    label: 'Baseball News',
    sources: [
      {
        type: 'espn-api',
        url: 'https://site.api.espn.com/apis/site/v2/sports/baseball/mlb/news?limit=25',
        name: 'ESPN'
      },
      {
        type: 'rss',
        url: 'https://www.espn.com/espn/rss/mlb/news',
        name: 'ESPN RSS'
      },
      {
        type: 'rss',
        url: 'https://www.cbssports.com/rss/headlines/mlb',
        name: 'CBS Sports'
      }
    ]
  }
};

// --- Helpers ---

function hashString(str) {
  return crypto.createHash('md5').update(str).digest('hex').slice(0, 12);
}

// Validate image URLs: only allow http/https protocols
function sanitizeImageUrl(url) {
  if (!url || typeof url !== 'string') return null;
  const trimmed = url.trim();
  if (trimmed.startsWith('https://') || trimmed.startsWith('http://')) {
    return trimmed;
  }
  return null; // reject javascript:, data:, and other protocols
}

function extractImageFromRss(item) {
  // Try media:content
  if (item.mediaContent && item.mediaContent.$ && item.mediaContent.$.url) {
    return sanitizeImageUrl(item.mediaContent.$.url);
  }
  // Try media:thumbnail
  if (item.mediaThumbnail && item.mediaThumbnail.$ && item.mediaThumbnail.$.url) {
    return sanitizeImageUrl(item.mediaThumbnail.$.url);
  }
  // Try enclosure
  if (item.enclosure && item.enclosure.url && item.enclosure.type && item.enclosure.type.startsWith('image')) {
    return sanitizeImageUrl(item.enclosure.url);
  }
  // Try to extract from content:encoded or content
  const content = item['content:encoded'] || item.content || '';
  const imgMatch = content.match(/<img[^>]+src=["']([^"']+)["']/);
  if (imgMatch) {
    return sanitizeImageUrl(imgMatch[1]);
  }
  return null;
}

// Fixed stripHtml: strip tags first, then decode entities safely
// Does NOT decode < > " to prevent re-introducing HTML
function stripHtml(html) {
  if (!html) return '';
  return html
    .replace(/<[^>]*>?/g, '')   // strip tags (handles unclosed tags too)
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&#39;/g, "'")
    .replace(/&apos;/g, "'")
    .trim();
  // Note: intentionally NOT decoding &lt; &gt; &quot; to prevent XSS
}

// --- Normalizers ---

function normalizeEspnApi(data, sourceName, category) {
  return (data.articles || []).map(article => ({
    id: `espn-${article.id || hashString(article.headline)}`,
    title: article.headline || '',
    description: article.description || '',
    url: (article.links && article.links.web && article.links.web.href) || '',
    imageUrl: sanitizeImageUrl((article.images && article.images.length > 0) ? article.images[0].url : null),
    source: sourceName,
    published: article.published || new Date().toISOString(),
    category
  }));
}

function normalizeRss(feed, sourceName, category, filterTerms) {
  let items = feed.items || [];

  // Apply keyword filter if provided
  if (filterTerms && filterTerms.length > 0) {
    items = items.filter(item => {
      const text = `${item.title || ''} ${item.contentSnippet || item.content || ''}`.toLowerCase();
      return filterTerms.some(term => text.includes(term.toLowerCase()));
    });
  }

  return items.map(item => ({
    id: `rss-${hashString((item.title || '') + sourceName)}`,
    title: (item.title || '').replace(/\s+/g, ' ').trim(),
    description: stripHtml(item.contentSnippet || item.content || '').replace(/\s+/g, ' ').trim(),
    url: item.link || '',
    imageUrl: extractImageFromRss(item),
    source: sourceName,
    published: item.isoDate || item.pubDate || new Date().toISOString(),
    category
  }));
}

// --- Deduplication ---

function normalizeTitle(title) {
  return title.toLowerCase().replace(/[^a-z0-9\s]/g, '').replace(/\s+/g, ' ').trim();
}

function wordOverlap(a, b) {
  const wordsA = new Set(a.split(' '));
  const wordsB = new Set(b.split(' '));
  const intersection = [...wordsA].filter(w => wordsB.has(w) && w.length > 2);
  const union = new Set([...wordsA, ...wordsB]);
  return union.size > 0 ? intersection.length / union.size : 0;
}

function deduplicateArticles(articles) {
  const seen = [];
  return articles.filter(article => {
    const norm = normalizeTitle(article.title);
    for (const existing of seen) {
      if (wordOverlap(norm, existing.norm) > 0.6) {
        // Keep the one with an image
        if (!existing.article.imageUrl && article.imageUrl) {
          existing.article.imageUrl = article.imageUrl;
        }
        return false;
      }
    }
    seen.push({ norm, article });
    return true;
  });
}

// --- Fetch Functions ---

async function fetchEspnApi(url) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`ESPN API returned ${response.status}`);
  return response.json();
}

async function fetchRssFeed(url) {
  return parser.parseURL(url);
}

async function fetchCategoryNews(category) {
  const config = FEED_CONFIG[category];
  if (!config) throw new Error(`Unknown category: ${category}`);

  // Check cache
  const cacheKey = `news-${category}`;
  const cached = cache.get(cacheKey);
  if (cached) return cached;

  // Fetch all sources in parallel
  const promises = config.sources.map(async (source) => {
    try {
      let articles;
      if (source.type === 'espn-api') {
        const data = await fetchEspnApi(source.url);
        articles = normalizeEspnApi(data, source.name, category);
      } else {
        const feed = await fetchRssFeed(source.url);
        articles = normalizeRss(feed, source.name, category, source.filter);
      }
      return { source: source.name, articles, error: null };
    } catch (err) {
      console.error(`Failed to fetch ${source.name} for ${category}:`, err.message);
      return { source: source.name, articles: [], error: err.message };
    }
  });

  const results = await Promise.allSettled(promises);

  let allArticles = [];
  const warnings = [];

  for (const result of results) {
    if (result.status === 'fulfilled') {
      const { source, articles, error } = result.value;
      if (error) {
        // Sanitize warning: only include source name, not internal error details
        warnings.push(`${source} temporarily unavailable`);
      }
      allArticles = allArticles.concat(articles);
    } else {
      warnings.push('A source is temporarily unavailable');
    }
  }

  // Deduplicate
  allArticles = deduplicateArticles(allArticles);

  // Sort by date descending
  allArticles.sort((a, b) => new Date(b.published) - new Date(a.published));

  const response = {
    articles: allArticles,
    lastUpdated: new Date().toISOString(),
    sourceCount: config.sources.length,
    warnings
  };

  // Cache the result
  cache.set(cacheKey, response);

  return response;
}

// --- Security Middleware ---

app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' https: data:; connect-src 'self'; font-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'");
  next();
});

// --- Express Routes ---

app.use(express.static(path.join(__dirname, 'public')));

// Simple rate limiting: track requests per IP
const rateLimitMap = new Map();
const RATE_LIMIT_WINDOW = 60 * 1000; // 1 minute
const RATE_LIMIT_MAX = 60; // 60 requests per minute per IP

function rateLimit(req, res, next) {
  const ip = req.ip || req.connection.remoteAddress;
  const now = Date.now();
  const entry = rateLimitMap.get(ip);

  if (entry && now - entry.start < RATE_LIMIT_WINDOW) {
    entry.count++;
    if (entry.count > RATE_LIMIT_MAX) {
      return res.status(429).json({ error: 'Too many requests. Please try again later.' });
    }
  } else {
    rateLimitMap.set(ip, { start: now, count: 1 });
  }

  // Clean old entries periodically
  if (rateLimitMap.size > 1000) {
    for (const [key, val] of rateLimitMap) {
      if (now - val.start > RATE_LIMIT_WINDOW) rateLimitMap.delete(key);
    }
  }

  next();
}

app.get('/api/news/:category', rateLimit, async (req, res) => {
  const { category } = req.params;

  // Fix: use Set check to prevent prototype pollution
  if (!VALID_CATEGORIES.has(category)) {
    return res.status(400).json({ error: 'Invalid category' });
  }

  try {
    const data = await fetchCategoryNews(category);
    res.json(data);
  } catch (err) {
    console.error(`Error fetching ${category}:`, err);
    // Sanitized error: don't leak internal details
    res.status(500).json({ error: 'Failed to fetch news. Please try again later.' });
  }
});

app.get('/api/categories', (req, res) => {
  const categories = Object.entries(FEED_CONFIG).map(([key, val]) => ({
    id: key,
    label: val.label,
    sourceCount: val.sources.length
  }));
  res.json(categories);
});

app.get('/api/health', (req, res) => {
  // Removed uptime disclosure
  res.json({ status: 'ok', timestamp: new Date().toISOString() });
});

// --- Start Server ---

app.listen(PORT, () => {
  console.log(`Sports Dashboard running at http://localhost:${PORT}`);
  console.log(`Monitoring: ${Object.values(FEED_CONFIG).map(c => c.label).join(', ')}`);
});
