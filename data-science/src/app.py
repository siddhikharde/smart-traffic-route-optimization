from typing import Optional

from fastapi import FastAPI, HTTPException
from pydantic import BaseModel

from .predict import predict_traffic
from .weather_service import WeatherServiceError, get_current_bangalore_weather


app = FastAPI(title="Bangalore Traffic Prediction API")


class TrafficInput(BaseModel):
    area_name: str
    road_intersection_name: str
    traffic_volume: float
    average_speed: float
    incident_reports: float
    public_transport_usage: float
    traffic_signal_compliance: float
    parking_usage: float
    pedestrian_and_cyclist_count: float
    weather_conditions: Optional[str] = None
    roadwork_and_construction_activity: str
    year: int
    month: int
    day: int
    day_of_week: str


@app.get("/")
def home():
    return {"message": "Bangalore Traffic Prediction API is running"}


@app.get("/weather/current")
def current_weather():
    try:
        return get_current_bangalore_weather()
    except WeatherServiceError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc


@app.post("/predict")
def predict(data: TrafficInput):
    weather_info = None

    if data.weather_conditions is not None and data.weather_conditions.strip() != "":
        weather_conditions_used = data.weather_conditions.strip()
        weather_source = "manual"
    else:
        try:
            weather_info = get_current_bangalore_weather()
        except WeatherServiceError as exc:
            raise HTTPException(status_code=503, detail=str(exc)) from exc

        weather_conditions_used = weather_info["weather_condition"]
        weather_source = weather_info["source"]

    input_data = {
        "Area Name": data.area_name,
        "Road/Intersection Name": data.road_intersection_name,
        "Traffic Volume": data.traffic_volume,
        "Average Speed": data.average_speed,
        "Incident Reports": data.incident_reports,
        "Public Transport Usage": data.public_transport_usage,
        "Traffic Signal Compliance": data.traffic_signal_compliance,
        "Parking Usage": data.parking_usage,
        "Pedestrian and Cyclist Count": data.pedestrian_and_cyclist_count,
        "Weather Conditions": weather_conditions_used,
        "Roadwork and Construction Activity": data.roadwork_and_construction_activity,
        "Year": data.year,
        "Month": data.month,
        "Day": data.day,
        "Day_of_Week": data.day_of_week
    }

    prediction, category = predict_traffic(input_data)

    return {
        "predicted_congestion": prediction,
        "congestion_level": category,
        "weather_conditions_used": weather_conditions_used,
        "weather_source": weather_source,
        "current_weather": weather_info,
    }