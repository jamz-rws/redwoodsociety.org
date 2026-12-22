# Redwood Society

The public site for the Redwood Society, and the accounts behind it. The site is a static React app, prerendered to HTML with one file per page. A small Node server handles accounts at `/trpc`, with Postgres behind it. Both are served from our own server.

## Develop

Node is the version in `.nvmrc`. With [nvm](https://github.com/nvm-sh/nvm): `nvm install`.

```sh
make setup    # npm ci
make dev      # http://localhost:5173
make build    # static files in build/web, backend in build/server
make test     # needs Docker, for a throwaway Postgres
make check    # lint, types, format
```

`make` with no target lists these.

`make dev` is enough for the public page. The account pages also need a Postgres of your own and the backend, in a second terminal. [src/README.md](src/README.md) says how. See [AGENTS.md](AGENTS.md) for the full architecture, auth model, security invariants, and repo conventions.

## Deploy

Merge to `main`. The server's repo, [jamz-rws/iac](https://github.com/jamz-rws/iac), looks for new commits here every 15 minutes, builds them, and puts them live. There is nothing to run.

## Layout

| Path        | What it is                              |
| ----------- | --------------------------------------- |
| `AGENTS.md` | Architecture, auth model, and standards |
| `web/`      | The site                                |
| `src/`      | Backend for accounts                    |
| `db/`       | Tables and migrations                   |
| `etc/`      | Server deployment, stub                 |

The code is [MIT-0](LICENSE).
