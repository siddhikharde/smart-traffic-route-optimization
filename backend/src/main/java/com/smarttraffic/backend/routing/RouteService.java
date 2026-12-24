
package com.smarttraffic.backend.routing;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import com.smarttraffic.backend.TomTomTrafficService;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;

import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.stereotype.Service;
import org.springframework.web.client.RestClient;
import com.smarttraffic.backend.MLPredictionRequest;
import com.smarttraffic.backend.MLPredictionResponse;
import com.smarttraffic.backend.service.MLPredictionService;
import com.smarttraffic.backend.TrafficPredictionRequest;
import java.util.Comparator;

@Service
public class RouteService {

        private final RestClient restClient;
        private final ObjectMapper objectMapper;
        private final MLPredictionService mlPredictionService;
        private final TomTomTrafficService tomTomTrafficService;

        public RouteService(
                        RestClient.Builder builder,
                        ObjectMapper objectMapper,
                        MLPredictionService mlPredictionService,
                        TomTomTrafficService tomTomTrafficService) {

                this.restClient = builder
                                .baseUrl("https://router.project-osrm.org")
                                .defaultHeader(HttpHeaders.ACCEPT_ENCODING, "identity")
                                .defaultHeader(HttpHeaders.ACCEPT,
                                                MediaType.APPLICATION_JSON_VALUE)
                                .build();

                this.objectMapper = objectMapper;
                this.mlPredictionService = mlPredictionService;
                this.tomTomTrafficService = tomTomTrafficService;
        }

