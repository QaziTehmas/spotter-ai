import { lazy, Suspense, useMemo, useState } from "react";
import type { FormEvent } from "react";
import {
  AlertTriangle,
  ArrowDown,
  Check,
  Clock3,
  Cloud,
  MapPin,
  Navigation,
  Route as RouteIcon,
  ShieldCheck,
  Weight,
  Wind,
} from "lucide-react";
import { planTrip } from "./api";
import AddressAutocomplete from "./components/AddressAutocomplete";
import BackendStatus from "./components/BackendStatus";
import DateTimePicker from "./components/DateTimePicker";
import FixedHeaderFooterTable from "./components/ui/fixed-header-footer-table";
import type { RouteOption, RiskLevel, TripPlan } from "./types";

const RouteMap = lazy(() => import("./components/RouteMap"));

const RISK_CLASS: Record<RiskLevel, string> = {
  Low: "risk-low",
  Moderate: "risk-moderate",
  High: "risk-high",
  Severe: "risk-severe",
  "No Travel": "risk-no-travel",
  Unavailable: "risk-unavailable",
};

function defaultDepartureValue(): Date {
  const departure = new Date(Date.now() + 300000);
  departure.setMinutes(Math.ceil(departure.getMinutes() / 5) * 5, 0, 0);
  return departure;
}

function formatDuration(seconds: number): string {
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.round((seconds % 3600) / 60);
  return hours ? `${hours} hr ${minutes} min` : `${minutes} min`;
}

function currentForecastRisk(route: RouteOption, hour: number): RiskLevel {
  const values = route.checkpoints.map((checkpoint) =>
    checkpoint.forecast.find((item) => item.offset_hours === hour)?.risk_level
      ?? checkpoint.weather_at_eta.risk_level,
  );
  const knownRisks = values.filter((risk) => risk !== "Unavailable");
  if (knownRisks.length === 0) return "Unavailable";

  const order: RiskLevel[] = ["Low", "Moderate", "High", "Severe", "No Travel"];
  const highestKnownRisk = knownRisks.reduce((highest, risk) => (
    order.indexOf(risk) > order.indexOf(highest) ? risk : highest
  ), "Low");
  return highestKnownRisk === "Low" && knownRisks.length !== values.length
    ? "Unavailable"
    : highestKnownRisk;
}

function RouteCard({
  route,
  index,
  isRecommended,
  isSelected,
  selectedHour,
  onSelect,
}: {
  route: RouteOption;
  index: number;
  isRecommended: boolean;
  isSelected: boolean;
  selectedHour: number;
  onSelect: () => void;
}) {
  const risk = currentForecastRisk(route, selectedHour);
  const colors = ["#FA4860", "#008081", "#55748F"];
  return (
    <button
      type="button"
      className={`route-card ${isSelected ? "is-selected" : ""}`}
      onClick={onSelect}
      aria-pressed={isSelected}
    >
      <span className="route-card-top">
        <span className="route-name">
          <span className="route-dot" style={{ backgroundColor: colors[index % colors.length] }} />
          Route {index + 1}
        </span>
        {isRecommended && <span className="recommended-badge"><Check size={13} /> Best fit</span>}
      </span>
      <span className="route-stats">
        <span><RouteIcon size={15} /> {route.distance_miles.toFixed(0)} mi</span>
        <span><Clock3 size={15} /> {formatDuration(route.duration_seconds)}</span>
        <span><Cloud size={15} /> {route.summary.average_risk === null ? "—" : `${route.summary.average_risk.toFixed(1)} / 4`} avg</span>
      </span>
      <span className="route-card-bottom">
        <span className={`risk-pill ${RISK_CLASS[risk]}`}><span className="risk-dot" />{risk}</span>
        <span className="route-metric">
          {route.summary.severe_miles.toFixed(0)} severe+ mi
          <span className="metric-divider">·</span>
          {route.summary.no_travel_miles.toFixed(0)} no travel
          <span className="metric-divider">·</span>
          {route.summary.high_miles.toFixed(0)} high
        </span>
      </span>
    </button>
  );
}

