# Protect a new repository from leaked secrets

A secret must be stopped before the push. After the push it is on GitHub and has to be revoked, so there is no check of
pull requests here (owner decision, 2026-12-28).

## 1. Once per machine: a hook before each commit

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

## 2. Copy the template before the first commit

```sh
cp -R templates/repository/. <new repository>/
```

- `.gitignore`: env files, keys, database dumps, saved sessions, local agent files. Add the build folders of the stack.
  It does not apply to a file that is already tracked, so it comes before the first commit.
- `.gitleaks.toml`: the default rules of gitleaks and two more, for a password in a connection string and for a Resend
  key. The hook reads it.

## 3. A public repository: push protection

Secret scanning and push protection are free there. GitHub then refuses a push with a known key. An administrator runs:

```sh
gh api -X PATCH repos/<owner>/<repository> \
  -f 'security_and_analysis[secret_scanning][status]=enabled' \
  -f 'security_and_analysis[secret_scanning_push_protection][status]=enabled'
```

## When the hook stops a commit

1. A real secret: remove it from the file and keep it outside the repository. If it was ever pushed, revoke it first.
2. A placeholder: add an `[[allowlists]]` entry with its exact value and a comment to `.gitleaks.toml`. Never allow a
   whole rule or a whole directory. A `gitleaks:allow` comment has no effect.

The hook does not see a plain-text password in prose, personal data, or a key inside an image, a lock file or
`node_modules/`.
