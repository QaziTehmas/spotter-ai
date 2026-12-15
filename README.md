# Spotter — Weather-Aware Truck Routing

Spotter is a React + TypeScript frontend backed by Django. It compares available driving routes using hourly weather forecasts, estimated checkpoint arrival times, and the assessment's load-sensitive wind rules.

<p align="center">
  <img src="frontend/public/spotter-mark.svg" alt="Spotter logo" width="64" />
</p>

> **Safety notice:** Spotter is an assessment/demo tool, not certified truck navigation or an official road-safety service. Weather and ETAs are estimates. Always check official road and weather advisories.

## Contents

- [Features](#features)
- [How a trip is processed](#how-a-trip-is-processed)
- [Risk and recommendation rules](#risk-and-recommendation-rules)
- [Technology and external services](#technology-and-external-services)
- [Requirements](#requirements)
- [Local setup](#local-setup)
- [Configuration](#configuration)
- [HTTP API](#http-api)
- [Deployment (Render + Vercel)](#deployment-render--vercel)
- [Validation](#validation)
- [Troubleshooting](#troubleshooting)
- [Limitations](#limitations)
- [Project structure](#project-structure)
- [Assessment media](#assessment-media)

## Features

- Origin and destination inputs with server-backed location suggestions.
- Departure date/time, load weight in pounds, and configurable 10-, 25-, or 50-mile checkpoint spacing.
- Up to three alternative driving routes when the routing provider can return them.
- Weather values and risk at each route checkpoint, based on the truck's estimated arrival time.
- Route cards with distance, duration, recommendation status, average risk, and risk-mile summaries.
- A lazy-loaded Leaflet map with route lines, checkpoint risk markers, ETA popups, and a 0–48-hour forecast slider.
- Scrollable checkpoint details with a sticky header and route-summary footer.
- A backend status indicator with a manual health check and bounded retry for sleeping free-tier services.
- Clear handling of invalid input, provider errors, and missing forecast data. Missing weather is not classified as safe.

## How a trip is processed

1. The frontend validates the trip form and sends a JSON request to Django.
2. Django validates the locations, timezone-aware departure, load weight, and checkpoint interval.
3. HeiGIT's OpenRouteService-compatible endpoints geocode the locations and request up to three `driving-car` routes.
4. Each route geometry is sampled at the chosen mile interval, including its start and end points.
5. A checkpoint ETA is estimated from the route's total duration and the checkpoint's proportional progress along its geometry. Hourly forecast data is matched to the nearest hour (rounded at the half-hour).
6. Open-Meteo forecast values are converted to mph and inches per hour, then classified using the weather and load rules below.
7. The backend summarizes risk by route segment and ranks fully forecasted, non-No-Travel routes. The frontend displays those results and lets the user explore forecast risk at each hour from departure through +48 hours.

The backend does not persist trip plans. Location, route, and forecast data are sent to the corresponding external providers to fulfill requests.

## Risk and recommendation rules

The highest applicable risk among wind, rain, snow, and the load adjustment is used for each checkpoint.

| Condition | Low | Moderate | High | Severe | No Travel |
|---|---:|---:|---:|---:|---:|
| Wind | `<25 mph` | `25–<35 mph` | `35–<45 mph` | `45–<55 mph` | `≥55 mph` |
| Rain | `<0.10 in/hr` | `0.10–<0.25` | `0.25–<0.50` | `0.50–≤1.00` | `>1.00` |
| Snow | `<0.5 in/hr` | `0.5–<1.0` | `1.0–<2.0` | `2.0–≤3.0` | `>3.0` |

Load adjustments:

- Wind at **55 mph or greater** is No Travel for any load.
- Wind from **45 to under 55 mph** is No Travel when load weight is greater than **30,000 lb**.
- Wind from **35 to under 45 mph** is Severe when load weight is greater than **40,000 lb**.

Routes are ordered by:

1. Fewest Severe-or-worse miles (No Travel miles are included in this measure).
2. Fewest High-risk miles.
3. Lowest distance-weighted average risk.
4. Shortest provider-reported travel time.

Routes with any No Travel miles are not recommended. If every complete route contains No Travel conditions, Spotter explains that no route is safe to recommend. Incomplete ETA-weather coverage also prevents a recommendation.

## Technology and external services

| Purpose | Technology/service | Notes |
|---|---|---|
| Frontend | React, TypeScript, Vite | Plain CSS; no Tailwind or shadcn dependency is required. |
| Backend | Django | JSON endpoints under `/api/`. |
| Geocoding and routing | HeiGIT OpenRouteService-compatible API | Key is used by Django; routing profile is `driving-car`. |
| Weather | Open-Meteo | Hourly wind, rain, and snowfall; public endpoint has usage limits and terms. |
| Map | React-Leaflet / Leaflet and OpenStreetMap tiles | Keep attribution and follow the tile usage policy. |

The backend reads `OPENROUTESERVICE_API_KEY`; do not put provider keys in frontend variables. Check each provider's current quotas and terms before public or commercial use.

## Requirements

- Node.js 18 or newer and npm.
- Python 3.10 or newer.
- An OpenRouteService/HeiGIT API key for geocoding and routing.
- Internet access to reach the routing, geocoding, weather, and map-tile services.

Open-Meteo's public endpoint does not require an API key for its supported non-commercial use. Its availability, limits, and terms may change.

## Local setup

Run the backend and frontend in separate terminals from the project root.

### Windows PowerShell — backend

```powershell
Set-Location .\backend
if (-not (Test-Path .env)) { Copy-Item .env.example .env }
if (-not (Test-Path .venv)) { py -m venv .venv }
.\.venv\Scripts\Activate.ps1
python -m pip install -r requirements.txt
```

Edit `backend\.env` and set `OPENROUTESERVICE_API_KEY`. The example file has a development-only secret and `DJANGO_DEBUG=true`; do not use those development values in production.

Start Django:

```powershell
python manage.py runserver 127.0.0.1:8000
```

If PowerShell blocks virtual-environment activation, use the interpreter directly:

```powershell
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
.\.venv\Scripts\python.exe manage.py runserver 127.0.0.1:8000
```

### Windows PowerShell — frontend

In another terminal:

```powershell
Set-Location .\frontend
if (-not (Test-Path .env)) { Copy-Item .env.example .env }
npm install
npm run dev
```

Open the Vite URL printed in the terminal (normally `http://localhost:5173`). The frontend's default API URL is `http://127.0.0.1:8000/api`.

### macOS/Linux

Backend, from the project root:

```bash
cd backend
cp -n .env.example .env
python3 -m venv .venv
source .venv/bin/activate
python -m pip install -r requirements.txt
# Add OPENROUTESERVICE_API_KEY to .env, then:
python manage.py runserver 127.0.0.1:8000
```

Frontend, in a second terminal:

```bash
cd frontend
cp -n .env.example .env
npm install
npm run dev
```

## Configuration

The backend loads `backend/.env` on startup. Environment variables supplied by the hosting platform take precedence over values in that file. Do not commit `.env` or paste secret values into issue trackers or public logs.

### Backend variables

| Variable | Required? | Purpose/default |
|---|---|---|
| `OPENROUTESERVICE_API_KEY` | Yes for geocoding/routing | Provider key; keep server-side. |
| `DJANGO_SECRET_KEY` | Required when `DJANGO_DEBUG=false` | Django signing secret. The example value is for local development only. |
| `DJANGO_DEBUG` | No | Defaults to `false` in settings; `.env.example` explicitly enables it for local development. |
| `DJANGO_ALLOWED_HOSTS` | Set for deployment | Comma-separated hostnames, without scheme. Defaults to `127.0.0.1,localhost`. |
| `FRONTEND_ORIGINS` | Set for deployment | Comma-separated frontend origins, including `https://`. Defaults to local Vite origins. |
| `OPENROUTESERVICE_API_URL` | No | Defaults to `https://api.heigit.org`. |
| `OPEN_METEO_API_URL` | No | Defaults to `https://api.open-meteo.com/v1/forecast`. |

### Frontend variable

| Variable | Purpose/default |
|---|---|
| `VITE_API_BASE_URL` | Django API base URL; defaults to `http://127.0.0.1:8000/api`. For production, set it to `https://<backend-host>/api` when building the frontend. |

Only public configuration such as the API base URL belongs in frontend environment variables. Any `VITE_*` value is bundled into browser code.

## HTTP API

All endpoints are under `/api/`.

| Method | Path | Purpose |
|---|---|---|
| `GET` | `/api/health/` | Confirms Django is responding. Does not check upstream providers. |
| `GET` | `/api/locations/?q=<text>` | Returns address suggestions for search text of at least three characters. |
| `POST` | `/api/plan/` | Validates a trip, requests routes and forecasts, and returns route/checkpoint summaries. |

Example request to `/api/plan/`:

```json
{
  "origin": "Seattle, WA",
  "destination": "Tacoma, WA",
  "departure_time": "2026-12-20T09:00:00-08:00",
  "load_weight_lb": 30000,
  "checkpoint_interval_miles": 25
}
```

`departure_time` must be a future ISO 8601 timestamp that includes a timezone. `load_weight_lb` must be between 0 and 100,000; the checkpoint interval must be 10, 25, or 50.

The trip response includes the normalized trip inputs, available routes, route geometry, checkpoint coordinates and ETAs, ETA weather/risk, hourly forecast samples, route summaries, recommendation status, and a note if fewer than three routes are available. Provider failures are returned as actionable errors; upstream failures may result in HTTP 502.

## Deployment (Render + Vercel)

Deploy the backend on **Render** first, then deploy the frontend on **Vercel**. Use the actual service hostnames in the settings below.

### Backend: Django Web Service (Render)

Create a Render Web Service:

- Root directory: `backend`
- Build command: `pip install -r requirements.txt`
- Start command: `gunicorn config.wsgi:application --bind 0.0.0.0:$PORT`
- Health check path: `/api/health/`

Set these environment variables in the Render dashboard:

```text
DJANGO_DEBUG=false
DJANGO_SECRET_KEY=<generated-long-random-secret>
DJANGO_ALLOWED_HOSTS=<backend-hostname>
FRONTEND_ORIGINS=https://<your-vercel-app>.vercel.app
OPENROUTESERVICE_API_KEY=<provider-key>
```

Do not include `https://` in `DJANGO_ALLOWED_HOSTS`; include it in `FRONTEND_ORIGINS`. Never use the development secret or enable Django debug mode on a public service.

### Frontend: React Static Site (Vercel)

Import the repository in Vercel and configure:

- Framework Preset: `Vite`
- Root Directory: `frontend`
- Build Command: `npm run build`
- Output Directory: `dist`
- Environment Variable: `VITE_API_BASE_URL=https://<backend-hostname>/api`

After deploying to Vercel, update `FRONTEND_ORIGINS` on Render to your exact Vercel origin (for example `https://your-app.vercel.app`, with no trailing slash) and redeploy/restart the Render backend. The status indicator calls the health endpoint and can retry for up to two minutes to wake a sleeping free-tier backend. A successful health check confirms Django availability only; it does not guarantee that routing, geocoding, or weather providers are healthy.

## Validation

From `backend`, with the virtual environment active:

```powershell
python manage.py check
python manage.py test routing
```

From `frontend`:

```powershell
npm run build
```

The frontend build runs the TypeScript compiler before producing production assets. There is no separate frontend test script configured.

## Troubleshooting

| Symptom | Checks |
|---|---|
| Backend status says unavailable | Start Django locally, confirm `/api/health/` responds, or use **Wake backend** on the hosted app. For Render free tier, allow time for cold start. |
| Location suggestions fail | Confirm the backend is reachable, `OPENROUTESERVICE_API_KEY` is set in the backend environment, and the provider is available. |
| Trip request returns 400 | Check that both locations are non-empty, the departure is future-dated with a timezone, load is 0–100,000 lb, and the interval is 10/25/50. |
| Trip request returns 502 | Check backend logs and provider status/key/quota. A 502 indicates the backend could not complete an upstream provider request. |
| Browser reports a CORS error | Set `FRONTEND_ORIGINS` to the exact frontend origin (scheme and hostname, no trailing slash) and restart the backend. |
| Forecast risk is Unavailable | The requested ETA/hour may be outside the provider's forecast range, or a weather sample may be missing. Spotter intentionally does not treat unknown weather as Low risk. |
| Fewer than three routes appear | Some trips exceed the routing provider's alternative-route limits. Spotter explains when it falls back to the primary route or receives fewer usable alternatives. |

## Limitations

- The routing profile is `driving-car`; it is not a truck-routing profile and may not account for height, weight, hazmat, bridge, or other truck-specific restrictions.
- Three alternatives cannot be guaranteed for every origin/destination. Provider limits can result in one or fewer usable routes, and Spotter discloses this rather than fabricating alternatives.
- ETAs are estimates based on route progress and total provider duration, not turn-by-turn traffic or vehicle-specific speed.
- Weather forecasts are hourly and have a limited horizon (Open-Meteo requests up to seven days). The 0–48-hour slider can show unavailable data when its selected time is outside returned coverage.
- The map risk visualization uses colored checkpoint markers/halos; it is not a meteorological radar or a continuous, high-resolution weather raster.
- Public provider quotas, service terms, and uptime may change. The OpenStreetMap public tile server is capacity-limited; follow its usage policy and retain attribution.

## Project structure

```text
backend/
  config/                 Django settings and URL configuration
  routing/
    risk.py               Weather classification and route scoring
    services.py           Geocoding, routing, checkpoint, and forecast services
    views.py              Health, autocomplete, and trip-planning endpoints
    tests.py              Focused backend tests
  .env.example            Safe local environment template
frontend/
  public/spotter-mark.svg Logo and favicon
  src/
    App.tsx               Trip form, results, route summaries, and forecast controls
    api.ts                Frontend-to-Django API client
    components/
      BackendStatus.tsx   Backend availability and wake control
      RouteMap.tsx        Lazy-loaded Leaflet route map
      ui/                 Reusable UI components
    styles.css            Responsive app styling
  .env.example            Frontend API URL template
ASSESSMENT_REQUIREMENTS.md
PROJECT_PLAN.md
IMPLEMENTATION_AND_FREE_API_OPTIONS.md
```

## Assessment media

No application screenshots or walkthrough video are included in this workspace. Add genuine screenshots under a documentation/assets folder and link them here after capturing them. The assessment also asks for a 5–10 minute Loom walkthrough; record and add its share link when available. Do not present a placeholder URL as a completed deliverable.
