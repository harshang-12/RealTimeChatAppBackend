const env = {
  NODE_ENV: process.env.NODE_ENV || "development",
  PORT: Number(process.env.PORT) || 3000,
  MONGO_URI: process.env.MONGO_URI || "mongodb://localhost:27017/chat",
  SECRET_KEY: process.env.SECRET_KEY || "your_secret_key",
  CORS_ORIGINS: (
    process.env.CORS_ORIGINS ||
    "http://localhost:5173,http://192.168.1.2:5173,https://realtimechatapp-drab.vercel.app"
  )
    .split(",")
    .map((origin) => origin.trim())
    .filter(Boolean),
};

module.exports = env;
