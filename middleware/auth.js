import jwt from "jsonwebtoken";
import axios from "axios";

import Usercbt from "../model/Users.js";
import ErrorResponse from "../utils/errorResponse.js";

/* ------------------------------------------------------------------ */
/* Helpers                                                             */
/* ------------------------------------------------------------------ */

// Bearer header first (the Tauri app has no cookie jar), then the cookie
const getToken = (req) => {
  const header = req.headers.authorization;
  if (header && header.startsWith("Bearer ")) return header.split(" ")[1];
  return req.cookies?.jwt || null;
};

// Checks a token. Returns { user } on success, or { message, code } on failure.
const authenticate = async (token) => {
  /* ---------- 1) Our own login token (local + Google login) ---------- */
  let decoded = null;

  try {
    decoded = jwt.verify(token, process.env.REFRESH_TOKEN_SECRETY);
  } catch (err) {
    if (err.name === "TokenExpiredError") {
      return { message: "Session expired. Please log in again.", code: "SESSION_EXPIRED" };
    }
    // Not our token: fall through and try it as a Google access token
  }

  if (decoded) {
    const user = await Usercbt.findById(decoded.id);

    if (!user) {
      return { message: "User not found" };
    }

    // One device at a time: only the token saved at the LATEST login is valid.
    // After a logout, or after another device took over, the old token stops
    // working straight away even though it has not expired yet.
    if (!user.refreshToken || user.refreshToken !== token) {
      return {
        message: "You were logged out because this account was used on another device.",
        code: "SESSION_REPLACED",
      };
    }

    // if (user.status !== "active") {
    //   return { message: "User account is deactivated" };
    // }

    return { user };
  }

  /* ---------- 2) Google access token ---------- */
  try {
    const googleRes = await axios.get(
      `https://www.googleapis.com/oauth2/v3/tokeninfo?access_token=${token}`
    );

    const { email, expires_in } = googleRes.data;

    if (!email) {
      return { message: "Invalid Google access token" };
    }

    if (parseInt(expires_in) <= 0) {
      return { message: "Google access token has expired" };
    }

    const user = await Usercbt.findOne({ email, authProvider: "google" });

    if (!user) {
      return { message: "Google user not found" };
    }

    if (user.status !== "active") {
      return { message: "User account is deactivated" };
    }

    // Update last login at most once an hour
    const now = new Date();
    if (!user.lastLogin || (now - user.lastLogin) / (1000 * 60 * 60) > 1) {
      user.lastLogin = now;
      await user.save({ validateBeforeSave: false });
    }

    return { user };
  } catch (googleError) {
    console.error(`Google token verification error: ${googleError.message}`);
    return { message: "Invalid token" };
  }
};

/* ------------------------------------------------------------------ */
/* Protect: login required                                             */
/* ------------------------------------------------------------------ */

export const protect = async (req, res, next) => {
  const token = getToken(req);

  if (!token) {
    return res.status(401).json({ success: false, message: "Not authorized, no token" });
  }

  try {
    const result = await authenticate(token);

    if (!result.user) {
      return res.status(401).json({
        success: false,
        message: result.message,
        code: result.code,
      });
    }

    req.user = result.user;
    return next();
  } catch (err) {
    console.error("Protect middleware error:", err);
    return res.status(401).json({ success: false, message: "Authentication failed" });
  }
};

/* ------------------------------------------------------------------ */
/* Optional login: continues without a user when there is no token     */
/* ------------------------------------------------------------------ */

export const authprotect = async (req, res, next) => {
  const token = getToken(req);

  // No token: allow the request to continue
  if (!token) {
    return next();
  }

  try {
    const result = await authenticate(token);

    if (!result.user) {
      return res.status(401).json({
        success: false,
        message: result.message,
        code: result.code,
      });
    }

    req.user = result.user;
    return next();
  } catch (err) {
    console.error("Auth middleware error:", err);
    return res.status(401).json({ success: false, message: "Authentication failed" });
  }
};

/* ------------------------------------------------------------------ */
/* Role authorization                                                  */
/* ------------------------------------------------------------------ */

export const authorize = (...roles) => {
  return (req, res, next) => {
    if (!req.user) {
      return next(new ErrorResponse("Authentication required", 401));
    }

    if (!roles.includes(req.user.role)) {
      return next(
        new ErrorResponse(
          `User role ${req.user.role} is not authorized to access this route`,
          403
        )
      );
    }

    next();
  };
};

/* ------------------------------------------------------------------ */
/* Verified email only                                                 */
/* ------------------------------------------------------------------ */

export const verifiedOnly = async (req, res, next) => {
  try {
    if (!req.user) {
      return next(new ErrorResponse("Authentication required", 401));
    }

    if (!req.user.emailVerified) {
      return next(
        new ErrorResponse("Email verification required to access this route", 403)
      );
    }

    next();
  } catch (error) {
    next(error);
  }
};

/* ------------------------------------------------------------------ */
/* Two-factor authentication                                           */
/* ------------------------------------------------------------------ */

export const check2FA = async (req, res, next) => {
  try {
    if (!req.user) {
      return next(new ErrorResponse("Authentication required", 401));
    }

    if (req.user.twoFactorEnabled && !req.session?.twoFactorVerified) {
      return next(new ErrorResponse("Two-factor authentication required", 403));
    }

    next();
  } catch (error) {
    next(error);
  }
};