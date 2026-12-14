// loginController.js
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import crypto from "crypto";
import User from "../model/Users.js";
import { renderOtpTemplateHtml } from "../template/verifyEmail.js";
import { bravo_sendEmail } from "../service/bravoemail.js";
import AuthService from "../service/AuthService.js";

/* ------------------------------------------------------------------ */
/* Session settings                                                    */
/* ------------------------------------------------------------------ */

const TWO_YEARS_MS = 2 * 365 * 24 * 60 * 60 * 1000;
export const REFRESH_EXPIRES_IN = "730d";          // refresh token lifetime (2 years)
const RESET_CODE_MINUTES = 15;

// Same options for setting AND clearing the cookie (they must match to clear it)
export const refreshCookieOptions = {
  httpOnly: true,
  secure: true,
  sameSite: "none",
};

export const setRefreshCookie = (res, token) =>
  res.cookie("jwt", token, { ...refreshCookieOptions, maxAge: TWO_YEARS_MS });

// True when the user is still logged in somewhere (stored refresh token is valid).
// An expired or broken token does not count, so it can never lock someone out.
// Also use this in AuthService.googleAuth (see notes).
export const hasActiveSession = (user) => {
  if (!user?.refreshToken) return false;
  try {
    jwt.verify(user.refreshToken, process.env.REFRESH_TOKEN_SECRETY);
    return true;
  } catch {
    return false;
  }
};

// Logging in again from the SAME browser/app is always allowed:
// same cookie, or the same deviceId the client generated and stored locally.
const isSameDevice = (req, user, deviceId) =>
  (req.cookies?.jwt && req.cookies.jwt === user.refreshToken) ||
  (deviceId && user.sessionDeviceId && deviceId === user.sessionDeviceId);

// Never send the password hash or one-time codes to the client
const safeUser = (user) => {
  const obj = user.toObject();
  delete obj.password;
  delete obj.emailVerificationToken;
  delete obj.sessionResetToken;
  delete obj.sessionResetExpires;
  return obj;
};

/* ------------------------------------------------------------------ */
/* Login                                                               */
/* ------------------------------------------------------------------ */

export const handleLogin = async (req, res) => {
  const { authProvider } = req.params;

  try {
    if (authProvider === "local") {
      const { emaillOrPhone, pwd, deviceId, requestResetCode, resetCode } = req.body;
      if (!emaillOrPhone || !pwd) {
        return res.status(400).json({ message: "Username and password are required." });
      }

      const isPhoneNumber = /^\d+$/.test(emaillOrPhone);
      const foundUser = isPhoneNumber
        ? await User.findOne({ phone: emaillOrPhone }).exec()
        : await User.findOne({ email: emaillOrPhone }).exec();

      if (!foundUser) {
        return res.status(401).json({ message: "Invalid email or phone number" });
      }

      // Check email verification
      if (!foundUser.emailVerified || !foundUser.password) {
        const otp = Math.floor(100000 + Math.random() * 900000).toString();

        foundUser.emailVerificationToken = otp;
        await foundUser.save();

        await bravo_sendEmail({
          to: foundUser.email,
          subject: "Your Abanise Verification Code",
          html: renderOtpTemplateHtml({
            name: `${foundUser.firstName} ${foundUser.lastName}`,
            otp,
            expiryMinutes: 15,
          }),
        });

        return res.status(403).json({
          success: true,
          message: "Email not verified. Verification code re-sent.",
        });
      }

      // Compare password
      const match = await bcrypt.compare(pwd, foundUser.password);
      if (!match) {
        return res.status(401).json({ message: "Invalid email or password" });
      }

      /* ---------- One device at a time ---------- */
      if (hasActiveSession(foundUser) && !isSameDevice(req, foundUser, deviceId)) {
        // Step 2 (optional): the user asks for a code to sign the other device out
        if (requestResetCode) {
          const code = String(crypto.randomInt(100000, 1000000));
          foundUser.sessionResetToken = code;
          foundUser.sessionResetExpires = new Date(Date.now() + RESET_CODE_MINUTES * 60 * 1000);
          await foundUser.save();

          await bravo_sendEmail({
            to: foundUser.email,
            subject: "Sign out your other device",
            html: renderOtpTemplateHtml({
              name: `${foundUser.firstName} ${foundUser.lastName}`,
              otp: code,
              expiryMinutes: RESET_CODE_MINUTES,
            }),
          });

          return res.status(200).json({
            success: true,
            code: "RESET_CODE_SENT",
            message: "A code was sent to your email. Enter it to sign out the other device.",
          });
        }

        // Step 3: the code from the email lets this device take over
        const codeOk =
          resetCode &&
          foundUser.sessionResetToken &&
          foundUser.sessionResetToken === String(resetCode) &&
          foundUser.sessionResetExpires > new Date();

        if (!codeOk) {
          // Step 1: blocked
          return res.status(409).json({
            success: false,
            code: "SESSION_EXISTS",
            message:
              "You are already logged in on another device or website. Log out there first, or use the email code to sign it out.",
          });
        }

        // Code accepted: the old session is replaced below
        foundUser.sessionResetToken = undefined;
        foundUser.sessionResetExpires = undefined;
      }

      const roles = Object.values(foundUser.role);

      // Access token (short lived)
      const accessToken = jwt.sign(
        { UserInfo: { id: foundUser._id, roles } },
        process.env.ACCESS_TOKEN_SECRETY,
        { expiresIn: "1h" }
      );

      // Refresh token (2 years)
      const refreshToken = jwt.sign(
        { id: foundUser._id },
        process.env.REFRESH_TOKEN_SECRETY,
        { expiresIn: REFRESH_EXPIRES_IN }
      );

      // Save the session in the DB
      foundUser.refreshToken = refreshToken;
      foundUser.sessionDeviceId = deviceId || "";
      foundUser.lastLogin = new Date();
      await foundUser.save();

      // HTTP-only cookie, 2 years
      setRefreshCookie(res, refreshToken);

      // NOTE: refreshToken is still included in foundUser because I cannot see whether
      // the Tauri app reads it from this response (it has no cookie jar).
      return res.status(200).json({ data: safeUser(foundUser) });
    } else if (authProvider === "google") {
      const redirect = req.query.redirect || `${process.env.FRONTEND_BASE_URL}/search`;

      const googleOAuthUrl = "https://accounts.google.com/o/oauth2/v2/auth";
      const params = new URLSearchParams({
        client_id: process.env.GOOGLE_CLIENT_ID,
        redirect_uri: `${process.env.BACKEND_BASE_URL}/auth/google/callback`,
        response_type: "code",
        scope: "email profile",
        access_type: "offline",
        prompt: "consent",
        state: redirect,
      });

      const url = `${googleOAuthUrl}?${params.toString()}`;
      return res.status(200).json({ url });
    }
  } catch (err) {
    console.error("Login error:", err);
    res.status(500).json({ message: "Server error. Please try again." });
  }
};

