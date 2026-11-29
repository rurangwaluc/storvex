import axios from "axios";
import {
  isSubscriptionBlockedError,
  toastSubscriptionBlockedError,
} from "../utils/subscriptionError";

const DEFAULT_API_BASE_URL = "/api";

function cleanString(value) {
  const s = String(value || "").trim();
  return s || "";
}

function normalizeApiBaseUrl(value) {
  const cleanValue = (
    cleanString(value) || DEFAULT_API_BASE_URL
  ).replace(/\/+$/, "");

  if (
    cleanValue === "/api" ||
    cleanValue.toLowerCase().endsWith("/api")
  ) {
    return cleanValue;
  }

  return `${cleanValue}/api`;
}

const developmentApiBaseUrl =
  process.env.NODE_ENV === "development"
    ? process.env.NEXT_PUBLIC_API_BASE_URL
    : "";

export const API_BASE_URL = normalizeApiBaseUrl(
  developmentApiBaseUrl || DEFAULT_API_BASE_URL,
);

const ACTIVE_BRANCH_KEY = "storvex_active_branch_id";

const LEGACY_ACTIVE_BRANCH_KEYS = [
  "storvex_activeBranchId",
  "activeBranchId",
  "branchId",
];

const ME_CACHE_KEYS = ["storvex_me_cache_v2", "storvex_me_cache"];

const apiClient = axios.create({
  baseURL: API_BASE_URL,
  withCredentials: false,
});

export function buildApiUrl(path = "") {
  const cleanPath = String(path || "").replace(/^\/+/, "");
  return cleanPath ? `${API_BASE_URL}/${cleanPath}` : API_BASE_URL;
}

function normalizeRequestPath(path) {
  const value = String(path || "").trim();

  if (!value || /^https?:\/\//i.test(value)) {
    return value;
  }

  if (
    API_BASE_URL.toLowerCase().endsWith("/api") &&
    value.toLowerCase().startsWith("/api/")
  ) {
    return value.slice(4);
  }

  return value;
}

function getToken() {
  return localStorage.getItem("tenantToken") || localStorage.getItem("token") || "";
}

function safeJsonParse(value) {
  if (!value) return null;

  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
}


function getOnboardingToken() {
  try {
    const onboardingState = safeJsonParse(
      localStorage.getItem("storvex_onboarding"),
    );

    return (
      cleanString(onboardingState?.onboardingToken) ||
      cleanString(
        localStorage.getItem("storvex_onboardingToken"),
      )
    );
  } catch {
    return "";
  }
}

function requestAlreadyHasOnboardingToken(headers) {
  if (!headers) return false;

  return Boolean(
    headers["x-storvex-onboarding-token"] ||
      headers["X-Storvex-Onboarding-Token"],
  );
}

function isOnboardingRequest(path) {
  const value = String(path || "");

  return (
    value.includes("/auth/signup/") ||
    value.includes("/auth/otp/") ||
    value.includes("/auth/owner-payment") ||
    value.includes("/auth/confirm-signup")
  );
}

function readStorageValue(key) {
  return (
    cleanString(localStorage.getItem(key)) ||
    cleanString(sessionStorage.getItem(key)) ||
    ""
  );
}

function readBranchIdFromMeCache() {
  for (const key of ME_CACHE_KEYS) {
    const raw = localStorage.getItem(key) || sessionStorage.getItem(key);
    const parsed = safeJsonParse(raw);

    if (!parsed) continue;

    const direct =
      cleanString(parsed?.user?.activeBranchId) ||
      cleanString(parsed?.user?.branchId) ||
      cleanString(parsed?.branchAccess?.activeBranchId) ||
      cleanString(parsed?.activeBranch?.id) ||
      cleanString(parsed?.defaultBranch?.id) ||
      cleanString(parsed?.mainBranch?.id);

    if (direct) return direct;

    const firstAllowed = Array.isArray(parsed?.user?.allowedBranchIds)
      ? cleanString(parsed.user.allowedBranchIds[0])
      : "";

    if (firstAllowed) return firstAllowed;

    const firstBranch = Array.isArray(parsed?.branches)
      ? cleanString(parsed.branches[0]?.id)
      : "";

    if (firstBranch) return firstBranch;
  }

  return "";
}

export function getActiveBranchId() {
  const canonical = readStorageValue(ACTIVE_BRANCH_KEY);

  if (canonical) {
    return canonical;
  }

  for (const key of LEGACY_ACTIVE_BRANCH_KEYS) {
    const value = readStorageValue(key);

    if (!value) continue;

    setActiveBranchId(value);
    return value;
  }

  return readBranchIdFromMeCache();
}