        public RouteResponse getRoutes(
                        double originLongitude,
                        double originLatitude,
                        double destinationLongitude,
                        double destinationLatitude,
                        com.smarttraffic.backend.TrafficPredictionRequest trafficRequest) {

                String coordinates = originLongitude + "," + originLatitude + ";"
                                + destinationLongitude + "," + destinationLatitude;

                String uri = "/route/v1/driving/" + coordinates
                                + "?alternatives=3&overview=full&geometries=geojson";

                String response = restClient.get()
                                .uri(uri)
                                .retrieve()
                                .body(String.class);

                try {
                        JsonNode root = objectMapper.readTree(response);

                        RouteResponse routeResponse = new RouteResponse();
                        List<RouteOption> routeOptions = new ArrayList<>();

                        List<JsonNode> candidateRoutes = new ArrayList<>();
                        for (JsonNode route : root.path("routes")) {
                                addUniqueRoute(candidateRoutes, route, 0.0);
                        }

                        // If OSRM returns fewer than 2 routes, probe two slight perpendicular
                        // midpoint detours so users can compare real alternative corridors.
                        if (!candidateRoutes.isEmpty() && candidateRoutes.size() < 2) {
                                double primaryDistance = candidateRoutes.get(0).path("distance").asDouble();
                                List<JsonNode> fallbackRoutes = fetchWaypointAlternatives(
                                                originLongitude,
                                                originLatitude,
                                                destinationLongitude,
                                                destinationLatitude);
                                for (JsonNode altRoute : fallbackRoutes) {
                                        if (candidateRoutes.size() >= 3) {
                                                break;
                                        }
                                        addUniqueRoute(candidateRoutes, altRoute, primaryDistance);
                                }
                        }

                        // Limit to at most 3 unique routes to keep TomTom/ML latency reasonable.
                        if (candidateRoutes.size() > 3) {
                                candidateRoutes = candidateRoutes.subList(0, 3);
                        }

                        for (JsonNode route : candidateRoutes) {
                                RouteOption option = new RouteOption();

                                MLPredictionRequest mlRequest = new MLPredictionRequest();

                                mlRequest.setArea_name(trafficRequest.getAreaName());
                                mlRequest.setRoad_intersection_name(
                                                trafficRequest.getRoadIntersectionName());

                                mlRequest.setTraffic_volume(trafficRequest.getTrafficVolume());
                        JsonNode geometry = route.path("geometry");

double liveSpeed = getAverageRouteSpeed(geometry);

mlRequest.setAverage_speed((int) Math.round(liveSpeed));
option.setLiveSpeedKmph(liveSpeed);

System.out.println(
        "Average live speed for route: " + liveSpeed + " km/h");
                                mlRequest.setIncident_reports(trafficRequest.getIncidentReports());

                                mlRequest.setPublic_transport_usage(
                                                trafficRequest.getPublicTransportUsage());
                                mlRequest.setTraffic_signal_compliance(
                                                trafficRequest.getTrafficSignalCompliance());
                                mlRequest.setParking_usage(trafficRequest.getParkingUsage());
                                mlRequest.setPedestrian_and_cyclist_count(
                                                trafficRequest.getPedestrianAndCyclistCount());

                                mlRequest.setWeather_conditions(trafficRequest.getWeatherConditions());
                                mlRequest.setRoadwork_and_construction_activity(
                                                trafficRequest.getRoadworkAndConstructionActivity());

                                mlRequest.setYear(trafficRequest.getYear());
                                mlRequest.setMonth(trafficRequest.getMonth());
                                mlRequest.setDay(trafficRequest.getDay());
                                mlRequest.setDay_of_week(trafficRequest.getDayOfWeek());
                                System.out.println(
                                                "Roadwork sent to ML: "
                                                                + mlRequest.getRoadwork_and_construction_activity());
                                MLPredictionResponse mlResponse = mlPredictionService.predict(mlRequest);

                                option.setPredictedCongestion(
                                                mlResponse.getPredicted_congestion());

                                option.setCongestionLevel(
                                                mlResponse.getCongestion_level());

                                double distanceMeters = route.path("distance").asDouble();
                                double durationSeconds = route.path("duration").asDouble();

                                double distanceKm = distanceMeters / 1000.0;
                                double baseDurationMinutes = durationSeconds / 60.0;

                                // Estimate travel time using live TomTom speed and ML-predicted congestion.
                                double liveDurationMinutes = liveSpeed > 0
                                                ? (distanceKm / liveSpeed) * 60.0
                                                : baseDurationMinutes;
                                double effectiveBaseMinutes = Math.max(
                                                baseDurationMinutes,
                                                liveDurationMinutes);
                                double clampedCongestion = Math.max(
                                                0.0,
                                                Math.min(100.0, option.getPredictedCongestion()));
                                // Up to +30% extra delay for severe predicted congestion
                                // (kept moderate so live-speed slowdown is not double-counted).
                                double congestionMultiplier = 1.0 + (clampedCongestion / 100.0) * 0.30;
                                double predictedDurationMinutes = effectiveBaseMinutes * congestionMultiplier;
                                double trafficDelayMinutes = Math.max(
                                                0.0,
                                                predictedDurationMinutes - baseDurationMinutes);

                                option.setDistanceKm(distanceKm);
                                option.setDurationMinutes(baseDurationMinutes);
                                option.setPredictedDurationMinutes(predictedDurationMinutes);
                                option.setTrafficDelayMinutes(trafficDelayMinutes);

                                option.setGeometry(
                                                route.path("geometry").toString());

                                routeOptions.add(option);
                        }

                        routeOptions.sort(
                                        Comparator.comparingDouble(RouteOption::getPredictedDurationMinutes)
                                                        .thenComparingDouble(RouteOption::getPredictedCongestion)
                                                        .thenComparingDouble(RouteOption::getDistanceKm));

                        if (!routeOptions.isEmpty()) {
                                RouteOption bestRoute = routeOptions.get(0);

                                bestRoute.setRecommended(true);
                                bestRoute.setRecommendationMessage(
                                                "Recommended fastest route based on live speed and predicted congestion");

                                for (int i = 1; i < routeOptions.size(); i++) {
                                        routeOptions.get(i).setRecommended(false);
                                        routeOptions.get(i).setRecommendationMessage(
                                                        "Alternative route");
                                }
                        }

                        routeResponse.setOrigin(
                                        originLongitude + "," + originLatitude);
                        routeResponse.setDestination(
                                        destinationLongitude + "," + destinationLatitude);
                        routeResponse.setRoutes(routeOptions);
                        routeResponse.setMessage("Routes retrieved successfully");

                        return routeResponse;

                } catch (Exception e) {
                        throw new RuntimeException(
                                        "Failed to parse routing response", e);
                }
        }
        private List<JsonNode> fetchWaypointAlternatives(
                        double originLon,
                        double originLat,
                        double destLon,
                        double destLat) {
                List<JsonNode> results = new ArrayList<>();

                double midLon = (originLon + destLon) / 2.0;
                double midLat = (originLat + destLat) / 2.0;
                double lonScale = Math.cos(Math.toRadians(midLat));
                if (lonScale < 0.01) {
                        return results;
                }

                double dx = (destLon - originLon) * lonScale;
                double dy = destLat - originLat;
                double chordLen = Math.hypot(dx, dy);
                if (chordLen < 0.003) {
                        return results;
                }

                // Perpendicular offset (~0.55 km to ~2.8 km depending on trip length)
                double offsetDeg = Math.max(0.005, Math.min(0.025, chordLen * 0.28));
                double normalLon = (-dy / chordLen) / lonScale;
                double normalLat = dx / chordLen;

                double[][] waypoints = {
                                { midLon + normalLon * offsetDeg, midLat + normalLat * offsetDeg },
                                { midLon - normalLon * offsetDeg, midLat - normalLat * offsetDeg }
                };

                for (double[] wp : waypoints) {
                        try {
                                String viaCoords = originLon + "," + originLat + ";"
                                                + wp[0] + "," + wp[1] + ";"
                                                + destLon + "," + destLat;
                                String viaUri = "/route/v1/driving/" + viaCoords
                                                + "?overview=full&geometries=geojson";
                                String viaResp = restClient.get()
                                                .uri(viaUri)
                                                .retrieve()
                                                .body(String.class);
                                JsonNode viaRoot = objectMapper.readTree(viaResp);
                                JsonNode viaRoutes = viaRoot.path("routes");
                                if (viaRoutes.isArray() && !viaRoutes.isEmpty()) {
                                        results.add(viaRoutes.get(0));
                                }
                        } catch (Exception e) {
                                System.err.println(
                                                "Waypoint alternative lookup skipped for "
                                                                + wp[1] + ", " + wp[0] + ": " + e.getMessage());
                        }
                }

                return results;
        }

