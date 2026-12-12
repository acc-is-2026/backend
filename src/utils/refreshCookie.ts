import { CookieOptions, Response } from "express";
import { SESSION_TTL_MS } from "../services/session.service";

export const REFRESH_COOKIE = "refresh_token";

const baseOptions: CookieOptions = {
  httpOnly: true,
  secure: process.env.NODE_ENV === "production",
  sameSite: "lax",
  path: "/api/auth",
};

export const setRefreshCookie = (res: Response, token: string) =>
  res.cookie(REFRESH_COOKIE, token, { ...baseOptions, maxAge: SESSION_TTL_MS });

export const clearRefreshCookie = (res: Response) =>
  res.clearCookie(REFRESH_COOKIE, baseOptions);
