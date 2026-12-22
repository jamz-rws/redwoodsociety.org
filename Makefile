.DEFAULT_GOAL := help

.PHONY: help setup deps dev build preview test check format

help:
	@printf '%s\n' \
		'make setup    install dependencies (Node from .nvmrc)' \
		'make dev      site with live reload, http://localhost:5173' \
		'make build    site into build/web, backend into build/server' \
		'make preview  serve build/web' \
		'make test     run tests (needs Docker)' \
		'make check    lint, types, and format' \
		'make format   apply the formatters'

setup: deps

deps:
	@command -v node >/dev/null 2>&1 || { \
		echo "Node is not on PATH. Install the version in .nvmrc (nvm install && nvm use), then run make setup again."; \
		exit 1; \
	}
	@test -f package-lock.json || { \
		echo "package-lock.json is missing. Run npm install and keep the lockfile, then run make setup again."; \
		exit 1; \
	}
	npm ci

dev:
	npm run dev

build:
	npm run build

preview:
	npm run preview

test:
	npm test

check:
	npm run lint

format:
	npm run fix
