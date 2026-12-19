/**
 * Builds the Easy Auth sign-in URL and preserves the in-app return location.
 */
export function signInUrl(returnPath = "/"): string {
  const query = new URLSearchParams({
    post_login_redirect_uri: returnPath
  });
  return `/.auth/login/aad?${query.toString()}`;
}