export function setActiveBranchId(branchId) {
  const cleanBranchId = cleanString(branchId);

  if (!cleanBranchId) {
    clearActiveBranchId();
    return;
  }

  localStorage.setItem(ACTIVE_BRANCH_KEY, cleanBranchId);

  for (const key of LEGACY_ACTIVE_BRANCH_KEYS) {
    localStorage.removeItem(key);
    sessionStorage.removeItem(key);
  }
}

export function clearActiveBranchId() {
  const keys = [
    ACTIVE_BRANCH_KEY,
    ...LEGACY_ACTIVE_BRANCH_KEYS,
  ];

  for (const key of keys) {
    localStorage.removeItem(key);
    sessionStorage.removeItem(key);
  }
}

function requestAlreadyHasBranchHeader(headers) {
  if (!headers) return false;

  return Boolean(
    headers["x-branch-id"] ||
      headers["X-Branch-Id"] ||
      headers["x_branch_id"] ||
      headers["X_Branch_Id"],
  );
}

function clearAuthStorage() {
  localStorage.removeItem("tenantToken");
  localStorage.removeItem("token");
  localStorage.removeItem("userRole");
  localStorage.removeItem("tenantId");
  localStorage.removeItem("userId");

  sessionStorage.removeItem("storvex_me_cache_v2");
  sessionStorage.removeItem("storvex_me_cache");

  clearActiveBranchId();
}

apiClient.interceptors.request.use(
  (config) => {
    config.url = normalizeRequestPath(config.url);

    const token = getToken();

    config.headers = config.headers || {};

    if (token) {
      config.headers.Authorization = `Bearer ${token}`;
    }

    const onboardingToken = getOnboardingToken();

    if (
      onboardingToken &&
      isOnboardingRequest(config.url) &&
      !requestAlreadyHasOnboardingToken(config.headers)
    ) {
      config.headers["x-storvex-onboarding-token"] =
        onboardingToken;
    }

    const activeBranchId = getActiveBranchId();

    if (activeBranchId && !requestAlreadyHasBranchHeader(config.headers)) {
      config.headers["x-branch-id"] = activeBranchId;
    }

    return config;
  },
  (error) => Promise.reject(error),
);

apiClient.interceptors.response.use(
  (response) => response,
  (error) => {
    if (isSubscriptionBlockedError(error)) {
      toastSubscriptionBlockedError(error, {
        toastId: "subscription-blocked",
      });
    }

    // A 401 from an unrelated/unauthenticated request must not sign out
    // a successfully logged-in Owner. Invalidate only the same token that
    // was actually sent on a request and explicitly rejected as invalid.
    // This also prevents a stale in-flight response from clearing a newer login.
    if (error?.response?.status === 401) {
      const code = String(error?.response?.data?.code || "");
      const header = error?.config?.headers?.Authorization ||
        error?.config?.headers?.authorization || "";
      const sent = String(header).match(/^Bearer (\S+)$/)?.[1] || "";
      const current = getToken();
      if (
        sent &&
        sent === current &&
        ["AUTH_TOKEN_INVALID", "AUTH_TOKEN_CLAIMS_INVALID", "AUTH_USER_NOT_FOUND"].includes(code)
      ) {
        clearAuthStorage();
      }
    }

    return Promise.reject(error);
  },
);

function buildRequestConfig(path, options = {}) {
  const headers = {
    ...(options.headers || {}),
  };

  const optionBranchId =
    cleanString(options.branchId) ||
    cleanString(options.activeBranchId) ||
    cleanString(options.query?.branchId);

  if (optionBranchId && !requestAlreadyHasBranchHeader(headers)) {
    headers["x-branch-id"] = optionBranchId;
  }

  const config = {
    url: path,
    method: String(options.method || "GET").toLowerCase(),
    headers,
    params: options.query ? { ...options.query } : undefined,
    // Explicit opt-in only: account-session endpoints require their HttpOnly cookie.
    withCredentials: options.withCredentials === true,
  };

  if (options.body !== undefined && options.body !== null) {
    if (typeof options.body === "string") {
      try {
        config.data = JSON.parse(options.body);
      } catch {
        config.data = options.body;
      }
    } else {
      config.data = options.body;
    }
  }

  if (options.responseType) {
    config.responseType = options.responseType;
  }

  if (options.signal) {
    config.signal = options.signal;
  }

  return config;
}

export async function apiFetch(path, options = {}) {
  try {
    const res = await apiClient.request(buildRequestConfig(path, options));
    return res.data;
  } catch (error) {
    const message =
      error?.response?.data?.message || error?.message || "Request failed";

    const err = new Error(message);
    err.response = error?.response;
    err.status = error?.response?.status;
    err.code = error?.response?.data?.code || error?.code || null;
    err.data = error?.response?.data || null;

    throw err;
  }
}

export default apiClient;