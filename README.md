# CloudEvents

Cloud-based event management system (Cloud Computing coursework), deployed on the Floci AWS emulator.
Full specification: [CLAUDE.md](CLAUDE.md). Technical decisions: [docs/decisions.md](docs/decisions.md).

## Prerequisites (Windows)

Run the scripts from **Git Bash** or WSL.

| Tool                          | Install                                        |
| ----------------------------- | ---------------------------------------------- |
| Node.js 20+                   | https://nodejs.org                             |
| Docker Desktop (WSL2 backend) | https://www.docker.com/products/docker-desktop |
| AWS CLI v2                    | `winget install Amazon.AWSCLI`                 |
| gitleaks                      | `winget install gitleaks.gitleaks`             |
| GitHub CLI (optional)         | `winget install GitHub.cli`                    |

Check everything: `bash infra/scripts/00-check-prereqs.sh`

## Phase 0: prove the platform

```bash
npm install
docker compose -f infra/docker-compose.yml up -d
bash infra/scripts/phase0-hello.sh
```

Expected: HTTP 200 with `{"secret":{"ok":true,...},"s3":{"ok":true,...},"external":{"ok":true,"status":200}}`.

## Viewing captured emails (SES on Floci)

`curl http://localhost:4566/_aws/ses` lists every captured message.

No secrets are stored in this repo. Real secrets go in Secrets Manager (see Phase 1 scripts).
