// The token is kept by @simcu/simapi in localStorage under auth.token_name
// (default 'simapi-auth-token'). Reading it directly is what lets a router
// guard decide before any component has mounted.
export const TOKEN_KEY = 'simapi-auth-token'

export function hasToken(): boolean {
  return Boolean(localStorage.getItem(TOKEN_KEY))
}
