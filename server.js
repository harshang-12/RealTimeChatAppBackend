require("dotenv").config();
const express = require("express");
const path = require("path");
const cors = require("cors");
const cookieParser = require("cookie-parser");
const morgan = require("morgan");

const env = require("./config/env");
const { connectDatabase } = require("./config/db");
const apiRoutes = require("./routes");
const { notFoundHandler, errorHandler } = require("./middleware/errorHandler");
const initializeWebSocket = require("./websocket");

const app = express();

// ===== Middlewares =====
app.use(morgan(env.NODE_ENV === "production" ? "combined" : "dev"));
app.use(cookieParser());
app.use(express.json({ limit: "2mb" }));
app.use(
  cors({
    origin: env.CORS_ORIGINS,
    credentials: true,
  })
);

// Static uploads
app.use("/uploads", express.static(path.join(__dirname, "uploads")));

// ===== Health & API Routes =====
app.get("/", (_req, res) => {
  res.json({ status: "ok", service: "PulseChat API" });
});
app.use("/api", apiRoutes);

// ===== Error Handling =====
app.use(notFoundHandler);
app.use(errorHandler);

// ===== Bootstrap Server & WebSocket =====
const server = app.listen(env.PORT, () => {
  console.log(`Server running on port ${env.PORT}`);
});

initializeWebSocket(server);

connectDatabase().catch((err) => {
  console.error("MongoDB connection error:", err);
  process.exit(1);
});

module.exports = app;