/* ------------------------------------------------------------------ */
/* Google callback                                                     */
/* ------------------------------------------------------------------ */

export const googleCallback = async (req, res) => {
  try {
    const { code, state } = req.query;

    // AuthService.googleAuth must apply the same one-device rule (see notes)
    const result = await AuthService.googleAuth(code);

    setRefreshCookie(res, result.refreshToken);

    const redirectUrl = state || `${process.env.FRONTEND_BASE_URL}/search`;
    return res.redirect(redirectUrl);
  } catch (error) {
    return res.redirect(
      `${process.env.FRONTEND_BASE_URL}user/?error=${encodeURIComponent(error.code || error.message)}`
    );
  }
};

/* ------------------------------------------------------------------ */
/* Update password                                                     */
/* ------------------------------------------------------------------ */

export const updatePassword = async (req, res) => {
  try {
    const userId = req.user._id;

    const foundUser = await User.findById(userId).exec();

    if (!foundUser) {
      return res.status(404).json({ message: "User not found" });
    }

    const { currentPassword, newPassword } = req.body;

    if (!newPassword) {
      return res.status(400).json({ message: "New password is required" });
    }

    // if user already has a password, verify the old one
    if (foundUser.password) {
      if (!currentPassword) {
        return res.status(400).json({ message: "Current password is required" });
      }

      const isOldPasswordCorrect = await bcrypt.compare(currentPassword, foundUser.password);

      if (!isOldPasswordCorrect) {
        return res.status(401).json({ message: "Incorrect current password" });
      }
    }

    foundUser.password = await bcrypt.hash(newPassword, 10);
    await foundUser.save();

    return res.status(200).json({
      success: true,
      message: "Password reset successful",
    });
  } catch (error) {
    console.error("Password update error:", error);

    return res.status(500).json({
      success: false,
      message: "Server error",
    });
  }
};

/* ------------------------------------------------------------------ */
/* Logout (frees the account for a login on another device)            */
/* ------------------------------------------------------------------ */

export const logout = async (req, res) => {
  try {
    // Browser sends the cookie; the Tauri app has no cookie jar and sends a Bearer token
    const bearer = req.headers.authorization?.startsWith("Bearer ")
      ? req.headers.authorization.split(" ")[1]
      : null;
    const refreshToken = req.cookies?.jwt || bearer;

    if (!refreshToken) {
      return res.sendStatus(204); // No cookie
    }

    const user = await User.findOne({ refreshToken });

    if (user) {
      user.refreshToken = "";
      user.sessionDeviceId = "";
      user.sessionResetToken = undefined;
      user.sessionResetExpires = undefined;
      await user.save();
    }

    res.clearCookie("jwt", refreshCookieOptions);

    return res.status(200).json({
      success: true,
      message: "Logged out successfully",
    });
  } catch (err) {
    console.log(err);

    return res.status(500).json({
      success: false,
      message: "Logout failed",
      error: err.message,
    });
  }
};