import { Request, Response } from "express";
import { AuthService } from "../services/auth.service";
import { SessionService } from "../services/session.service";
import {
  REFRESH_COOKIE,
  clearRefreshCookie,
  setRefreshCookie,
} from "../utils/refreshCookie";

export class AuthController {
  private authService = new AuthService();
  private sessionService = new SessionService();

  private startDeviceSession = async (
    req: Request,
    res: Response,
    refreshToken: string,
  ) => {
    await this.sessionService.revokeSession(req.cookies?.[REFRESH_COOKIE]);
    setRefreshCookie(res, refreshToken);
  };

  register = async (req: Request, res: Response) => {
    const { firstName, lastName, email, password } = req.body;

    if (!firstName || !lastName || !email || !password) {
      return res.status(400).json({
        error: "First name, last name, email, and password are required.",
      });
    }

    try {
      const { user, accessToken, refreshToken } =
        await this.authService.registerUser(
          { firstName, lastName, email, password },
          req.get("user-agent"),
        );

      await this.startDeviceSession(req, res, refreshToken);
      return res.status(201).json({ user, accessToken });
    } catch (error) {
      if (error instanceof Error && error.message === "USER_ALREADY_EXISTS") {
        return res
          .status(409)
          .json({ error: "An account with this email already exists." });
      }

      console.error("Register error:", error);
      return res.status(500).json({ error: "Internal server error." });
    }
  };

  login = async (req: Request, res: Response) => {
    const { email, password } = req.body;

    if (!email || !password) {
      return res
        .status(400)
        .json({ error: "Email and password are required." });
    }

    try {
      const { user, accessToken, refreshToken } =
        await this.authService.loginUser(
          email,
          password,
          req.get("user-agent"),
        );

      await this.startDeviceSession(req, res, refreshToken);
      return res.status(200).json({ user, accessToken });
    } catch (error) {
      if (error instanceof Error && error.message === "INVALID_CREDENTIALS") {
        return res.status(401).json({ error: "Incorrect email or password." });
      }

      console.error("Login error:", error);
      return res.status(500).json({ error: "Internal server error." });
    }
  };

  refresh = async (req: Request, res: Response) => {
    res.set("Cache-Control", "no-store");

    const token = req.cookies?.[REFRESH_COOKIE];

    if (!token) {
      return res.status(401).json({ error: "No active session." });
    }

    try {
      const { user, accessToken, refreshToken } =
        await this.sessionService.refreshSession(token);

      setRefreshCookie(res, refreshToken);
      return res.status(200).json({ user, accessToken });
    } catch (error) {
      if (error instanceof Error && error.message === "INVALID_REFRESH_TOKEN") {
        clearRefreshCookie(res);
        return res
          .status(401)
          .json({ error: "Session expired. Please log in again." });
      }

      console.error("Refresh error:", error);
      return res.status(500).json({ error: "Internal server error." });
    }
  };

  logout = async (req: Request, res: Response) => {
    try {
      await this.sessionService.revokeSession(req.cookies?.[REFRESH_COOKIE]);
    } catch (error) {
      console.error("Logout error:", error);
    }

    clearRefreshCookie(res);
    return res.status(204).send();
  };

  forgotPassword = async (req: Request, res: Response) => {
    const { email } = req.body;

    if (!email) {
      return res.status(400).json({ error: "Email address is required." });
    }

    try {
      await this.authService.forgotPassword(email);

      return res.status(200).json({
        message: "A reset password link was sent at the email address.",
      });
    } catch (error) {
      console.error("Forgot-password error:", error);
      return res.status(500).json({ error: "Internal server error." });
    }
  };

  resetPassword = async (req: Request, res: Response) => {
    const { token, newPassword } = req.body;

    if (!token || !newPassword) {
      return res
        .status(400)
        .json({ error: "The token and the new password are required." });
    }

    try {
      await this.authService.resetPassword(token, newPassword);

      return res.status(200).json({ message: "Password reset successfully." });
    } catch (error) {
      if (error instanceof Error && error.message === "USER_NOT_FOUND") {
        return res.status(404).json({ error: "User not found." });
      }

      if (error instanceof Error && error.message === "INVALID_TOKEN") {
        return res
          .status(401)
          .json({ error: "Password reset link is invalid or expired." });
      }

      console.error("Reset password error:", error);
      return res.status(500).json({ error: "Internal server error." });
    }
  };
}
