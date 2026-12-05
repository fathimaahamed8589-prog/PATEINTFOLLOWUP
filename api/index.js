'use strict';
// Vercel serverless entry: the Express app connects to the database itself on the first request.
// If the server code itself fails to load, report the reason as readable JSON instead of a blank crash page.
let app = null, loadError = null;
try { app = require('../server/index'); } catch (e) { loadError = e; console.error('Server failed to load:', e); }
module.exports = (req, res) => {
  if (loadError) {
    res.statusCode = 500; res.setHeader('Content-Type', 'application/json');
    return res.end(JSON.stringify({ ok: false, error: 'Server code failed to load: ' + loadError.message }));
  }
  return app(req, res);
};
