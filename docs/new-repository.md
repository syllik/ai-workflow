# Protect a new repository from leaked secrets

Do this before the first commit of a new repository, public or private. `.gitignore` alone is not enough: it does not
apply to a file that is already tracked, and it cannot see a key inside a normal file.

## 1. Copy the template

Copy everything from `templates/repository/`, the hidden files too:

```sh
cp -R templates/repository/. <new repository>/
```

- `.gitignore`: env files, keys, database dumps, saved sessions, local agent files. Add the build folders of the stack.
- `.gitleaks.toml`: the default rules of gitleaks and two more, for a password in a connection string and for a Resend
  key.
- `.github/workflows/secret-scan.yml`: scans every pull request, every push to the default branch and, once a week, the
  whole history. Change `branches: [master]` when the default branch has another name. It also fails when an env file or
  a key file is tracked.

Then make the first commit.

## 2. Turn on the protection on GitHub

- Make `secret-scan` a required check of the default branch. Rulesets on a private repository need a paid plan; without
  one the check is still red, but it does not block the merge.
- On a public repository, turn on secret scanning and push protection. They are free there, and push protection stops a
  known key before it reaches GitHub. An administrator runs:

```sh
gh api -X PATCH repos/<owner>/<repository> \
  -f 'security_and_analysis[secret_scanning][status]=enabled' \
  -f 'security_and_analysis[secret_scanning_push_protection][status]=enabled'
```

## 3. Stop a secret before the commit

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

## When the scan finds something

1. A real secret: revoke it first, then remove it. It was already pushed, so deleting the line is not enough.
2. A placeholder: add an `[[allowlists]]` entry with its exact value and a comment to `.gitleaks.toml`. Never allow a
   whole rule or a whole directory. A `gitleaks:allow` comment has no effect.

A reviewer looks for what the scan does not see:

- a plain-text password in prose, and personal data;
- a key inside an image, a lock file or `node_modules/`: gitleaks skips these files by default;
- a change of `.gitleaks.toml`, `.gitleaksignore` or `secret-scan.yml`: it can switch a finding off, so it is a change
  of the protection.
