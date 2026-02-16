const FEED_CONFIG = {
  yankees: { label: 'Yankees', sourceCount: 3 },
  giants: { label: 'Giants', sourceCount: 3 },
  wwe: { label: 'WWE', sourceCount: 2 },
  golf: { label: 'Golf', sourceCount: 3 },
  nfl: { label: 'NFL News', sourceCount: 3 },
  baseball: { label: 'Baseball News', sourceCount: 3 }
};

module.exports = function handler(req, res) {
  const categories = Object.entries(FEED_CONFIG).map(([key, val]) => ({
    id: key,
    label: val.label,
    sourceCount: val.sourceCount
  }));
  res.status(200).json(categories);
};
