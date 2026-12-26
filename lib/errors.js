// A failure the user should see, tagged with one of the ErrorKind values the view understands:
// "not_logged_in" | "blocked" | "network" | "unexpected_shape" | "org_ambiguous" | "no_org"
// | "account_mismatch" (ChatGPT answered for a different account than the one signed in).
export class QuotaError extends Error {
  constructor(kind, message) {
    super(message);
    this.name = "QuotaError";
    this.kind = kind;
  }
}
