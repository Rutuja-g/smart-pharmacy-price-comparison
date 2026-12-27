/**
 * Express application configuration.
 *
 * This module builds and exports the configured Express app WITHOUT
 * starting the HTTP server. Keeping app setup separate from the server
 * listener makes the app easier to test and keeps concerns separated.
 */

const path = require("path");
const express = require("express");
const session = require("express-session");
const MySQLStore = require("express-mysql-session")(session);
const config = require("./config/env");
const indexRoutes = require("./routes/index");
const flashMiddleware = require("./utils/flash");
const { csrfProtection } = require("./middleware/csrf");

const app = express();

// ---------- Trust proxy ----------
app.set("trust proxy", 1);

// ---------- View engine (EJS) ----------
app.set("view engine", "ejs");
app.set("views", path.join(__dirname, "views"));

// ---------- Static files ----------
app.use(express.static(path.join(__dirname, "../public")));

// ---------- Body parsing ----------
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// ---------- Session ----------
const sessionStore = new MySQLStore({
  host: config.db.host,
  port: config.db.port,
  user: config.db.user,
  password: config.db.password,
  database: config.db.database,
  createDatabaseTable: true,
  schema: {
    tableName: "sessions",
  },
  ssl: config.isProduction
    ? {
        minVersion: "TLSv1.2",
        rejectUnauthorized: true,
      }
    : undefined,
});

app.use(
  session({
    store: sessionStore,
    secret: config.session.secret,
    resave: false,
    saveUninitialized: false,
    cookie: {
      maxAge: config.session.cookieMaxAge,
      httpOnly: true,
      sameSite: "lax",
      secure: config.isProduction,
    },
  }),
);

// ---------- CSRF protection ----------
app.use(csrfProtection);

// ---------- Flash messages + current user for views ----------
app.use(flashMiddleware);

app.use((req, res, next) => {
  res.locals.currentUser = req.session.user || null;
  next();
});

// ---------- Routes ----------
app.use("/", indexRoutes);

// ---------- 404 handler ----------
app.use((req, res, next) => {
  res.status(404).render("error", {
    title: "Page Not Found",
    message: "The page you are looking for does not exist.",
    statusCode: 404,
  });
});

// ---------- Global error handler ----------
// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  console.error("Unhandled error:", {
    message: err.message,
    stack: config.env === "development" ? err.stack : undefined,
    code: err.code,
  });

  const statusCode = err.status || 500;

  const message =
    statusCode >= 500
      ? "An internal server error occurred. Please try again later."
      : err.message || "Something went wrong.";

  if (req.accepts("json") && !req.accepts("html")) {
    return res.status(statusCode).json({
      error: message,
      statusCode,
    });
  }

  return res.status(statusCode).render("error", {
    title: statusCode >= 500 ? "Something went wrong" : "Error",
    message,
    statusCode,
  });
});

module.exports = app;
