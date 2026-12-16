import { apiErrorInfo, localizedApiError } from "./apiError";

// A rejected credential submission is not an expired authenticated session.
// Keep the shared API diagnostics unchanged for every other error and endpoint.
export const loginErrorMessage = (error: unknown): string =>
  apiErrorInfo(error).status === 401
    ? "نام کاربری یا رمز عبور اشتباه است."
    : localizedApiError(error);
