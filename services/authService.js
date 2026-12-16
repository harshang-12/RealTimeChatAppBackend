const bcrypt = require("bcrypt");
const jwt = require("jsonwebtoken");
const User = require("../Models/User");
const env = require("../config/env");
const { AppError } = require("../middleware/errorHandler");

async function register({ username, email, password }) {
  if (!username?.trim() || !email?.trim() || !password) {
    throw new AppError("Username, email, and password are required.", 400);
  }

  const normalizedUsername = username.trim();
  const normalizedEmail = email.trim().toLowerCase();

  const existingUser = await User.findOne({
    $or: [{ username: normalizedUsername }, { email: normalizedEmail }],
  });

  if (existingUser) {
    throw new AppError("Username or email already exists.", 400);
  }

  const hashedPassword = await bcrypt.hash(password, 10);
  await User.create({
    username: normalizedUsername,
    email: normalizedEmail,
    password: hashedPassword,
  });

  return { message: "User registered successfully" };
}

async function login({ username, password }) {
  if (!username?.trim() || !password) {
    throw new AppError("Username and password are required.", 400);
  }

  const user = await User.findOne({ username: username.trim() });
  if (!user) {
    throw new AppError("User not found.", 404);
  }

  if (!user.password) {
    throw new AppError(
      "User password is missing in DB. Please reset password.",
      500
    );
  }

  const isPasswordValid = await bcrypt
    .compare(password, user.password)
    .catch(() => false);

  if (!isPasswordValid) {
    throw new AppError("Invalid credentials.", 401);
  }

  const token = jwt.sign({ id: user._id }, env.SECRET_KEY, {
    expiresIn: "24h",
  });

  return {
    token,
    user: {
      _id: user._id,
      username: user.username,
      email: user.email,
      name: user.name,
      avatar: user.avatar,
      status: user.status,
      chatSettings: user.chatSettings,
    },
  };
}

module.exports = {
  register,
  login,
};
