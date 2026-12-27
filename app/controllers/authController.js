/**
 * Authentication controller.
 *
 * Handles registration, login, logout, Google sign-in,
 * and the user profile page.
 */
require("../config/env");

const crypto = require("crypto");
const { OAuth2Client } = require("google-auth-library");
const bcrypt = require("bcryptjs");
const User = require("../models/User");

const {
  isValidEmail,
  isValidName,
  isValidPassword,
  normalizeEmail,
  normalizeName,
} = require("../utils/validation");

// Cost factor for bcrypt hashing.
const BCRYPT_ROUNDS = 10;

/** Render the registration form. */
function getRegister(req, res) {
  if (req.session.user) return res.redirect("/profile");

  res.render("register", {
    title: "Register",
    appName: "Smart Pharmacy Price Comparison",
    values: {},
    errors: {},
  });
}

/** Handle registration form submission. */
async function postRegister(req, res) {
  const { name, email, password, passwordConfirm, phone, address } = req.body;

  const errors = {};

  const values = {
    name: normalizeName(name),
    email: normalizeEmail(email),
    phone: String(phone || "").trim(),
    address: String(address || "").trim(),
  };

  // Validation
  if (!isValidName(values.name)) {
    errors.name = "Name must be between 2 and 100 characters.";
  }

  if (!email || !isValidEmail(values.email)) {
    errors.email = "Please enter a valid email address.";
  }

  if (!isValidPassword(password || "")) {
    errors.password = "Password must be at least 8 characters.";
  }

  if (password !== passwordConfirm) {
    errors.passwordConfirm = "Passwords do not match.";
  }

  if (Object.keys(errors).length > 0) {
    return res.status(400).render("register", {
      title: "Register",
      appName: "Smart Pharmacy Price Comparison",
      values,
      errors,
    });
  }

  try {
    // Check for an existing account.
    const existing = await User.findByEmail(values.email);

    if (existing) {
      errors.email = "An account with this email already exists.";

      return res.status(400).render("register", {
        title: "Register",
        appName: "Smart Pharmacy Price Comparison",
        values,
        errors,
      });
    }

    // Hash the password.
    const password_hash = await bcrypt.hash(password, BCRYPT_ROUNDS);

    // New registrations default to the user role.
    const user = await User.create({
      name: values.name,
      email: values.email,
      password_hash,
      role: "user",
      phone: values.phone,
      address: values.address,
    });

    // Log the user in after registration.
    req.session.user = {
      id: user.id,
      name: user.name,
      email: user.email,
      role: user.role,
    };

    req.flash("success", "Account created successfully. Welcome!");

    return res.redirect("/profile");
  } catch (err) {
    console.error("Registration error:", err);

    req.flash(
      "error",
      "Something went wrong while creating your account. Please try again.",
    );

    return res.status(500).redirect("/register");
  }
}

/** Render the login form. */
function getLogin(req, res) {
  if (req.session.user) return res.redirect("/profile");

  res.render("login", {
    title: "Login",
    appName: "Smart Pharmacy Price Comparison",
    values: {},
    errors: {},
  });
}

/** Handle email/password login. */
async function postLogin(req, res) {
  const { email, password } = req.body;

  const errors = {};
  const values = {
    email: normalizeEmail(email),
  };

  // Basic validation.
  if (!values.email || !isValidEmail(values.email)) {
    errors.email = "Please enter a valid email address.";
  }

  if (!password) {
    errors.password = "Please enter your password.";
  }

  if (Object.keys(errors).length > 0) {
    return res.status(400).render("login", {
      title: "Login",
      appName: "Smart Pharmacy Price Comparison",
      values,
      errors,
    });
  }

  try {
    const user = await User.findByEmail(values.email);

    // Use the same message for invalid credentials.
    const invalidMsg = "Invalid email or password.";

    if (!user) {
      errors.general = invalidMsg;

      return res.status(401).render("login", {
        title: "Login",
        appName: "Smart Pharmacy Price Comparison",
        values,
        errors,
      });
    }

    // Google-only accounts may not have a password hash.
    const match = user.password_hash
      ? await bcrypt.compare(password, user.password_hash)
      : false;

    if (!match) {
      errors.general = invalidMsg;

      return res.status(401).render("login", {
        title: "Login",
        appName: "Smart Pharmacy Price Comparison",
        values,
        errors,
      });
    }

    // Reject inactive accounts.
    if (user.status === "inactive") {
      errors.general = invalidMsg;

      return res.status(401).render("login", {
        title: "Login",
        appName: "Smart Pharmacy Price Comparison",
        values,
        errors,
      });
    }

    // Regenerate session to prevent session fixation.
    req.session.regenerate((err) => {
      if (err) {
        console.error("Session regenerate error:", err);

        req.flash("error", "Could not start a session. Please try again.");

        return res.redirect("/login");
      }

      req.session.user = {
        id: user.id,
        name: user.name,
        email: user.email,
        role: user.role,
      };

      req.flash("success", `Welcome back, ${user.name}!`);

      return res.redirect("/profile");
    });
  } catch (err) {
    console.error("Login error:", err);

    req.flash("error", "Something went wrong. Please try again.");

    return res.redirect("/login");
  }
}

/** Handle logout. */
function logout(req, res, next) {
  req.session.destroy((err) => {
    if (err) return next(err);

    res.clearCookie("connect.sid");

    return res.redirect("/login");
  });
}

/** Render the authenticated user's profile. */
async function getProfile(req, res) {
  try {
    const user = await User.findById(req.session.user.id);

    if (!user) {
      req.flash("error", "Account not found. Please log in again.");

      return res.redirect("/login");
    }

    res.render("profile", {
      title: "My Profile",
      appName: "Smart Pharmacy Price Comparison",
      user,
    });
  } catch (err) {
    console.error("Profile error:", err);

    req.flash("error", "Could not load your profile. Please try again.");

    return res.redirect("/");
  }
}

