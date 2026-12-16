const jwt = require("jsonwebtoken");
const User = require("../Models/User");
const env = require("../config/env");

const authenticateToken = async (req, res, next) => {
  try {
    const authHeader = req.headers.authorization;
    const token =
      (authHeader &&
        authHeader.startsWith("Bearer ") &&
        authHeader.split(" ")[1] !== "null" &&
        authHeader.split(" ")[1]) ||
      req.cookies?.token;

    if (!token) {
      return res.status(401).json({ error: "No token provided" });
    }

    const decoded = jwt.verify(token, env.SECRET_KEY);
    const user = await User.findById(decoded.id).select("_id username");
    if (!user) {
      return res.status(401).json({ error: "Invalid token" });
    }

    req.user = { userId: user._id, name: user.username };
    next();
  } catch (err) {
    console.error("Auth error:", err.message);
    res.status(403).json({ error: "Invalid or expired token" });
  }
};

module.exports = authenticateToken;
