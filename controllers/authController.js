const authService = require("../services/authService");
const env = require("../config/env");
const { asyncHandler } = require("../middleware/errorHandler");

const registerUser = asyncHandler(async (req, res) => {
  const result = await authService.register(req.body);
  res.status(201).json(result);
});

const loginUser = asyncHandler(async (req, res) => {
  const { token, user } = await authService.login(req.body);

  res.cookie("token", token, {
    httpOnly: true,
    secure: env.NODE_ENV === "production",
    sameSite: "strict",
    maxAge: 24 * 60 * 60 * 1000,
  });

  res.status(200).json({
    message: "Login successful",
    user,
    token,
  });
});

const logoutUser = asyncHandler(async (_req, res) => {
  res.clearCookie("token", {
    httpOnly: true,
    secure: env.NODE_ENV === "production",
    sameSite: "strict",
  });
  res.status(200).json({ message: "Logout successful" });
});

module.exports = {
  registerUser,
  loginUser,
  logoutUser,
};
