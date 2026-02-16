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

// --- Feed Configuration ---

const FEED_CONFIG = {
  yankees: {
    label: 'Yankees',
    sources: [
      {
        type: 'espn-api',
        url: 'http://site.api.espn.com/apis/site/v2/sports/baseball/mlb/news?limit=25&team=10',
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
        url: 'http://site.api.espn.com/apis/site/v2/sports/football/nfl/news?limit=25&team=19',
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
        url: 'http://site.api.espn.com/apis/site/v2/sports/golf/pga/news?limit=25',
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
        url: 'http://site.api.espn.com/apis/site/v2/sports/football/nfl/news?limit=25',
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
        url: 'http://site.api.espn.com/apis/site/v2/sports/baseball/mlb/news?limit=25',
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

function extractImageFromRss(item) {
  // Try media:content
  if (item.mediaContent && item.mediaContent.$ && item.mediaContent.$.url) {
    return item.mediaContent.$.url;
  }
  // Try media:thumbnail
  if (item.mediaThumbnail && item.mediaThumbnail.$ && item.mediaThumbnail.$.url) {
    return item.mediaThumbnail.$.url;
  }
  // Try enclosure
  if (item.enclosure && item.enclosure.url && item.enclosure.type && item.enclosure.type.startsWith('image')) {
    return item.enclosure.url;
  }
  // Try to extract from content:encoded or content
  const content = item['content:encoded'] || item.content || '';
  const imgMatch = content.match(/<img[^>]+src=["']([^"']+)["']/);
  if (imgMatch) {
    return imgMatch[1];
  }
  return null;
}

function stripHtml(html) {
  if (!html) return '';
  return html.replace(/<[^>]*>/g, '').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').trim();
}

// --- Normalizers ---

function normalizeEspnApi(data, sourceName, category) {
  return (data.articles || []).map(article => ({
    id: `espn-${article.id || hashString(article.headline)}`,
    title: article.headline || '',
    description: article.description || '',
    url: (article.links && article.links.web && article.links.web.href) || '',
    imageUrl: (article.images && article.images.length > 0) ? article.images[0].url : null,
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
        warnings.push(`${source}: ${error}`);
      }
      allArticles = allArticles.concat(articles);
    } else {
      warnings.push(`Unknown source failed: ${result.reason}`);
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

// --- Express Routes ---

app.use(express.static(path.join(__dirname, 'public')));

app.get('/api/news/:category', async (req, res) => {
  const { category } = req.params;

  if (!FEED_CONFIG[category]) {
    return res.status(400).json({ error: `Invalid category. Valid categories: ${Object.keys(FEED_CONFIG).join(', ')}` });
  }

  try {
    const data = await fetchCategoryNews(category);
    res.json(data);
  } catch (err) {
    console.error(`Error fetching ${category}:`, err);
    res.status(500).json({ error: 'Failed to fetch news', details: err.message });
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
  res.json({ status: 'ok', uptime: process.uptime() });
});

// --- Start Server ---

app.listen(PORT, () => {
  console.log(`Sports Dashboard running at http://localhost:${PORT}`);
  console.log(`Monitoring: ${Object.values(FEED_CONFIG).map(c => c.label).join(', ')}`);
});
