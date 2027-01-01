# Set up a new repository

The order for any project on GitHub, before the first product code: organization, repository, CI, rules, test pull
request. "Owner" is the person with admin rights, "agent" prepares files and pull requests. Menu paths start at
**Settings** of the organization or of the repository. Commands marked (admin) need the owner's login.

How syllik repositories look (description, topics, README, files): [repository-standard.md](repository-standard.md).
For a repository of `syllik`, the programs `create` and `apply` do the settings of steps 2 to 4, by the rules in
[`global/core.md`](../global/core.md). There step 5 is done once, when the programs are tried; later `check` reads the live
rules.

## 1. Organization, once

A project in a personal account skips this part.

| Set | Who | Check |
| --- | --- | --- |
| Two owners: **People**, **Change role** | owner | `gh api 'orgs/<org>/members?role=admin' --jq length` gives 2 or more |
| Second factor without SMS: **Authentication security**, "Require two-factor authentication for everyone in your organization" and "Only allow secure two-factor methods". People without it lose access, so tell them first | owner | `gh api 'orgs/<org>/members?filter=2fa_insecure' --jq length` and the same with `2fa_disabled` give 0 (admin) |
| **Member privileges**: base permission Read; members may not change visibility, delete or transfer repositories | owner | [command 1](#commands-for-the-organization) |
| Write access through a team: repository **Collaborators & teams**, **Add teams**, role Write. Nobody except the owners gets Admin | owner | `gh api orgs/<org>/teams/<team>/repos --jq '.[] \| [.name, .role_name]'` |
| Plan: private repositories need GitHub Team or higher for rulesets, environments and organization secrets | owner | `gh api orgs/<org> --jq .plan.name` (admin) |
| Actions spending limit: **Billing & Licensing**, **Budgets and alerts**, a budget for Actions with "Stop usage when budget limit is reached" | owner | the budget is in the list on the same page |
| Default security for new repositories: **Advanced Security**, **Configurations**, two custom configurations. Public: Dependabot alerts, secret scanning, push protection. Private and internal: Dependabot alerts only; Secret Protection and Code Security are paid there. Choose each under "Use as default for newly created repositories" | owner | `gh api orgs/<org>/code-security/configurations/defaults` (admin) |
| Tokens and Apps: **Personal access tokens**, **Settings**: block classic tokens, approve fine-grained ones, set a maximum lifetime. **Member privileges**: clear "Allow repository admins to install GitHub Apps for their repositories" | owner | the same pages |
| **Actions**, **General**: only selected actions (your own, GitHub's and a list), "Require actions to be pinned to a full-length commit SHA", read-only `GITHUB_TOKEN`, Actions may not create or approve pull requests | owner | [command 2](#commands-for-the-organization) |
| Agents open pull requests under a GitHub App, not under a maintainer's login, so that a person can approve them. **Developer settings**, **GitHub Apps**, "Only on this account", only the permissions they need, no Administration. Example: [the agents' App of ChipIn](https://github.com/ChipIn-one/.github/blob/master/docs/workflow/tokens.md#the-agents-app) | owner | `gh pr view <number> --json author` shows the App |
| Common branch, tag and push rules: **Repository**, **Rulesets**, content as in [step 4](#4-rules). If the plan has no organization rulesets, set them in each repository | owner | the list of rulesets on the same page |
| Public `.github` repository: `SECURITY.md` (how to report a vulnerability in private) next to the issue forms in `.github/ISSUE_TEMPLATE/`. Repositories without their own files use these | agent; owner merges | "New issue" in a repository without its own forms shows them; its **Security** page shows the policy |

### Commands for the organization

Run by the owner. They need the scope `admin:org`: `gh auth refresh -s admin:org` before, `gh auth refresh -r admin:org` after.
Without it the answers are empty or an error.

```sh
# 1: expect read, false, false, true
gh api orgs/<org> --jq '.default_repository_permission, .members_can_change_repo_visibility,
  .members_can_delete_repositories, .two_factor_requirement_enabled'
# 2: expect selected, true, then read, false
gh api orgs/<org>/actions/permissions --jq '.allowed_actions, .sha_pinning_required'
gh api orgs/<org>/actions/permissions/workflow --jq '.default_workflow_permissions, .can_approve_pull_request_reviews'
```

## 2. Repository, before the first commit

| Set | Who | Check |
| --- | --- | --- |
| License and the repository itself ([README](../README.md), "Create a project") | owner chooses, agent adds the file | `LICENSE` or a rights notice is there before any project content |
| Secrets are stopped before the push: 2.1 to 2.4 below | each developer: 2.1; agent: 2.2; owner: 2.3 | the `.env` test in [step 5](#5-test-pull-request) |
| `AGENTS.md` with the paths where a human decides: 2.5 below | agent; owner confirms the list | the list names real paths of this repository |

A secret must be stopped before the push. After the push it is on GitHub and has to be revoked, so there is no secret
scan in pull requests and no required check for it (owner decision, 2026-12-28).

### 2.1 Once per machine: a hook before each commit

One pre-commit hook for the whole machine covers every repository without hooks of its own. A repository that sets its
own `core.hooksPath`, as husky does, does not use it and needs its own step.

```sh
brew install gitleaks
mkdir -p ~/.config/git/hooks
cat > ~/.config/git/hooks/pre-commit <<'HOOK'
#!/bin/sh
command -v gitleaks >/dev/null 2>&1 || { echo "gitleaks is not installed: brew install gitleaks" >&2; exit 1; }
exec gitleaks git --pre-commit --staged --redact --no-banner --ignore-gitleaks-allow
HOOK
chmod +x ~/.config/git/hooks/pre-commit
git config --global core.hooksPath '~/.config/git/hooks'
```

With this setting git no longer runs hooks from `.git/hooks`. Check first that no repository on the machine needs them.
An agent that works on another machine does not have this hook.

### 2.2 Copy the template

```sh
cp -R templates/repository/. <new repository>/
```

- `.gitignore`: env files, keys, database dumps, saved sessions, local agent files. Add the build folders of the stack.
  It does not apply to a file that is already tracked, so it comes before the first commit.
- `.gitleaks.toml`: the default rules of gitleaks and two more, for a password in a connection string and for a Resend
  key. The hook reads it.

### 2.3 A public repository: push protection

Secret scanning and push protection are free there. GitHub then refuses a push with a known key. The owner runs:

```sh
gh api -X PATCH repos/<owner>/<repository> \
  -f 'security_and_analysis[secret_scanning][status]=enabled' \
  -f 'security_and_analysis[secret_scanning_push_protection][status]=enabled'
```

### 2.4 When the hook stops a commit

1. A real secret: remove it from the file and keep it outside the repository. If it was ever pushed, revoke it first.
2. A placeholder: add an `[[allowlists]]` entry with its exact value and a comment to `.gitleaks.toml`. Never allow a
   whole rule or a whole directory. A `gitleaks:allow` comment has no effect.

The hook does not see a plain-text password in prose, personal data, or a key inside an image, a lock file or
`node_modules/`.

### 2.5 Paths where a human decides

Put this list into `AGENTS.md` and replace the examples with the paths of the repository:

```md
## A human decides

An agent may propose a change to these paths. It never approves or merges one.

- CI: `.github/`
- Agent rules: `AGENTS.md`, `CLAUDE.md`, `.ai/`
- Dependencies: the package manifest and the lock file
- Deploy: deploy scripts, infrastructure, environment configuration
- Sign-in: authentication, sessions, permissions
- Money: payments, prices, balances
- Migrations: database schema and data
```

## 3. CI

| Set | Who | Check |
| --- | --- | --- |
| One final check that always runs: the job below. The workflow has no `paths` filter, because a required check that never starts blocks the merge | agent | a pull request that changes only a document also gets the check |
| Actions pinned to a full commit SHA; `permissions: contents: read` at the top of each workflow | agent | `grep -rn 'uses:' .github/workflows` shows no tag or branch, except for a reusable workflow |
| CI runs once and is green. A check can become required only after a successful run in the last seven days | agent | `gh run list --limit 1` |
| **Environments** `staging` and `production`: each has its own secrets, and "Deployment branches" allows only the default branch | owner; agent names them in the deploy jobs | `gh secret list --env production`; `gh api repos/<owner>/<repository>/environments/production/deployment-branch-policies --jq '.branch_policies[].name'` gives only the default branch |
| Sign-in to a cloud service with short-lived [OIDC](https://docs.github.com/en/actions/concepts/security/openid-connect) keys, where the service supports them. The deploy job gets `id-token: write`; the cloud role accepts only this repository and environment | owner: cloud role; agent: workflow | `gh secret list` and `gh secret list --env production` show no permanent key of that service |

```yaml
  ci:
    if: always()
    needs: [lint, test, e2e] # every other job of the workflow
    runs-on: ubuntu-latest
    steps:
      - env:
          NEEDS: ${{ toJSON(needs) }}
        # Only e2e may be skipped on purpose. A failed, cancelled or otherwise skipped job fails the check.
        run: |
          jq -e 'to_entries | all(.value.result == "success"
            or (.key == "e2e" and .value.result == "skipped"))' <<< "$NEEDS"
```

Without `if: always()` the job is skipped when another job fails, and GitHub counts a skipped job as passed.

## 4. Rules

The owner sets them in **Rulesets**, enforcement Active, bypass list empty. One exception: GitHub does not let an author
approve their own pull request, so an owner who works alone gets a bypass entry "For pull requests only". It
covers the whole ruleset, a red check too, so the owner looks at the checks before the merge. Agents never use it.

Personal repositories of syllik are different: agents work there under the owner's login, and a bypass would be theirs
too. So [`standard.yaml`](../standard.yaml) asks for 0 approvals and no bypass: nobody merges with a red check. In step 5
do the try with a failing test without the approval: the merge is `BLOCKED`, and after the repair it is allowed.

| Ruleset | Rules | Check |
| --- | --- | --- |
| Default branch | Require a pull request with 1 approval; "Dismiss stale pull request approvals when new commits are pushed"; require the final check of step 3; block force pushes; restrict deletions | `gh api repos/<owner>/<repository>/rules/branches/<branch> --jq '.[].type'` gives `pull_request`, `required_status_checks`, `non_fast_forward`, `deletion` |
| Only people merge, a second ruleset for the default branch, set in each repository and not for the organization, active only after [step 5](#5-test-pull-request) | Restrict updates; the bypass list has only the people who may merge. The agents' App is not on it | an agent's pull request with all checks green is still `BLOCKED` for the App: `gh pr view <number> --json mergeStateStatus` with its login |
| Release tags, such as `v*` | Restrict updates, restrict deletions, block force pushes | `gh api repos/<owner>/<repository>/rulesets --jq '.[] \| [.name, .target, .enforcement]'` |
| Pushes, private repositories only | Restrict file paths and extensions: env files, private keys, keystores; restrict file size. Allow example env files | the same command shows the target `push` |

## 5. Test pull request

Do it in a fresh clone, before the first product code and before the ruleset "Only people merge" is active: that ruleset
refuses everything and would hide a missing rule. The owner does the pushes, the agent opens the pull request. If a push
goes through, stop and repair the rule first.

| Try | Expected |
| --- | --- |
| Direct push: `git commit --allow-empty -m test && git push origin HEAD:<branch>` | GitHub refuses it. Then `git reset --hard origin/<branch>` |
| Force push: `git commit --amend --allow-empty -m test && git push --force origin HEAD:<branch>` | GitHub refuses it and names the force push. Then the same reset |
| A pull request with a failing test, approved by the owner | the merge is blocked by the check: `gh pr checks <number> --required` shows the final check as failed, `gh pr view <number> --json mergeStateStatus,reviewDecision` gives `BLOCKED` and `APPROVED` |
| A new commit that repairs the test | the check is green, but the approval is gone: `BLOCKED` and `REVIEW_REQUIRED` |
| `.env`, on the machine only: `echo "TEST_KEY=ghp_$(openssl rand -hex 18)" > .env && git add .env` | git refuses: the file is ignored |
| The same file by force: `git add -f .env && git commit -m test` | the hook refuses the commit. Then `git rm --cached -f .env && rm .env` |

Do not push the `.env` file: this test is of `.gitignore` and the hook, not of a pull request. If the commit goes
through, undo it with `git reset --soft HEAD~1` and repair the hook. Close the test pull request without a merge and
delete its branch. Then the owner activates "Only people merge".

A ChipIn repository also follows the [ChipIn onboarding](https://github.com/ChipIn-one/.github/blob/master/docs/workflow/onboarding.md).

Now the product code can start. If a step of this list did not work, correct the list.
