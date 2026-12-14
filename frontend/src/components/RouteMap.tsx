import { Fragment, useEffect } from "react";
import { CircleMarker, MapContainer, Polyline, Popup, TileLayer, useMap } from "react-leaflet";
import "leaflet/dist/leaflet.css";
import type { Checkpoint, RouteOption, RiskLevel } from "../types";

interface RouteMapProps {
  routes: RouteOption[];
  recommendedRouteId: string | null;
  selectedRouteId: string;
  selectedHour: number;
  onSelectRoute: (routeId: string) => void;
}

const ROUTE_COLORS = ["#FA4860", "#008081", "#55748F"];
const RISK_COLORS: Record<RiskLevel, string> = {
  Low: "#42b883",
  Moderate: "#e5bd4a",
  High: "#f08c45",
  Severe: "#e95959",
  "No Travel": "#be3144",
  Unavailable: "#8491a3",
};

function FitRoutes({ routes }: { routes: RouteOption[] }) {
  const map = useMap();
  useEffect(() => {
    const points = routes.flatMap((route) => route.geometry.map(([longitude, latitude]) => [latitude, longitude] as [number, number]));
    if (points.length > 1) {
      map.fitBounds(points, { padding: [32, 32], maxZoom: 8 });
    } else if (points.length === 1) {
      map.setView(points[0], 6);
    }
  }, [map, routes]);
  return null;
}

function checkpointRisk(checkpoint: Checkpoint, selectedHour: number): RiskLevel {
  return checkpoint.forecast.find((hour) => hour.offset_hours === selectedHour)?.risk_level
    ?? checkpoint.weather_at_eta.risk_level;
}

export default function RouteMap({
  routes,
  recommendedRouteId,
  selectedRouteId,
  selectedHour,
  onSelectRoute,
}: RouteMapProps) {
  const selected = routes.find((route) => route.id === selectedRouteId);
  const mapCenter: [number, number] = selected?.geometry[0]
    ? [selected.geometry[0][1], selected.geometry[0][0]]
    : [39.5, -98.35];

  return (
    <MapContainer center={mapCenter} zoom={4} scrollWheelZoom className="route-map">
      <TileLayer
        attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
        url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
      />
      <FitRoutes routes={routes} />
      {routes.map((route, routeIndex) => {
        const isSelected = route.id === selectedRouteId;
        const color = ROUTE_COLORS[routeIndex % ROUTE_COLORS.length];
        const line = route.geometry.map(([longitude, latitude]) => [latitude, longitude] as [number, number]);
        return (
          <Fragment key={route.id}>
            <Polyline
              positions={line}
              pathOptions={{
                color: isSelected ? color : "#8290a1",
                weight: isSelected ? 6 : 3,
                opacity: isSelected ? 0.9 : 0.48,
              }}
              eventHandlers={{ click: () => onSelectRoute(route.id) }}
            />
            {route.checkpoints.map((checkpoint, index) => {
              const [longitude, latitude] = checkpoint.coordinates;
              const risk = checkpointRisk(checkpoint, selectedHour);
              return (
                <Fragment key={`${route.id}-${index}`}>
                  {isSelected && (
                    <CircleMarker
                      center={[latitude, longitude]}
                      radius={18}
                      pathOptions={{
                        color: RISK_COLORS[risk],
                        fillColor: RISK_COLORS[risk],
                        fillOpacity: 0.18,
                        weight: 0,
                      }}
                    />
                  )}
                  <CircleMarker
                    center={[latitude, longitude]}
                    radius={isSelected ? 6 : 4}
                    pathOptions={{
                      color: RISK_COLORS[risk],
                      fillColor: RISK_COLORS[risk],
                      fillOpacity: isSelected ? 0.94 : 0.38,
                      weight: isSelected ? 2 : 1,
                    }}
                    eventHandlers={{ click: () => onSelectRoute(route.id) }}
                  >
                    <Popup>
                      <strong>{route.id === recommendedRouteId ? "Recommended route" : "Route checkpoint"}</strong>
                      <br />
                      {checkpoint.distance_miles.toFixed(1)} mi from origin
                      <br />
                      ETA: {new Date(checkpoint.eta).toLocaleString()}
                      <br />
                      Selected forecast risk: {risk}
                      <br />
                      ETA risk: {checkpoint.weather_at_eta.risk_level}
                    </Popup>
                  </CircleMarker>
                </Fragment>
              );
            })}
          </Fragment>
        );
      })}
    </MapContainer>
  );
}