        private void addUniqueRoute(
                        List<JsonNode> existingRoutes,
                        JsonNode candidate,
                        double primaryDistanceMeters) {
                double candDist = candidate.path("distance").asDouble();
                JsonNode candCoords = candidate.path("geometry").path("coordinates");
                if (candDist <= 0 || !candCoords.isArray() || candCoords.isEmpty()) {
                        return;
                }
                // Reject excessive fallback detours (> 2x primary route distance)
                if (primaryDistanceMeters > 0 && candDist > primaryDistanceMeters * 2.0) {
                        return;
                }

                JsonNode candMid = candCoords.get(candCoords.size() / 2);
                double candMidLon = candMid.get(0).asDouble();
                double candMidLat = candMid.get(1).asDouble();

                for (JsonNode existing : existingRoutes) {
                        double existingDist = existing.path("distance").asDouble();
                        JsonNode existingCoords = existing.path("geometry").path("coordinates");
                        if (!existingCoords.isArray() || existingCoords.isEmpty()) {
                                continue;
                        }
                        JsonNode existingMid = existingCoords.get(existingCoords.size() / 2);
                        double distDiffRatio = Math.abs(candDist - existingDist)
                                        / Math.max(1.0, existingDist);
                        double midDiff = Math.hypot(
                                        candMidLon - existingMid.get(0).asDouble(),
                                        candMidLat - existingMid.get(1).asDouble());
                        if (distDiffRatio < 0.03 && midDiff < 0.002) {
                                return;
                        }
                }

                existingRoutes.add(candidate);
        }

        private double getAverageRouteSpeed(JsonNode geometry) {
    JsonNode coordinates = geometry.path("coordinates");

    if (!coordinates.isArray() || coordinates.isEmpty()) {
        throw new RuntimeException("Route geometry has no coordinates");
    }

    int lastIndex = coordinates.size() - 1;

    int[] sampleIndexes = {
            0,
            lastIndex / 2,
            lastIndex
    };

    double totalSpeed = 0;
    int successfulSamples = 0;

    for (int index : sampleIndexes) {
        JsonNode point = coordinates.get(index);

        double longitude = point.get(0).asDouble();
        double latitude = point.get(1).asDouble();

        try {
            double speed = tomTomTrafficService.getCurrentSpeed(latitude, longitude);

            if (Double.isFinite(speed) && speed > 0) {
                totalSpeed += speed;
                successfulSamples++;
            }

            System.out.println(
                    "Route traffic sample: " + speed + " km/h at "
                            + latitude + ", " + longitude);

        } catch (Exception e) {
            System.err.println(
                    "Could not retrieve traffic for sample point: "
                            + latitude + ", " + longitude);
        }
    }

    if (successfulSamples == 0) {
        throw new RuntimeException(
                "Could not retrieve traffic speed for any route sample");
    }

    return totalSpeed / successfulSamples;
}
}