# Convenience targets. Everything here also works as plain npm / python commands (see CONTRIBUTING.md).
.PHONY: help install test test-node test-python typecheck build web clean

PYTHON ?= python3
VENV := python/.venv

help:
	@echo "make install     install Node dependencies (npm ci) and the Python venv"
	@echo "make test        typecheck + all Node tests + builds + Python tests (offline, no key)"
	@echo "make test-node   Node tests only (same as npm test)"
	@echo "make test-python Python reference tests only"
	@echo "make build       build engine, web app and API (dry run)"
	@echo "make web         serve the web app at http://127.0.0.1:4173"
	@echo "make clean       remove build output, node_modules and the venv"

install: node_modules $(VENV)

node_modules: package-lock.json
	npm ci
	@touch node_modules

$(VENV): python/requirements.txt
	$(PYTHON) -m venv $(VENV)
	$(VENV)/bin/pip install --quiet -r python/requirements.txt
	@touch $(VENV)

test: typecheck test-node build test-python

test-node: node_modules
	npm test

test-python: $(VENV)
	cd python && .venv/bin/pytest -q

typecheck: node_modules
	npm run typecheck

build: node_modules
	npm run build

web: node_modules
	npm run web

clean:
	rm -rf node_modules */node_modules engine/dist web/dist api/dist api/.wrangler $(VENV) out
	rm -f engine/src/generated.ts engine/src/validate.generated.*
