'use strict';
// Vercel serverless entry: connects to the database once per warm instance, then hands every request to the Express app.
const { app, prepare } = require('../server/index');
let ready = null;
module.exports = async (req, res) => {
  try {
    ready = ready || prepare();
    await ready;
  } catch (e) {
    ready = null; // retry on next request
    console.error('Startup failed:', e.message);
    res.statusCode = 500; res.setHeader('Content-Type', 'application/json');
    return res.end(JSON.stringify({ error: 'Server could not start: ' + e.message }));
  }
  return app(req, res);
};
