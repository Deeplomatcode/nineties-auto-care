# Build Diary — Nineties Auto Care (AWS Amplify Your Ideas)

## 8 Dec 2026 — Stage 1: tools ready

- Updated AWS CLI 2.31.37 → 2.43.4 (new `amplifygen3` commands now available).

- Node v26.6.0 and npm 11.18.0 already met requirements.

- Installed the Amplify skill with `aws agent-toolkit add-skill --skill-name aws-amplify` (installed to Kiro, Claude Code and others).

- Restarted Kiro; the agent loaded `aws-amplify` and confirmed it supports Amplify Gen 3 (hosting, Postgres, auth, row-level security).

- Fixed the project folder: it had been created as one folder named "Projects:nineties-auto-care"; moved to ~/Projects/nineties-auto-care.

- Lesson: a "/" typed in a Finder folder name becomes ":" in Terminal.

## 8 Dec 2026 — Stages 2–3

- Stage 2: separate AWS account for the competition inside my AWS Organization; IAM Identity Center user, Admins group and AdministratorAccess permission set; CLI profile via SSO (no long-lived access keys); default region eu-west-1. Budget alert pending (new account not yet in billing data).

- Stage 3: public GitHub repo created by the Kiro agent (Apache-2.0, Node .gitignore); build evidence screenshots kept local-only until reviewed.

Evidence (local, docs/build-evidence/): 01-amplify-skill-installed, 02-kiro-confirms-amplify-skill, 03-kiro-creates-repo.

## 10 Dec 2026 — Stage 5

- $10/month budget alert created inside the competition account (management-account route was blocked by a billing-view access error).

- Uptime check: GitHub Actions every 15 min (curl only, no third-party actions, read-only permissions), URL held in a repo variable so production is a one-line change later. First run passed.
