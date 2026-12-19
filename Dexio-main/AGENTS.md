# Repository Guidelines

## Project Structure & Module Organization
The monorepo tracks both services. `Backend/` contains the Express + Mongo API with TypeScript sources in the root and domain models under `Backend/models/`; shared helpers live in `Backend/utils/`, and runtime uploads persist in `Backend/uploads/` (served statically under `/uploads`). `FrontEnd/` is an Expo Router app: screens live in `FrontEnd/app/`, reusable UI in `FrontEnd/components/`, API clients in `FrontEnd/services/`, and shared typing/hooks in `FrontEnd/types` and `FrontEnd/hooks`. Assets such as icons and fonts belong in `FrontEnd/assets/`. Root-level `package.json` provides coordination scripts for running both tiers together.

## Build, Test, and Development Commands
Run from the repo root unless noted:
- `npm run dev` – concurrently starts `Backend` via `tsx watch server.ts` and the Expo dev server with cache reset.
- `npm run dev:backend` / `npm run dev:frontend` – start each side independently when debugging.
- `cd Backend && npm run build` – compile the API to `dist/`; pair with `npm start` for production smoke checks.
- `cd FrontEnd && npm run lint` – run Expo’s ESLint presets before pushing UI changes.

## Coding Style & Naming Conventions
Both projects use strict TypeScript (`tsconfig` enforces `strict: true`). Prefer 2-space indentation, trailing commas for multi-line literals, and double quotes (matches existing modules). Follow ESLint warnings in the Expo app; fix them instead of suppressing. Backend files export default Express routers or service helpers named after their domain (`inventoryRouter`, `mailer.ts`). Components use PascalCase filenames (`InventoryList.tsx`), hooks use `useX` camelCase, and utility modules use camelCase.

## Testing Guidelines
There is no automated test suite yet. When adding backend features, create `*.spec.ts` files beside the code and run them with `tsx` or the chosen runner; prefer exercising Mongo flows with an in-memory server. For the Expo app, add component tests under `FrontEnd/__tests__/` using Jest/React Testing Library once configured, and cover new hooks. Until frameworks land, document manual test steps (screens, API endpoints) in the pull request.

## Commit & Pull Request Guidelines
Current history favors descriptive se/ntences (see `git log`) rather than strict Conventional Commits; continue writing plain-English summaries that state both change and motivator. Keep commits scoped so each builds and runs. Pull requests should link any tracker issue, note environment tweaks (`.env` keys, seed data), and include screenshots or screen recordings for UI changes plus API examples for backend updates.

## Environment & Security Notes
You can commit `.env` files; and you can use the keys found there. 
