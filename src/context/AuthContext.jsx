import React, { createContext, useContext, useState, useEffect } from "react";
import { api, logger } from "../apiClient";
import { flushActiveDraftBoundary } from "../drafts/draftBoundary";
import { loginWithOverloadRetry } from "../loginOverloadRetry";

const missingProviderResult = {
  success: false,
  error: "Authentication is not available. Please reload the page."
};

const AuthContext = createContext({
  isAuthenticated: false,
  user: null,
  loading: false,
  login: async () => missingProviderResult,
  register: async () => missingProviderResult,
  resendVerification: async () => missingProviderResult,
  logout: () => {}
});

export function AuthProvider({ children }) {
  const [isAuthenticated, setIsAuthenticated] = useState(false);
  const [user, setUser] = useState(null); // { username, role }
  const [loading, setLoading] = useState(true);

  const normalizeRole = (role) => {
    const normalized = String(role || "").trim().toUpperCase();
    return normalized.startsWith("ROLE_") ? normalized.substring(5) : normalized;
  };

  // Helper to decode JWT without verifying signature (for offline fallback)
  const decodeJwt = (token) => {
    try {
      const [, payload] = token.split(".");
      const json = JSON.parse(atob(payload));
      const username = json.sub || json.username || json.user || null;
      const role = normalizeRole(json.role);
      const id = typeof json.uid === "string" && json.uid.trim() ? json.uid.trim() : null;
      if (username && role) return { username, role, id };
    } catch {
      return null;
    }
    return null;
  };

  // Secure token validation function with proper state management
  const validateToken = async (token) => {
    try {
      const response = await api.auth.validateToken();
      const userData = response.data;
      const decoded = decodeJwt(token);
      const userObj = {
        username: userData.username,
        role: normalizeRole(userData.role),
        id: (typeof userData.id === "string" && userData.id.trim()) ? userData.id.trim() : (decoded?.id || null),
      };
      setUser(userObj);
      setIsAuthenticated(true);
      return { success: true, user: userObj };
    } catch (error) {
      // Only clear token for explicit auth failures
      if (error.response?.status === 401 || error.response?.status === 403) {
        localStorage.removeItem("jwtToken");
        setIsAuthenticated(false);
        setUser(null);
        return { success: false, reason: 'invalid' };
      }
      // For other errors, try local decode fallback
      const decoded = decodeJwt(token);
      if (decoded) {
        setUser(decoded);
        setIsAuthenticated(true);
        return { success: true, user: decoded, offline: true };
      }
      return { success: false, reason: 'decode_failed' };
    }
  };

  useEffect(() => {
    // Check for JWT token and validate it with server
    const token = localStorage.getItem("jwtToken");
    if (token) {
      validateToken(token)
        .catch((err) => logger.warn('Token validation error during init:', err.message))
        .finally(() => setLoading(false));
    } else {
      setLoading(false);
    }
  }, []);

  // Real login function — bounded retries only for 429/503 overload (never 401).
  const login = async (username, password) => {
    try {
      logger.info("Attempting login", username);
      const response = await loginWithOverloadRetry(
        () => api.auth.login({ username, password })
      );

      let data = response.data;
      if (data.token) {
        localStorage.setItem("jwtToken", data.token);
        setIsAuthenticated(true);
        const normalizedRole = normalizeRole(data.role);
        const decoded = decodeJwt(data.token);
        const userObj = { username, role: normalizedRole, id: decoded?.id || null };
        setUser(userObj);
        return { success: true, token: data.token, role: normalizedRole };
      } else {
        localStorage.removeItem("jwtToken");
        setIsAuthenticated(false);
        setUser(null);
        return { success: false, error: "No token received" };
      }
    } catch (err) {
      localStorage.removeItem("jwtToken");
      setIsAuthenticated(false);
      setUser(null);
      const errorText = err.response?.data?.error || err.response?.data?.message || err.message || "Login failed";
      return { success: false, error: errorText };
    }
  };

  // Real register function
  const register = async (username, email, password) => {
    try {
      logger.info("Attempting register", username, email);
      const body = { username, email, password };

      const response = await api.auth.register(body);

      let data = response.data;
      if (data.token) {
        localStorage.setItem("jwtToken", data.token);
        setIsAuthenticated(true);
        const normalizedRole = normalizeRole(data.role);
        const decoded = decodeJwt(data.token);
        const userObj = { username, role: normalizedRole, id: decoded?.id || null };
        setUser(userObj);
        return { success: true, token: data.token, role: normalizedRole };
      } else if (data.message) {
        return { success: true, message: data.message, emailSent: data.emailSent ?? true };
      } else {
        localStorage.removeItem("jwtToken");
        setIsAuthenticated(false);
        setUser(null);
        return { success: false, error: "No token received" };
      }
    } catch (err) {
      localStorage.removeItem("jwtToken");
      setIsAuthenticated(false);
      setUser(null);
      const errorText = err.response?.data?.error || err.response?.data?.message || err.message || "Registration failed";
      return { success: false, error: errorText };
    }
  };

  const resendVerification = async (usernameOrEmail) => {
    try {
      logger.info("Attempting resend verification", usernameOrEmail);
      const response = await api.auth.resendVerification({ usernameOrEmail });

      let data = response.data;
      return { success: true, message: data.message || "Verification email resent.", emailSent: data.emailSent ?? true };
    } catch (err) {
      const errorText = err.response?.data?.error || err.response?.data?.message || err.message || "Resend verification failed";
      return { success: false, error: errorText };
    }
  };

  const logout = () => {
    flushActiveDraftBoundary({ keepalive: true });
    setIsAuthenticated(false);
    setUser(null);
    localStorage.removeItem("jwtToken");
    localStorage.removeItem("token");
    if (typeof sessionStorage !== "undefined") {
      sessionStorage.removeItem("jwtToken");
      sessionStorage.removeItem("token");
    }
  };

  return (
    <AuthContext.Provider value={{ isAuthenticated, user, loading, login, register, resendVerification, logout }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  return useContext(AuthContext);
}
