.PHONY: install prepare-assets build iwer-build test lint fmt typecheck checkall checkall-ci pre-commit dev dev-start dev-stop dev-restart preview xr-emu quest-perf model-check concept-check materials-check ui-check promote-check

install:
	bun install --frozen-lockfile

prepare-assets:
	bun run prepare-assets

build:
	bun run build

iwer-build:
	bun run iwer-build

test:
	bun run test

lint:
	bun run lint

fmt:
	bun run fmt

typecheck:
	bun run typecheck

checkall: lint typecheck test concept-check materials-check ui-check promote-check model-check build

checkall-ci: checkall
	gitleaks dir . --redact --no-banner

pre-commit:
	pre-commit run --all-files

dev:
	bun run dev

dev-start: dev

dev-stop:
	bun run dev-stop

dev-restart:
	bun run dev-restart

preview:
	bun run preview

xr-emu: build iwer-build
	bun scripts/xr-emu/p0-smoke.spec.ts
	bun scripts/xr-emu/p1-arena-and-hands.spec.ts
	bun scripts/xr-emu/p2-mvp-loop.spec.ts
	bun scripts/xr-emu/p5-load-test-smoke.spec.ts
	bun scripts/xr-emu/p4-visual-and-audio.spec.ts
	bun scripts/xr-emu/p6-expansion.spec.ts

quest-perf:
	bun scripts/perf-quest.ts

concept-check:
	python3 assets-source/concepts/verify.py

materials-check:
	python3 assets-source/materials/verify.py

ui-check:
	python3 scripts/assets/validate_ui_assets.py

promote-check:
	PYTHONDONTWRITEBYTECODE=1 python3 -m unittest discover -s tests -p test_promote_assets.py -v
	PYTHONDONTWRITEBYTECODE=1 python3 scripts/assets/promote_assets.py --verify

model-check:
	PYTHONDONTWRITEBYTECODE=1 python3 -m unittest discover -s tests -p test_model_check.py -v
	PYTHONDONTWRITEBYTECODE=1 python3 scripts/validate_glbs.py $(MODEL_CHECK_ARGS)
