
package com.smarttraffic.backend.routing;

public class RouteOption {

    private double distanceKm;
    private double durationMinutes;
    private double predictedDurationMinutes;
    private double trafficDelayMinutes;
    private double predictedCongestion;
    private double liveSpeedKmph;
    private String congestionLevel;
    private String geometry;
    private boolean recommended;
    private String recommendationMessage;

    public RouteOption() {
    }

    public double getDistanceKm() {
        return distanceKm;
    }

    public void setDistanceKm(double distanceKm) {
        this.distanceKm = distanceKm;
    }

    public double getDurationMinutes() {
        return durationMinutes;
    }

    public void setDurationMinutes(double durationMinutes) {
        this.durationMinutes = durationMinutes;
    }

    public double getPredictedDurationMinutes() {
        return predictedDurationMinutes;
    }

    public void setPredictedDurationMinutes(double predictedDurationMinutes) {
        this.predictedDurationMinutes = predictedDurationMinutes;
    }

    public double getTrafficDelayMinutes() {
        return trafficDelayMinutes;
    }

    public void setTrafficDelayMinutes(double trafficDelayMinutes) {
        this.trafficDelayMinutes = trafficDelayMinutes;
    }

    public double getPredictedCongestion() {
        return predictedCongestion;
    }

    public void setPredictedCongestion(double predictedCongestion) {
        this.predictedCongestion = predictedCongestion;
    }

    public String getCongestionLevel() {
        return congestionLevel;
    }

    public void setCongestionLevel(String congestionLevel) {
        this.congestionLevel = congestionLevel;
    }
    public double getLiveSpeedKmph() {
    return liveSpeedKmph;
}

public void setLiveSpeedKmph(double liveSpeedKmph) {
    this.liveSpeedKmph = liveSpeedKmph;
}

    public String getGeometry() {
        return geometry;
    }

    public void setGeometry(String geometry) {
        this.geometry = geometry;
    }

    public boolean isRecommended() {
        return recommended;
    }

    public void setRecommended(boolean recommended) {
        this.recommended = recommended;
    }

    public String getRecommendationMessage() {
        return recommendationMessage;
    }

    public void setRecommendationMessage(String recommendationMessage) {
        this.recommendationMessage = recommendationMessage;
    }
}