/** Create the Google OAuth client. */
function getGoogleClient() {
  const { GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, GOOGLE_CALLBACK_URL } =
    process.env;

  if (!GOOGLE_CLIENT_ID || !GOOGLE_CLIENT_SECRET || !GOOGLE_CALLBACK_URL) {
    throw new Error("Google OAuth environment variables are missing.");
  }

  return new OAuth2Client(
    GOOGLE_CLIENT_ID,
    GOOGLE_CLIENT_SECRET,
    GOOGLE_CALLBACK_URL,
  );
}

/** Start Google sign-in. */
function getGoogleLogin(req, res) {
  if (req.session.user) return res.redirect("/profile");

  try {
    const client = getGoogleClient();

    // Generate a secure state value to protect against login CSRF.
    const state = crypto.randomBytes(32).toString("hex");

    req.session.googleOAuthState = state;

    const authorizationUrl = client.generateAuthUrl({
      scope: ["openid", "email", "profile"],
      state,
      prompt: "select_account",
    });

    // Save the state before redirecting to Google.
    req.session.save((err) => {
      if (err) {
        console.error("Google login session error:", err);

        req.flash("error", "Could not start Google sign-in.");

        return res.redirect("/login");
      }

      return res.redirect(authorizationUrl);
    });
  } catch (err) {
    console.error("Google login setup error:", err);

    req.flash("error", "Google sign-in is currently unavailable.");

    return res.redirect("/login");
  }
}

/** Handle Google's OAuth callback. */
async function googleCallback(req, res) {
  try {
    const expectedState = req.session.googleOAuthState;
    const receivedState = req.query.state;

    // Consume the state value so it cannot be reused.
    delete req.session.googleOAuthState;

    // Validate the state format before timing-safe comparison.
    if (
      typeof expectedState !== "string" ||
      typeof receivedState !== "string" ||
      !/^[a-f0-9]{64}$/.test(expectedState) ||
      !/^[a-f0-9]{64}$/.test(receivedState) ||
      !crypto.timingSafeEqual(
        Buffer.from(expectedState, "hex"),
        Buffer.from(receivedState, "hex"),
      )
    ) {
      req.flash(
        "error",
        "Google sign-in could not be verified. Please try again.",
      );

      return res.redirect("/login");
    }

    // Handle cancellation or unsuccessful authorization.
    if (req.query.error || typeof req.query.code !== "string") {
      req.flash("error", "Google sign-in was cancelled or unsuccessful.");

      return res.redirect("/login");
    }

    const client = getGoogleClient();

    // Exchange authorization code for tokens.
    const { tokens } = await client.getToken(req.query.code);

    if (!tokens.id_token) {
      throw new Error("Google did not return an ID token.");
    }

    // Verify Google's ID token.
    const ticket = await client.verifyIdToken({
      idToken: tokens.id_token,
      audience: process.env.GOOGLE_CLIENT_ID,
    });

    const profile = ticket.getPayload();

    // Only accept verified Google email addresses.
    if (
      !profile ||
      !profile.sub ||
      !profile.email ||
      profile.email_verified !== true
    ) {
      req.flash("error", "Please use a Google account with a verified email.");

      return res.redirect("/login");
    }

    const googleId = profile.sub;
    const email = normalizeEmail(profile.email);
    const name = normalizeName(profile.name || email.split("@")[0]);

    // First, look for an account already linked to this Google ID.
    let user = await User.findByGoogleId(googleId);

    if (!user) {
      // Check whether this verified email already has an account.
      user = await User.findByEmail(email);

      if (user) {
        // Do not replace a different Google account link.
        if (user.google_id && user.google_id !== googleId) {
          req.flash(
            "error",
            "This email is already linked to another Google account.",
          );

          return res.redirect("/login");
        }

        // Link the Google account if no Google ID is attached.
        if (!user.google_id) {
          const linked = await User.attachGoogleId(user.id, googleId);

          if (!linked) {
            req.flash(
              "error",
              "Could not link your Google account. Please try again.",
            );

            return res.redirect("/login");
          }

          user = await User.findByEmail(email);
        }
      } else {
        // Create new Google accounts with the default user role.
        user = await User.createGoogleUser({
          name,
          email,
          google_id: googleId,
        });
      }
    }

    // Preserve inactive account restrictions.
    if (!user || user.status !== "active") {
      req.flash(
        "error",
        "This account is unavailable. Please contact the administrator.",
      );

      return res.redirect("/login");
    }

    // Regenerate session to prevent session fixation.
    req.session.regenerate((err) => {
      if (err) {
        console.error("Google session regeneration error:", err);

        req.flash("error", "Could not start your session. Please try again.");

        return res.redirect("/login");
      }

      req.session.user = {
        id: user.id,
        name: user.name,
        email: user.email,
        role: user.role,
      };

      // Save the new session before redirecting.
      req.session.save((saveErr) => {
        if (saveErr) {
          console.error("Google session save error:", saveErr);

          req.flash("error", "Could not save your session. Please try again.");

          return res.redirect("/login");
        }

        req.flash("success", `Welcome, ${user.name}!`);

        return res.redirect("/profile");
      });
    });
  } catch (err) {
    console.error("Google authentication error:", err);

    req.flash("error", "Google sign-in failed. Please try again.");

    return res.redirect("/login");
  }
}

module.exports = {
  getRegister,
  postRegister,
  getLogin,
  postLogin,
  logout,
  getProfile,
  getGoogleLogin,
  googleCallback,
};
