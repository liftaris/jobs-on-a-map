// Wrangler generates configured bindings only. Deployed secret names are typed here
// without storing a value or adding the secret to wrangler.jsonc.
interface Env {
  GOOGLE_PLACES_API_KEY?: string
}
