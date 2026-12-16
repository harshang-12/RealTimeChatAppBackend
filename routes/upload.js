const express = require("express");
const multer = require("multer");
const path = require("path");
const fs = require("fs");
const { AppError } = require("../middleware/errorHandler");

const router = express.Router();
const uploadDir = path.join(__dirname, "../uploads");

if (!fs.existsSync(uploadDir)) {
  fs.mkdirSync(uploadDir, { recursive: true });
}

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, uploadDir),
  filename: (_req, file, cb) => {
    const safeExt = path.extname(file.originalname).toLowerCase();
    cb(null, `${Date.now()}-${Math.round(Math.random() * 1e6)}${safeExt}`);
  },
});

const upload = multer({
  storage,
  limits: { fileSize: 25 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const isAllowed =
      file.mimetype.startsWith("image/") ||
      file.mimetype.startsWith("video/") ||
      file.mimetype === "application/pdf";
    if (!isAllowed) {
      return cb(new AppError("Unsupported file type", 400));
    }
    return cb(null, true);
  },
});

router.post("/", upload.single("file"), (req, res, next) => {
  if (!req.file) {
    return next(new AppError("No file uploaded", 400));
  }
  return res.json({ fileUrl: `/uploads/${req.file.filename}` });
});

module.exports = router;
