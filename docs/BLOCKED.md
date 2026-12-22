# ShipWeekend — Blocked

Nothing is blocked at the moment.

# Needs a manual sign-in by the owner

## B-001 Real GitHub sign-in has not been exercised end to end
The owner added real GitHub OAuth credentials for http://localhost:3000 to `.env` on
2026-12-22. Automated tests keep using the test sign-in and a mocked GitHub API, so the
real flow (redirect to GitHub, callback, token stored in `Account`, live gate check with
the user's token) is only proven once the owner signs in by hand:
`pnpm dev`, open http://localhost:3000/signin, "Continue with GitHub", then open
/settings/profile and check the GitHub experience panel shows real numbers.
The OAuth app's callback URL must be http://localhost:3000/api/auth/callback/github.
See also the secrets note at the top of docs/PROGRESS.md (regenerate the client secret).
