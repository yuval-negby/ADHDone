const jwt = require("jsonwebtoken");
const jwksRsa = require("jwks-rsa");
const pool = require("../db");
const demo = require("../demo");

const jwks = jwksRsa({
  jwksUri: `${process.env.SUPABASE_URL}/auth/v1/.well-known/jwks.json`,
  cache: true,
  cacheMaxAge: 86400000,
});

function getKey(header, callback) {
  jwks.getSigningKey(header.kid, (err, key) => {
    if (err) return callback(err);
    callback(null, key.getPublicKey());
  });
}

// New users must be approved by the owner before they can use the app.
// A user's first request records them as pending; approve them by setting
// user_approvals.approved = true (e.g. in the Supabase Table Editor).
async function isApproved(userId, email) {
  const existing = await pool.query(
    "SELECT approved FROM user_approvals WHERE user_id = $1",
    [userId]
  );
  if (existing.rows.length > 0) return existing.rows[0].approved;
  await pool.query(
    "INSERT INTO user_approvals (user_id, email) VALUES ($1, $2) ON CONFLICT (user_id) DO NOTHING",
    [userId, email || null]
  );
  return false;
}

module.exports = function auth(req, res, next) {
  const header = req.headers.authorization;
  if (!header || !header.startsWith("Bearer ")) {
    return res.status(401).json({ error: "Missing auth token." });
  }
  const token = header.slice(7);

  // Demo visitors carry our own HS256 token instead of a Supabase one
  const demoUser = demo.verifyToken(token);
  if (demoUser) {
    req.user = demoUser;
    return next();
  }

  jwt.verify(token, getKey, { algorithms: ["ES256", "RS256"] }, async (err, payload) => {
    if (err || !payload.sub) return res.status(401).json({ error: "Invalid or expired token." });
    try {
      if (!(await isApproved(payload.sub, payload.email))) {
        return res.status(403).json({
          error: "Your account is waiting for approval.",
          code: "pending_approval",
        });
      }
    } catch (dbErr) {
      console.error("Approval check failed:", dbErr.message);
      return res.status(500).json({ error: "Could not verify account." });
    }
    req.user = { id: payload.sub };
    next();
  });
};