function App() {
  const [origin, setOrigin] = useState("");
  const [destination, setDestination] = useState("");
  const [departure, setDeparture] = useState(defaultDepartureValue);
  const [loadWeight, setLoadWeight] = useState("30000");
  const [interval, setInterval] = useState("25");
  const [plan, setPlan] = useState<TripPlan | null>(null);
  const [selectedRouteId, setSelectedRouteId] = useState("");
  const [selectedHour, setSelectedHour] = useState(0);
  const [error, setError] = useState("");
  const [isLoading, setIsLoading] = useState(false);

  const selectedRoute = useMemo(
    () => plan?.routes.find((route) => route.id === selectedRouteId) ?? null,
    [plan, selectedRouteId],
  );

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setPlan(null);
    if (departure.getTime() <= Date.now()) {
      setError("Choose a departure date and time in the future.");
      return;
    }
    setIsLoading(true);
    try {
      const result = await planTrip({
        origin: origin.trim(),
        destination: destination.trim(),
        departure_time: new Date(departure).toISOString(),
        load_weight_lb: Number(loadWeight),
        checkpoint_interval_miles: Number(interval),
      });
      setPlan(result);
      setSelectedRouteId(result.recommended_route_id ?? result.routes[0]?.id ?? "");
      setSelectedHour(0);
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Trip planning failed.");
    } finally {
      setIsLoading(false);
    }
  }

  const forecastTime = plan
    ? new Date(new Date(plan.departure_time).getTime() + selectedHour * 3600000)
    : null;
  const selectedForecastRisk = selectedRoute
    ? currentForecastRisk(selectedRoute, selectedHour)
    : null;

  return (
    <main className="app-shell">
      <header className="topbar">
        <a className="brand" href="/" aria-label="Spotter home">
          <img className="brand-mark" src="/spotter-mark.svg" alt="" />
          <span>spotter</span>
        </a>
        <div className="topbar-trailing">
          <span className="topbar-context">Weather route planner</span>
          <BackendStatus />
        </div>
      </header>

      <section className="intro">
        <div className="eyebrow"><span className="eyebrow-line" /> WEATHER-AWARE ROUTING</div>
        <h1>Know the road <span>ahead.</span></h1>
        <p>Choose a route with the forecast and your load in mind.</p>
      </section>

      <section className="planner-panel" aria-label="Trip planner">
        <form className="trip-form" onSubmit={handleSubmit}>
          <div className="field location-field">
            <label className="field-label" htmlFor="origin-location"><MapPin size={15} /> Origin</label>
            <AddressAutocomplete
              id="origin-location"
              value={origin}
              onChange={setOrigin}
              placeholder="City, state or address"
            />
          </div>
          <span className="direction-connector" aria-hidden="true"><ArrowDown size={16} /></span>
          <div className="field location-field">
            <label className="field-label" htmlFor="destination-location"><Navigation size={15} /> Destination</label>
            <AddressAutocomplete
              id="destination-location"
              value={destination}
              onChange={setDestination}
              placeholder="City, state or address"
            />
          </div>
          <div className="field-row">
            <div className="field">
              <span className="field-label"><Clock3 size={15} /> Departure</span>
              <DateTimePicker value={departure} minDate={new Date()} onChange={setDeparture} />
            </div>
            <label className="field">
              <span className="field-label"><Weight size={15} /> Load weight · lb</span>
              <input type="number" value={loadWeight} onChange={(event) => setLoadWeight(event.target.value)} min="0" max="100000" step="1" required />
            </label>
          </div>
          <div className="form-footer">
            <label className="interval-control">
              Checkpoints
              <select value={interval} onChange={(event) => setInterval(event.target.value)}>
                <option value="10">Every 10 miles</option>
                <option value="25">Every 25 miles</option>
                <option value="50">Every 50 miles</option>
              </select>
            </label>
            <button type="submit" className="plan-button" disabled={isLoading}>
              {isLoading ? <span className="spinner" /> : <Navigation size={17} />}
              {isLoading ? "Comparing routes" : "Compare routes"}
            </button>
          </div>
        </form>
        <div className="panel-aside">
          <div className="aside-icon"><ShieldCheck size={22} /></div>
          <div>
            <strong>Weather at arrival.</strong>
            <p>See conditions at each checkpoint when your truck is expected to arrive.</p>
          </div>
          <div className="aside-rule"><span /> NO-TRAVEL THRESHOLDS ENFORCED</div>
        </div>
      </section>

      {error && (
        <div className="error-banner" role="alert">
          <AlertTriangle size={18} />
          <span>{error}</span>
        </div>
      )}

      {plan && (
        <section className="results-section" aria-live="polite">
          <div className="section-heading">
            <div>
              <div className="eyebrow"><span className="eyebrow-line" /> YOUR ROUTE OPTIONS</div>
              <h2>{plan.origin} <span className="heading-arrow">→</span> {plan.destination}</h2>
            </div>
            {plan.recommendation_status === "ready" && (
              <div className="recommendation-callout"><Check size={16} /> Lowest-risk route by ETA forecast selected</div>
            )}
          </div>
          <div className="results-content">
          {plan.route_alternatives_note && <div className="notice-banner">{plan.route_alternatives_note}</div>}
          {plan.recommendation_status === "incomplete_forecast" && (
            <div className="notice-banner warning-banner">
              Forecast coverage is incomplete, so no route is labeled safe or recommended. Review the unavailable checkpoints.
            </div>
          )}
          {plan.recommendation_status === "no_safe_route" && (
            <div className="notice-banner warning-banner">
              Every fully forecasted route includes No Travel conditions. No route is recommended; review official road and weather advisories.
            </div>
          )}

          {selectedRoute && (
            <section
              className={`safety-summary safety-${plan.recommendation_status}`}
              aria-label="Selected route safety summary"
              aria-live="polite"
            >
              <div className="safety-summary-copy">
                <span className="safety-summary-icon">
                  {plan.recommendation_status === "ready" ? <ShieldCheck size={21} /> : <AlertTriangle size={21} />}
                </span>
                <div>
                  <div className="safety-summary-kicker">
                    {plan.recommended_route_id === selectedRoute.id ? "RECOMMENDED ROUTE" : "SELECTED ROUTE"}
                  </div>
                  <h3>
                    {plan.recommendation_status === "incomplete_forecast"
                      ? "Weather coverage incomplete"
                      : plan.recommendation_status === "no_safe_route"
                        ? "No route is safe to recommend"
                        : plan.recommended_route_id === selectedRoute.id
                          ? "Lowest-risk route selected"
                          : `Route ${plan.routes.findIndex((route) => route.id === selectedRoute.id) + 1}`}
                  </h3>
                  <p>
                    {plan.recommendation_status === "incomplete_forecast"
                      ? "Unknown segments are excluded from a safety recommendation."
                      : plan.recommendation_status === "no_safe_route"
                        ? "This trip has forecast No Travel conditions. Check official advisories."
                        : "Ranked by severe miles, high-risk miles, average risk, then travel time."}
                  </p>
                </div>
              </div>
              <div className="safety-metrics" aria-label="Route risk metrics">
                <div className="safety-metric safety-metric-severe">
                  <strong>{selectedRoute.summary.severe_miles.toFixed(0)}<small> mi</small></strong>
                  <span>Severe +</span>
                </div>
                <div className="safety-metric safety-metric-no-travel">
                  <strong>{selectedRoute.summary.no_travel_miles.toFixed(0)}<small> mi</small></strong>
                  <span>No Travel</span>
                </div>
                <div className="safety-metric">
                  <strong>{selectedRoute.summary.high_miles.toFixed(0)}<small> mi</small></strong>
                  <span>High risk</span>
                </div>
                <div className="safety-metric">
                  <strong>{selectedRoute.summary.average_risk === null ? "—" : `${selectedRoute.summary.average_risk.toFixed(1)} / 4`}</strong>
                  <span>Average risk</span>
                </div>
              </div>
            </section>
          )}

          <div className="results-grid">
            <div className="route-list">
              <div className="route-list-heading">
                <span>Compare routes</span>
                <span>{plan.routes.length}</span>
              </div>
              {plan.routes.map((route, index) => (
                <RouteCard
                  key={route.id}
                  route={route}
                  index={index}
                  isRecommended={route.id === plan.recommended_route_id}
                  isSelected={route.id === selectedRouteId}
                  selectedHour={selectedHour}
                  onSelect={() => setSelectedRouteId(route.id)}
                />
              ))}
              <div className="ranking-note">
                <ShieldCheck size={15} />
                <span>Ranked by severe-or-worse miles, high-risk miles, average risk, then travel time.</span>
              </div>
            </div>

            <div className="map-panel">
              <div className="map-toolbar">
                <div className="map-toolbar-title"><Cloud size={17} /> Weather along the route</div>
                <div className="map-legend">
                  {(["Low", "Moderate", "High", "Severe", "No Travel"] as RiskLevel[]).map((level) => (
                    <span key={level}><i className={RISK_CLASS[level]} />{level}</span>
                  ))}
                </div>
              </div>
              <div className="map-wrap">
                <Suspense fallback={<div className="map-loading"><span className="spinner" /> Loading interactive map…</div>}>
                  <RouteMap
                    routes={plan.routes}
                    recommendedRouteId={plan.recommended_route_id}
                    selectedRouteId={selectedRouteId}
                    selectedHour={selectedHour}
                    onSelectRoute={setSelectedRouteId}
                  />
                </Suspense>
              </div>
              <div className="forecast-control">
                <div className="forecast-control-heading">
                  <span><Wind size={16} /> Forecast along this route</span>
                  <strong>{forecastTime?.toLocaleString(undefined, { weekday: "short", hour: "numeric", minute: "2-digit" })}</strong>
                </div>
                <input
                  aria-label="Forecast hours from departure"
                  type="range"
                  min="0"
                  max="48"
                  step="1"
                  value={selectedHour}
                  onChange={(event) => setSelectedHour(Number(event.target.value))}
                />
                <div className="slider-labels"><span>Departure · 0h</span><span>+24h</span><span>+48h</span></div>
                {selectedForecastRisk === "Unavailable" && (
                  <p className="forecast-unavailable" role="status">
                    Forecast data is unavailable for one or more checkpoints at this hour. Open-Meteo coverage is limited to 7 days.
                  </p>
                )}
              </div>
            </div>
          </div>

          {selectedRoute && (
            <div className="checkpoint-panel">
              <div className="checkpoint-heading">
                <div>
                  <div className="eyebrow"><span className="eyebrow-line" /> SELECTED ROUTE DETAILS</div>
                  <h3>Route checkpoints <span>· {selectedRoute.checkpoints.length} stops</span></h3>
                </div>
                <div className="checkpoint-summary">
                  <span><Wind size={15} /> {selectedRoute.summary.severe_miles.toFixed(0)} severe-or-worse mi</span>
                  <span><Cloud size={15} /> {selectedRoute.summary.unknown_miles.toFixed(0)} unknown mi</span>
                </div>
              </div>
              <FixedHeaderFooterTable
                caption="Selected route checkpoints"
                header={
                  <tr>
                    <th scope="col">CHECKPOINT</th>
                    <th scope="col">ETA</th>
                    <th scope="col">WIND</th>
                    <th scope="col">RAIN</th>
                    <th scope="col">SNOW</th>
                    <th scope="col">ETA RISK</th>
                    <th scope="col">SLIDER RISK</th>
                  </tr>
                }
                footer={
                  <tr>
                    <td colSpan={2}>Route total</td>
                    <td colSpan={5}>
                      {selectedRoute.distance_miles.toFixed(1)} mi
                      <span className="table-footer-detail">
                        {" · "}{selectedRoute.summary.severe_miles.toFixed(0)} severe+ mi
                        {" · "}{selectedRoute.summary.unknown_miles.toFixed(0)} unknown mi
                      </span>
                    </td>
                  </tr>
                }
              >
                {selectedRoute.checkpoints.map((checkpoint, index) => {
                  const sliderForecast = checkpoint.forecast.find((hour) => hour.offset_hours === selectedHour);
                  const weather = checkpoint.weather_at_eta;
                  return (
                    <tr key={`${checkpoint.distance_miles}-${index}`}>
                      <td>{checkpoint.distance_miles.toFixed(1)} mi</td>
                      <td>{new Date(checkpoint.eta).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}</td>
                      <td>{weather.wind_mph === null ? "—" : `${weather.wind_mph} mph`}</td>
                      <td>{weather.rain_in_hr === null ? "—" : `${weather.rain_in_hr} in/hr`}</td>
                      <td>{weather.snow_in_hr === null ? "—" : `${weather.snow_in_hr} in/hr`}</td>
                      <td><span className={`risk-pill ${RISK_CLASS[weather.risk_level]}`}><span className="risk-dot" />{weather.risk_level}</span></td>
                      <td><span className={`risk-pill ${RISK_CLASS[sliderForecast?.risk_level ?? "Unavailable"]}`}><span className="risk-dot" />{sliderForecast?.risk_level ?? "Unavailable"}</span></td>
                    </tr>
                  );
                })}
              </FixedHeaderFooterTable>
            </div>
          )}
          </div>
        </section>
      )}

      {!plan && !error && (
        <section className="empty-state">
          <div className="empty-icon"><RouteIcon size={23} /></div>
          <div>
            <strong>Weather is part of the route.</strong>
            <p>Enter your trip details to see route alternatives and conditions at each checkpoint.</p>
          </div>
          <div className="empty-features"><span><Cloud size={14} /> Forecast-aware</span><span><Weight size={14} /> Load-adjusted</span><span><Clock3 size={14} /> ETA-based</span></div>
        </section>
      )}

      <footer className="footer-note">
        <span>Weather forecasts and routing are estimates, not a substitute for official road advisories.</span>
        <span>Map data © OpenStreetMap contributors</span>
      </footer>
    </main>
  );
}

export default App;
